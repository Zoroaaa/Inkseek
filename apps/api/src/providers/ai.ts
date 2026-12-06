import {
  DEFAULT_CLASSIFY_PROMPT,
  DEFAULT_FILENAME_PROMPT,
  DEFAULT_OPENING_PROMPT,
  collapseCjkSpaces,
  parseTagVocabulary
} from '@inkseek/shared';
import type { Env } from '../types';
import { getSettings, type SettingsMap } from '../repositories/settings';
import { recordEnrichment } from '../repositories/enrichment';
import { decryptSecret } from '../lib/crypto';
import { normalizeEdition } from '../lib/edition';
import { AI_THROTTLE, withThrottle } from '../lib/throttle';

export type AiTask = 'filename' | 'classify';

export interface AiFilenameResult {
  title: string;
  author: string;
  aliases: string[];
  /** 书名含拼音缩写、错字或注记时给出的规范检索词，仅用于可信源检索。 */
  searchTitles: string[];
  /** 对 searchTitles 第一个书名的把握；可信源搜不到且 ≥0.9 时才允许直接采用。 */
  searchTitleConfidence: number;
  category: string;
  tags: string[];
  edition: string;
  serialStatus: 'completed' | 'ongoing' | 'unknown';
  confidence: number;
}

export interface AiEnrichResult {
  category: string;
  tags: string[];
  synopsis: string;
  serialStatus: 'completed' | 'ongoing' | 'unknown';
  confidence: number;
}

export interface AiProtagonistResult {
  protagonist: string;
  confidence: number;
}

interface ChatResult {
  content: string;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
}

interface ExternalChatPayload {
  choices?: Array<{
    message?: {
      content?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
    };
    text?: string;
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface TaskConfig {
  provider: 'workers' | 'external' | 'hybrid';
  workersModel: string;
  externalModel: string;
}

export interface AiTestResult {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}

const DEFAULT_MODEL = '@cf/qwen/qwen3.8-27b';
const DEFAULT_EXTERNAL_BASE = 'https://api.deepseek.com';
const DEFAULT_EXTERNAL_MODEL = 'deepseek-chat';

function settingTemperature(settings: SettingsMap): number {
  const value = Number(settings.ai_temperature);
  if (!Number.isFinite(value)) return 0.2;
  return Math.min(1.5, Math.max(0, value));
}

function settingTokens(settings: SettingsMap, key: string, fallback: number, min: number, max: number): number {
  const value = Number(settings[key]);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 从模型输出中截取第一个配平的 JSON 对象，兼容前后混入解释文字的情况。 */
function balancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

export function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/^\uFEFF/, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const segments = new Set<string>([cleaned.slice(start, end + 1)]);
  const balanced = balancedJsonObject(cleaned);
  if (balanced) segments.add(balanced);
  for (const segment of segments) {
    try {
      return JSON.parse(segment);
    } catch {
      // 模型偶尔在末尾多写逗号；修复后再试一次
      try {
        return JSON.parse(segment.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        // 继续尝试下一个截取片段
      }
    }
  }
  return null;
}

const PLACEHOLDER_TEXTS = new Set([
  '书名',
  '标题',
  '书名或空字符串',
  '示例书名',
  '作者或空字符串',
  '主角姓名或空字符串',
  '3-6个标签',
  '150-300字简介',
  '简短理由',
  '...',
  '……',
  'xxx',
  'XXX'
]);

function isPlaceholderText(value: string): boolean {
  const text = value.trim();
  return !text || PLACEHOLDER_TEXTS.has(text) || /^[.。…·]+$/.test(text);
}

function toStringArray(value: unknown, limit = 8): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean))].slice(
    0,
    limit
  );
}

function clamp(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

/** 提取文本内容；兼容 OpenAI Chat Completions、推理模型 reasoning_content 与 content 数组。 */
function readExternalContent(payload: ExternalChatPayload): string {
  const choice = payload.choices?.[0];
  const message = choice?.message;
  let content = '';
  if (typeof message?.content === 'string') {
    content = message.content;
  } else if (Array.isArray(message?.content)) {
    content = message.content
      .map(part => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  if (!content.trim() && typeof message?.reasoning_content === 'string') content = message.reasoning_content;
  if (!content.trim() && typeof message?.reasoning === 'string') content = message.reasoning;
  if (!content.trim() && typeof choice?.text === 'string') content = choice.text;
  return content;
}

export function extractExternalContent(payload: ExternalChatPayload): string {
  const content = readExternalContent(payload);
  if (!content.trim()) {
    const choice = payload.choices?.[0];
    const keys = choice?.message ? Object.keys(choice.message).join(',') : 'none';
    throw new Error(
      `外部 AI 返回为空（finish_reason=${choice?.finish_reason || 'unknown'}, message_keys=${keys}）`
    );
  }
  return content;
}

export function resolveTaskConfig(settings: Record<string, string>, task: AiTask): TaskConfig {
  const taskProvider = settings[`ai_${task}_provider`] || '';
  const globalProvider = settings.ai_provider || 'hybrid';
  const provider = (taskProvider || globalProvider) as TaskConfig['provider'];
  const overrideModel = settings[`ai_${task}_model`] || '';
  // 任务级模型覆盖可能是 Workers AI 模型（@cf/...），也可能是外部模型；不能混用
  const overrideIsWorkers = overrideModel.startsWith('@cf/');
  return {
    provider: ['workers', 'external', 'hybrid'].includes(provider) ? provider : 'hybrid',
    workersModel: overrideIsWorkers ? overrideModel : settings.ai_model || DEFAULT_MODEL,
    externalModel: !overrideIsWorkers && overrideModel ? overrideModel : settings.ai_external_model || DEFAULT_EXTERNAL_MODEL
  };
}

async function externalCredentials(env: Env): Promise<{
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
}> {
  const settings = await getSettings(env.DB);
  let apiKey = settings.ai_external_api_key || '';
  if (apiKey.startsWith('enc:')) {
    if (!env.CREDENTIALS_KEY) throw new Error('未配置 CREDENTIALS_KEY，无法解密 AI Key');
    apiKey = await decryptSecret(apiKey.slice(4), env.CREDENTIALS_KEY);
  }
  if (!apiKey) apiKey = env.NVIDIA_API_KEY || env.DEEPSEEK_API_KEY || '';
  return {
    apiKey,
    baseUrl: (settings.ai_external_base_url || DEFAULT_EXTERNAL_BASE).replace(/\/+$/, ''),
    defaultModel: settings.ai_external_model || DEFAULT_EXTERNAL_MODEL
  };
}

interface WorkersAiPayload {
  content: string;
  finishReason?: string;
  tokensIn: number;
  tokensOut: number;
  raw: unknown;
}

function readWorkersAiPayload(response: unknown): WorkersAiPayload {
  let content = '';
  let finishReason: string | undefined;
  let tokensIn = 0;
  let tokensOut = 0;
  if (typeof response === 'string') {
    content = response;
  } else if (response && typeof response === 'object') {
    const record = response as Record<string, unknown>;
    const result =
      record.result && typeof record.result === 'object'
        ? (record.result as Record<string, unknown>)
        : record;
    if (typeof result.response === 'string' && result.response.trim()) content = result.response;
    else if (typeof record.response === 'string') content = record.response;
    if (!content && Array.isArray(result.choices)) {
      const choice = result.choices[0] as
        | { finish_reason?: string; message?: Record<string, unknown> }
        | undefined;
      const message = choice?.message;
      finishReason = choice?.finish_reason;
      for (const field of ['content', 'reasoning_content', 'reasoning']) {
        const value = message?.[field];
        if (typeof value === 'string' && value.trim()) {
          content = value;
          break;
        }
      }
    }
    for (const field of ['reasoning_content', 'reasoning', 'text', 'output']) {
      const value = record[field];
      if (!content && typeof value === 'string' && value.trim()) content = value;
    }
    const usage = (result.usage || record.usage) as
      | { prompt_tokens?: number; completion_tokens?: number }
      | undefined;
    tokensIn = usage?.prompt_tokens || 0;
    tokensOut = usage?.completion_tokens || 0;
  }
  return { content, finishReason, tokensIn, tokensOut, raw: response };
}

async function runWorkersAi(
  env: Env,
  model: string,
  messages: Array<{ role: string; content: string }>,
  maxTokens: number,
  temperature: number,
  jsonMode = false
): Promise<ChatResult> {
  const call = async (tokens: number) => {
    const body: Record<string, unknown> = {
      messages,
      max_tokens: tokens,
      temperature
    };
    if (jsonMode) body.response_format = { type: 'json_object' };
    // Qwen3 默认开启思考，JSON 任务需要关闭，否则可能只返回推理内容甚至为空
    if (/qwen3/i.test(model)) body.chat_template_kwargs = { enable_thinking: false };
    const response = (await Promise.race([
      env.AI.run(model as never, body as never),
      // Workers AI 没有内置超时；避免一次挂起的调用拖死整个补全任务
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Workers AI 调用超时（60 秒）')), 60_000);
      })
    ])) as unknown;
    return readWorkersAiPayload(response);
  };

  // JSON 解析失败后兜底时多给一些 token，避免思考/截断导致内容为空
  let payload = await call(Math.max(maxTokens, 2048));
  if (!payload.content.trim() && Math.max(maxTokens, 2048) < 8192) {
    payload = await call(8192);
  }
  if (!payload.content.trim()) {
    const raw = JSON.stringify(payload.raw ?? null).slice(0, 240);
    throw new Error(`Workers AI 返回为空（${raw}）`);
  }
  return {
    content: payload.content,
    provider: 'workers-ai',
    model,
    tokensIn: payload.tokensIn,
    tokensOut: payload.tokensOut
  };
}

export type ExternalRequestMode = 'full' | 'thinking' | 'json' | 'plain';

/** 外部请求参数降级顺序：关闭思考 + JSON → 仅 JSON / 仅关闭思考 → 普通请求。 */
export function buildExternalRequestModes(jsonMode: boolean, disableThinking: boolean): ExternalRequestMode[] {
  const modes: ExternalRequestMode[] = [];
  if (disableThinking) modes.push(jsonMode ? 'full' : 'thinking');
  if (jsonMode) modes.push('json');
  modes.push('plain');
  return modes;
}

async function runExternalAi(
  env: Env,
  messages: Array<{ role: string; content: string }>,
  maxTokens: number,
  options: { model?: string; baseUrl?: string; apiKey?: string; temperature?: number; jsonMode?: boolean } = {}
): Promise<ChatResult> {
  const credentials = await externalCredentials(env);
  const apiKey = options.apiKey || credentials.apiKey;
  if (!apiKey) throw new Error('未配置外部 AI API Key');
  const baseUrl = (options.baseUrl || credentials.baseUrl).replace(/\/+$/, '');
  const model = options.model || credentials.defaultModel;
  const temperature = options.temperature ?? 0.2;
  const jsonMode = Boolean(options.jsonMode);
  // Nemotron/Qwen 默认开启思考，会把 token 全耗在 reasoning 上；JSON 任务直接关闭
  const disableThinking = /nemotron|qwen/i.test(model);
  type RequestMode = ExternalRequestMode;

  const call = async (url: string, tokens: number, mode: RequestMode) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature,
      max_tokens: tokens,
      stream: false
    };
    // 强制 JSON 输出；不支持该参数的兼容接口会在 400 时自动退回普通模式
    if (mode === 'full' || mode === 'json') body.response_format = { type: 'json_object' };
    if (mode === 'full' || mode === 'thinking') {
      body.chat_template_kwargs = { enable_thinking: false };
      // Nemotron Super 还支持用 reasoning_effort=none 彻底关闭推理
      if (/super/i.test(model)) body.reasoning_effort = 'none';
    }
    const response = await withThrottle(env, url, AI_THROTTLE, () =>
      fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45_000)
      })
    );
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`外部 AI HTTP ${response.status}: ${text.slice(0, 200)}`);
    }
    return (await response.json()) as ExternalChatPayload;
  };

  const request = async (url: string, tokens: number) => {
    const modes = buildExternalRequestModes(jsonMode, disableThinking);
    let lastError: unknown;
    for (const mode of modes) {
      try {
        return await call(url, tokens, mode);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (!/HTTP (400|422)/.test(message)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  };

  let payload: ExternalChatPayload;
  let url = `${baseUrl}/chat/completions`;
  try {
    payload = await request(url, maxTokens);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    // 允许用户只填域名（不带 /v1）；401/403 等鉴权错误不重试，直接抛出
    if (/HTTP 404/.test(message)) {
      url = `${baseUrl}/v1/chat/completions`;
      payload = await request(url, maxTokens);
    } else {
      throw error;
    }
  }

  const finishReason = payload.choices?.[0]?.finish_reason;
  const preview = readExternalContent(payload);
  // 推理模型可能把 token 全耗在 reasoning 上导致 content 为空，扩容重试一次
  if (!preview.trim() && finishReason === 'length' && maxTokens < 8192) {
    payload = await request(url, Math.min(8192, maxTokens * 4));
  } else if (jsonMode && preview.trim() && !extractJson(preview) && finishReason === 'length' && maxTokens < 8192) {
    // JSON 被 token 上限截断时扩容重试，避免把半截 JSON 交给调用方
    payload = await request(url, Math.min(8192, maxTokens * 2));
  }

  const content = extractExternalContent(payload);
  return {
    content,
    provider: 'external',
    model,
    tokensIn: payload.usage?.prompt_tokens || 0,
    tokensOut: payload.usage?.completion_tokens || 0
  };
}

type JsonValidator = (raw: Record<string, unknown>) => boolean;

async function runChat(
  env: Env,
  messages: Array<{ role: string; content: string }>,
  task: AiTask,
  maxTokens = 900,
  validate?: JsonValidator
): Promise<ChatResult> {
  const settings = await getSettings(env.DB);
  const config = resolveTaskConfig(settings, task);
  const temperature = settingTemperature(settings);
  const externalConfigured = Boolean(settings.ai_external_api_key || env.NVIDIA_API_KEY || env.DEEPSEEK_API_KEY);

  const preferExternal =
    config.provider === 'external' ||
    (config.provider === 'hybrid' && task === 'classify' && externalConfigured);

  const callExternal = () =>
    runExternalAi(env, messages, maxTokens, { model: config.externalModel, temperature, jsonMode: true });
  const callWorkers = () => runWorkersAi(env, config.workersModel, messages, maxTokens, temperature, true);
  // 所有 runChat 调用都要求 JSON；返回内容不是 JSON 或不满足字段校验时换另一个模型再试一次
  const usable = (chat: ChatResult) => {
    const raw = extractJson(chat.content);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    return validate ? validate(raw as Record<string, unknown>) : true;
  };

  if (preferExternal) {
    let externalIssue = '';
    try {
      const chat = await callExternal();
      if (usable(chat)) return chat;
      externalIssue = `外部模型返回非 JSON（${chat.content.slice(0, 120)}）`;
      console.warn('[inkseek] external AI returned non-JSON, fallback to workers-ai');
    } catch (error) {
      externalIssue = `外部模型调用失败：${error instanceof Error ? error.message : String(error)}`;
      console.warn('[inkseek] external AI failed, fallback to workers-ai', externalIssue);
    }
    let workersChat: ChatResult;
    try {
      workersChat = await callWorkers();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${externalIssue}；Workers AI 兜底失败：${message}`);
    }
    if (usable(workersChat)) return workersChat;
    throw new Error(`${externalIssue}；Workers AI 返回非 JSON（${workersChat.content.slice(0, 120)}）`);
  }

  try {
    const chat = await callWorkers();
    if (usable(chat)) return chat;
    if (externalConfigured) {
      console.warn('[inkseek] workers-ai returned non-JSON, fallback to external');
      return callExternal();
    }
    return chat;
  } catch (error) {
    if (externalConfigured) {
      console.warn('[inkseek] workers-ai failed, fallback to external', error instanceof Error ? error.message : error);
      return callExternal();
    }
    throw error;
  }
}

/** 测试某个环节实际会使用的模型；也可指定 provider/model 只测外部 API。 */
export async function testAiConnection(
  env: Env,
  options: { task?: AiTask; provider?: 'workers' | 'external'; model?: string; baseUrl?: string; apiKey?: string } = {}
): Promise<AiTestResult> {
  const settings = await getSettings(env.DB);
  const task = options.task || 'classify';
  const config = resolveTaskConfig(settings, task);
  const provider =
    options.provider ||
    (config.provider === 'external' || (config.provider === 'hybrid' && task === 'classify')
      ? 'external'
      : 'workers');
  const model = options.model || (provider === 'external' ? config.externalModel : config.workersModel);
  const messages = [{ role: 'user', content: '请只回复两个字母：OK' }];
  const started = Date.now();
  try {
    const chat =
      provider === 'external'
        ? await runExternalAi(env, messages, 1024, {
            model,
            ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
            ...(options.apiKey ? { apiKey: options.apiKey } : {}),
            temperature: settingTemperature(settings)
          })
        : await runWorkersAi(env, model, messages, 80, settingTemperature(settings));
    return {
      ok: true,
      provider: chat.provider,
      model: chat.model,
      latencyMs: Date.now() - started,
      sample: chat.content.slice(0, 80)
    };
  } catch (error) {
    return {
      ok: false,
      provider,
      model,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message.slice(0, 500) : 'unknown'
    };
  }
}

/** AI 返回的分类名可能是「科幻小说」这类变体，先精确匹配再包含匹配。 */
function resolveCategory(raw: string, categories: string[]): string {
  const value = raw.trim();
  if (!value) return '';
  if (categories.includes(value)) return value;
  return categories.find(name => value.includes(name) || name.includes(value)) || '';
}

async function recordAiFailure(
  env: Env,
  bookId: string,
  stage: 'ai_filename' | 'ai_classify' | 'ai_opening',
  message: string
) {
  await recordEnrichment(env.DB, {
    bookId,
    stage,
    status: 'error',
    error: message.slice(0, 500)
  }).catch(() => undefined);
}

export async function parseFilenameWithAi(
  env: Env,
  input: { bookId: string; filename: string; author?: string; sample: string; categories: string[] }
): Promise<({ result: AiFilenameResult } & ChatResult) | null> {
  const settings = await getSettings(env.DB);
  const allowedTags = parseTagVocabulary(settings.ai_tag_vocabulary);
  const systemPrompt = (settings.ai_filename_prompt || '').trim() || DEFAULT_FILENAME_PROMPT;
  const maxTokens = settingTokens(settings, 'ai_filename_max_tokens', 6000, 200, 8000);
  const messages = [
    {
      role: 'system',
      content: systemPrompt
    },
    {
      role: 'user',
      content: `文件名：${input.filename}
作者（如有）：${input.author || '未知'}
可选分类：${input.categories.join('、')}
可选标签：${allowedTags.join('、')}
正文开头（可能明确写出书名、作者、简介、分类等信息；只采用明确出现的内容，不要猜测）：
${input.sample.slice(0, 2400)}

请只输出一个 JSON 对象，不要输出 Markdown、解释、思考过程，也不要照抄示例里的「书名」「作者或空字符串」等占位符：
{"title":"书名","author":"作者或空字符串","aliases":["别名"],"searchTitles":["规范检索词"],"searchTitleConfidence":0.0,"category":"分类","tags":["标签"],"edition":"版本说明或空字符串","serialStatus":"completed|ongoing|unknown","confidence":0.0}
要求：title 必填，以文件名中的书名为准；author、分类、标签等字段只在文件名或正文开头明确写出时填写，没有明确写出就留空，禁止猜测或编造；confidence 表示你对识别结果的置信度。
searchTitles 仅用于可信源检索：当书名包含拼音首字母缩写、错字、拆字、乱码或多余注记时，请结合作者、正文开头（可能明确写出规范书名）和已知作品，给出 1-3 个最可能的规范书名。例如「文y帝g」+ 作者我最白 → 文娱帝国，「海贼王之mcgs」→ 海贼王之母巢果实，「全 z 法 s」→ 全职法师；没有把握就留空数组。
searchTitleConfidence 表示你对 searchTitles 第一个书名的把握（0-1）；没有 searchTitles 时填 0。只有可信源完全搜不到时，才会在把握 ≥0.9 时直接采用该书名。
edition 只在文件名/正文明确出现版本标记时填写，统一为：精校版、未删减版、修订版、典藏版、插图版、彩图版、完整版；没有则空字符串，不要猜测。`
    }
  ];

  try {
    const chat = await runChat(env, messages, 'filename', maxTokens, raw => {
      return typeof raw.title === 'string' && !isPlaceholderText(raw.title);
    });
    const raw = extractJson(chat.content) as Record<string, unknown> | null;
    if (!raw || typeof raw.title !== 'string' || isPlaceholderText(raw.title)) {
      const modelLabel = `${chat.provider}/${chat.model}`;
      const reason = raw
        ? `AI 返回了示例占位符而不是真实书名（模型 ${modelLabel}，${String(raw.title ?? '').slice(0, 40)}）`
        : `AI 返回无法解析为 JSON（模型 ${modelLabel}，返回内容：${chat.content.slice(0, 240)}）`;
      await recordAiFailure(env, input.bookId, 'ai_filename', reason);
      return null;
    }
    const category = typeof raw.category === 'string' ? raw.category : '';
    const result: AiFilenameResult = {
      title: collapseCjkSpaces(raw.title.trim()).slice(0, 120),
      author: collapseCjkSpaces(typeof raw.author === 'string' ? raw.author.trim() : '').slice(0, 80),
      aliases: toStringArray(raw.aliases, 5),
      searchTitles: toStringArray(raw.searchTitles, 5)
        .map(title => collapseCjkSpaces(title).slice(0, 120))
        .filter(title => title.length >= 2),
      searchTitleConfidence: clamp(raw.searchTitleConfidence, 0),
      category: resolveCategory(category, input.categories),
      tags: toStringArray(raw.tags, 6).filter(tag => allowedTags.includes(tag)),
      edition: normalizeEdition(typeof raw.edition === 'string' ? raw.edition : ''),
      serialStatus:
        raw.serialStatus === 'completed' || raw.serialStatus === 'ongoing' ? raw.serialStatus : 'unknown',
      confidence: clamp(raw.confidence, 0.6)
    };
    return { result, ...chat };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    console.warn('[inkseek] ai filename failed', message);
    await recordAiFailure(env, input.bookId, 'ai_filename', message);
    return null;
  }
}

/**
 * 文件名没有作者时，从正文开头识别主角名，用于百科词条校验。
 * 作者已由基础信息识别在明确写出时才提取，这里不重复识别。
 */
export async function identifyProtagonistWithAi(
  env: Env,
  input: { bookId: string; title: string; opening: string }
): Promise<({ result: AiProtagonistResult } & ChatResult) | null> {
  const settings = await getSettings(env.DB);
  const systemPrompt = (settings.ai_opening_prompt || '').trim() || DEFAULT_OPENING_PROMPT;
  const messages = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: `书名：${input.title}
小说开头（约 ${input.opening.length} 字）：
${input.opening.slice(0, 8000)}

请输出 JSON：
{"protagonist":"主角姓名或空字符串","confidence":0.0}
要求：protagonist 取开头中最主要的主角姓名，无法确定就留空，不要猜测。`
    }
  ];

  try {
    const chat = await runChat(env, messages, 'filename', 300);
    const raw = extractJson(chat.content) as Record<string, unknown> | null;
    if (!raw) {
      await recordAiFailure(
        env,
        input.bookId,
        'ai_opening',
        `AI 返回无法解析为 JSON（模型 ${chat.provider}/${chat.model}，返回内容：${chat.content.slice(0, 240)}）`
      );
      return null;
    }
    const result: AiProtagonistResult = {
      protagonist: typeof raw.protagonist === 'string' ? raw.protagonist.trim().slice(0, 40) : '',
      confidence: clamp(raw.confidence, 0.5)
    };
    return { result, ...chat };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    console.warn('[inkseek] ai protagonist identify failed', message);
    await recordAiFailure(env, input.bookId, 'ai_opening', message);
    return null;
  }
}

export async function classifyBookWithAi(
  env: Env,
  input: {
    bookId: string;
    title: string;
    author: string;
    description: string;
    sample: string;
    categories: string[];
  }
): Promise<({ result: AiEnrichResult } & ChatResult) | null> {
  const settings = await getSettings(env.DB);
  const allowedTags = parseTagVocabulary(settings.ai_tag_vocabulary);
  const systemPrompt = (settings.ai_classify_prompt || '').trim() || DEFAULT_CLASSIFY_PROMPT;
  const maxTokens = settingTokens(settings, 'ai_classify_max_tokens', 15000, 500, 16000);
  const messages = [
    {
      role: 'system',
      content: systemPrompt
    },
    {
      role: 'user',
      content: `书名：${input.title}
作者：${input.author || '未知'}
现有简介：${input.description.slice(0, 800) || '无'}
可选分类：${input.categories.join('、')}
可选标签：${allowedTags.join('、')}
正文片段：
${input.sample.slice(0, 2000)}

请只输出一个 JSON 对象，不要输出 Markdown、解释、思考过程，也不要照抄示例里的占位符：
{"category":"分类","tags":["3-6个标签"],"synopsis":"150-300字简介","serialStatus":"completed|ongoing|unknown","confidence":0.0}
标签要求：只能从可选标签里选 3-6 个，必须与文本或已知信息相符；不确定就少选，不要凭空猜测。`
    }
  ];

  try {
    const chat = await runChat(env, messages, 'classify', maxTokens, raw => {
      const category = typeof raw.category === 'string' ? raw.category : '';
      const tags = toStringArray(raw.tags, 8).filter(tag => allowedTags.includes(tag));
      const synopsis = typeof raw.synopsis === 'string' ? raw.synopsis.trim() : '';
      return Boolean(resolveCategory(category, input.categories)) || tags.length > 0 || synopsis.length >= 30;
    });
    const raw = extractJson(chat.content) as Record<string, unknown> | null;
    if (!raw) {
      await recordAiFailure(
        env,
        input.bookId,
        'ai_classify',
        `AI 返回无法解析为 JSON（模型 ${chat.provider}/${chat.model}，返回内容：${chat.content.slice(0, 240)}）`
      );
      return null;
    }
    const category = typeof raw.category === 'string' ? raw.category : '';
    const result: AiEnrichResult = {
      category: resolveCategory(category, input.categories),
      tags: toStringArray(raw.tags, 8).filter(tag => allowedTags.includes(tag)),
      synopsis: typeof raw.synopsis === 'string' ? raw.synopsis.trim().slice(0, 600) : '',
      serialStatus:
        raw.serialStatus === 'completed' || raw.serialStatus === 'ongoing' ? raw.serialStatus : 'unknown',
      confidence: clamp(raw.confidence, 0.5)
    };
    return { result, ...chat };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    console.warn('[inkseek] ai enrich failed', message);
    await recordAiFailure(env, input.bookId, 'ai_classify', message);
    return null;
  }
}

export interface DuplicateBrief {
  title: string;
  author: string;
  description?: string;
  rawFilename?: string | null;
  fileSizeKb?: number;
}

export interface DuplicateJudge {
  sameBook: boolean;
  confidence: number;
  reason: string;
  provider: string;
  model: string;
}

const DUPLICATE_PROMPT = `你是书库去重助手。判断两本书是否指向同一部作品（同一本书的不同文件、不同版本都算同一部）。
只输出 JSON：{"sameBook":true|false,"confidence":0.0-1.0,"reason":"简短理由"}
判断规则：
- 书名相同、作者相同 → 同一部
- 书名有错别字、多字少字、版本后缀（精校、校对、全本、完结、未删减、修订），且作者相同或都缺失 → 大概率同一部
- 书名相似但作者完全不同、简介主题无关 → 不是同一部
- 不确定时降低 confidence，不要强行判定。`;

/** 判断两本书是否为同一部作品；失败返回 null，由调用方回退到规则评分。 */
export async function judgeDuplicateWithAi(
  env: Env,
  a: DuplicateBrief,
  b: DuplicateBrief
): Promise<DuplicateJudge | null> {
  const messages = [
    { role: 'system', content: DUPLICATE_PROMPT },
    {
      role: 'user',
      content: JSON.stringify({
        bookA: {
          title: a.title,
          author: a.author || '',
          description: (a.description || '').slice(0, 400),
          filename: a.rawFilename || '',
          sizeKb: a.fileSizeKb ?? 0
        },
        bookB: {
          title: b.title,
          author: b.author || '',
          description: (b.description || '').slice(0, 400),
          filename: b.rawFilename || '',
          sizeKb: b.fileSizeKb ?? 0
        }
      })
    }
  ];
  try {
    const chat = await runChat(env, messages, 'classify', 500, raw => typeof raw.sameBook === 'boolean');
    const raw = extractJson(chat.content) as Record<string, unknown> | null;
    if (!raw || typeof raw.sameBook !== 'boolean') return null;
    return {
      sameBook: raw.sameBook,
      confidence: clamp(raw.confidence, raw.sameBook ? 0.7 : 0.5),
      reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 200) : '',
      provider: chat.provider,
      model: chat.model
    };
  } catch (error) {
    console.warn('[inkseek] ai duplicate judge failed', error instanceof Error ? error.message : error);
    return null;
  }
}
