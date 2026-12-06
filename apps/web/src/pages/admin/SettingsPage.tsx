import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  DatabaseBackup,
  Globe2,
  PlugZap,
  Save,
  Search,
  Sparkles,
  TimerReset,
  Upload
} from 'lucide-react';
import {
  DEFAULT_CLASSIFY_PROMPT,
  DEFAULT_FILENAME_PROMPT,
  DEFAULT_OPENING_PROMPT
} from '@inkseek/shared';
import { api, postJson, putJson } from '../../lib/api';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPage';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { ErrorState, LoadingBlock } from '../../components/ui/State';
import { toast } from '../../stores/toast';
import { cn } from '../../lib/cn';

interface SettingsMap {
  [key: string]: string | boolean | undefined;
  ai_external_api_key_configured?: boolean;
}

interface AiTestResult {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}

const DEFAULTS = {
  site_name: '墨寻 Inkseek',
  site_description: '在字里行间，寻一本好书。',
  announcement: '',
  media_base_url: '',
  download_enabled: 'false',
  organize_by_category: 'true',
  auto_publish_threshold: '0.85',
  max_upload_txt_mb: '30',
  max_upload_epub_mb: '50',
  max_upload_other_mb: '100',
  import_upload_concurrency: '4',
  txt_stream_threshold_mb: '20',
  txt_stream_chunk_mb: '15',
  ai_provider: 'hybrid',
  ai_model: '@cf/qwen/qwen3.8-27b',
  ai_external_base_url: 'https://api.deepseek.com',
  ai_external_model: 'deepseek-chat',
  ai_filename_provider: '',
  ai_filename_model: '',
  ai_classify_provider: '',
  ai_classify_model: '',
  ai_temperature: '0.2',
  ai_filename_max_tokens: '6000',
  ai_classify_max_tokens: '15000',
  ai_filename_prompt: DEFAULT_FILENAME_PROMPT,
  ai_classify_prompt: DEFAULT_CLASSIFY_PROMPT,
  ai_opening_prompt: DEFAULT_OPENING_PROMPT,
  ai_opening_chars: '5000',
  ai_tag_vocabulary:
    '豪门,孤儿,盗贼,特工,黑客,明星,特种兵,杀手,老师,学生,胖子,宠物,蜀山,魔王附体,LOL,废材流,护短,卡片,手游,法师,医生,感情,鉴宝,亡灵,职场,吸血鬼,龙,西游,鬼怪,阵法,魔兽,勇猛,玄学,群穿,丹药,练功流,召唤流,恶搞,爆笑,轻松,冷酷,腹黑,阳光,狡猾,机智,猥琐,嚣张,淡定,僵尸,丧尸,盗墓,随身流,软饭流,无敌文,异兽流,系统流,洪荒流,学院流,位面,铁血,励志,坚毅,变身,强者回归,赚钱,争霸流,种田文,宅男,无限流,技术流,凡人流,热血,重生,穿越',
  metadata_providers: 'baike,qidian',
  metadata_browser_fallback: 'true',
  metadata_browser_concurrency: '8',
  metadata_browser_wait_ms: '1000',
  auto_enrich_enabled: 'false',
  auto_enrich_interval_minutes: '30',
  auto_enrich_batch_size: '50',
  job_stale_minutes: '10',
  ai_audit_use_ai: 'true',
  ai_audit_batch_size: '100',
  search_mode: 'fts',
  open_api_enabled: 'true',
  allow_registration: 'true',
  open_api_key: '',
  open_api_rate_limit: '120',
  alert_webhook_url: '',
  cors_origins: 'https://atlas.wort.uk'
};

type SettingsForm = typeof DEFAULTS;

type TabId = 'site' | 'import' | 'ai' | 'automation' | 'interfaces' | 'maintenance';

const TABS: Array<{ id: TabId; label: string; icon: typeof Globe2 }> = [
  { id: 'site', label: '站点', icon: Globe2 },
  { id: 'import', label: '导入与解析', icon: Upload },
  { id: 'ai', label: 'AI 与抓取', icon: Sparkles },
  { id: 'automation', label: '发布与自动化', icon: TimerReset },
  { id: 'interfaces', label: '搜索与接口', icon: Search },
  { id: 'maintenance', label: '备份与通知', icon: DatabaseBackup }
];

function PromptField({
  label,
  hint,
  value,
  defaultValue,
  onChange
}: {
  label: string;
  hint: string;
  value: string;
  defaultValue: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="label mb-0">{label}</span>
        <button
          type="button"
          className="text-[10px] text-ink-300 transition hover:text-vermilion hover:underline"
          onClick={() => onChange(defaultValue)}
        >
          恢复默认
        </button>
      </div>
      <Textarea rows={4} value={value} onChange={event => onChange(event.target.value)} />
      <p className="mt-1 text-[11px] text-ink-300">{hint}</p>
    </div>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange
}: {
  label: string;
  hint: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4 rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3">
      <span>
        <span className="block text-sm font-medium text-ink-900">{label}</span>
        <span className="mt-0.5 block text-[11px] text-ink-300">{hint}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} className="h-4 w-4" />
    </label>
  );
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const tab: TabId = TABS.some(item => item.id === rawTab) ? (rawTab as TabId) : 'site';

  function changeTab(next: TabId) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('tab', next);
    setParams(nextParams, { replace: true });
  }

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<SettingsMap>('/api/admin/settings')
  });

  const [form, setForm] = useState<SettingsForm>({ ...DEFAULTS });
  const [newAiKey, setNewAiKey] = useState('');
  const [clearAiKey, setClearAiKey] = useState(false);
  const [restoring, setRestoring] = useState(false);

  async function exportBackup() {
    try {
      const response = await fetch('/api/admin/backup/export', { credentials: 'include' });
      if (!response.ok) throw new Error(`导出失败（${response.status}）`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `inkseek-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success('备份已导出');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败');
    }
  }

  async function restoreBackup(file: File) {
    setRestoring(true);
    try {
      const payload = JSON.parse(await file.text()) as unknown;
      const result = await postJson<{ restored: Record<string, number>; skipped: number }>(
        '/api/admin/backup/restore',
        payload
      );
      const summary = Object.entries(result.restored)
        .map(([table, count]) => `${table} ${count}`)
        .join('，');
      toast.success(`恢复完成：${summary}；跳过 ${result.skipped}`);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '恢复失败');
    } finally {
      setRestoring(false);
    }
  }

  useEffect(() => {
    if (!settings.data) return;
    const data = settings.data;
    setForm({
      site_name: String(data.site_name || DEFAULTS.site_name),
      site_description: String(data.site_description || DEFAULTS.site_description),
      announcement: String(data.announcement || ''),
      media_base_url: String(data.media_base_url || ''),
      download_enabled: String(data.download_enabled ?? 'false') === 'true' ? 'true' : 'false',
      organize_by_category: String(data.organize_by_category ?? 'true') === 'true' ? 'true' : 'false',
      auto_publish_threshold: String(data.auto_publish_threshold || DEFAULTS.auto_publish_threshold),
      max_upload_txt_mb: String(data.max_upload_txt_mb ?? DEFAULTS.max_upload_txt_mb),
      max_upload_epub_mb: String(data.max_upload_epub_mb ?? DEFAULTS.max_upload_epub_mb),
      max_upload_other_mb: String(data.max_upload_other_mb ?? DEFAULTS.max_upload_other_mb),
      import_upload_concurrency: String(data.import_upload_concurrency ?? DEFAULTS.import_upload_concurrency),
      txt_stream_threshold_mb: String(data.txt_stream_threshold_mb ?? DEFAULTS.txt_stream_threshold_mb),
      txt_stream_chunk_mb: String(data.txt_stream_chunk_mb ?? DEFAULTS.txt_stream_chunk_mb),
      ai_provider: String(data.ai_provider || DEFAULTS.ai_provider),
      ai_model: String(data.ai_model || DEFAULTS.ai_model),
      ai_external_base_url: String(data.ai_external_base_url || DEFAULTS.ai_external_base_url),
      ai_external_model: String(data.ai_external_model || DEFAULTS.ai_external_model),
      ai_filename_provider: String(data.ai_filename_provider || ''),
      ai_filename_model: String(data.ai_filename_model || ''),
      ai_classify_provider: String(data.ai_classify_provider || ''),
      ai_classify_model: String(data.ai_classify_model || ''),
      ai_temperature: String(data.ai_temperature ?? DEFAULTS.ai_temperature),
      ai_filename_max_tokens: String(data.ai_filename_max_tokens ?? DEFAULTS.ai_filename_max_tokens),
      ai_classify_max_tokens: String(data.ai_classify_max_tokens ?? DEFAULTS.ai_classify_max_tokens),
      ai_filename_prompt: String(data.ai_filename_prompt || '').trim() || DEFAULT_FILENAME_PROMPT,
      ai_classify_prompt: String(data.ai_classify_prompt || '').trim() || DEFAULT_CLASSIFY_PROMPT,
      ai_opening_prompt: String(data.ai_opening_prompt || '').trim() || DEFAULT_OPENING_PROMPT,
      ai_opening_chars: String(data.ai_opening_chars ?? DEFAULTS.ai_opening_chars),
      ai_tag_vocabulary: String(data.ai_tag_vocabulary || DEFAULTS.ai_tag_vocabulary),
      metadata_providers: String(data.metadata_providers || DEFAULTS.metadata_providers),
      metadata_browser_fallback: String(data.metadata_browser_fallback ?? 'true'),
      metadata_browser_concurrency: String(data.metadata_browser_concurrency ?? DEFAULTS.metadata_browser_concurrency),
      metadata_browser_wait_ms: String(data.metadata_browser_wait_ms ?? DEFAULTS.metadata_browser_wait_ms),
      auto_enrich_enabled: String(data.auto_enrich_enabled ?? 'false'),
      auto_enrich_interval_minutes: String(
        data.auto_enrich_interval_minutes ?? DEFAULTS.auto_enrich_interval_minutes
      ),
      auto_enrich_batch_size: String(data.auto_enrich_batch_size ?? DEFAULTS.auto_enrich_batch_size),
      job_stale_minutes: String(data.job_stale_minutes ?? DEFAULTS.job_stale_minutes),
      ai_audit_use_ai: String(data.ai_audit_use_ai ?? 'true'),
      ai_audit_batch_size: String(data.ai_audit_batch_size ?? DEFAULTS.ai_audit_batch_size),
      search_mode: String(data.search_mode || 'fts'),
      open_api_enabled: String(data.open_api_enabled || 'true'),
      allow_registration: String(data.allow_registration || 'true'),
      open_api_key: String(data.open_api_key || ''),
      open_api_rate_limit: String(data.open_api_rate_limit ?? DEFAULTS.open_api_rate_limit),
      alert_webhook_url: String(data.alert_webhook_url || ''),
      cors_origins: String(data.cors_origins || DEFAULTS.cors_origins)
    });
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () =>
      putJson('/api/admin/settings', {
        site_name: form.site_name,
        site_description: form.site_description,
        announcement: form.announcement,
        media_base_url: form.media_base_url,
        ai_provider: form.ai_provider,
        ai_model: form.ai_model,
        ai_external_base_url: form.ai_external_base_url,
        ai_external_model: form.ai_external_model,
        ai_filename_provider: form.ai_filename_provider,
        ai_filename_model: form.ai_filename_model,
        ai_classify_provider: form.ai_classify_provider,
        ai_classify_model: form.ai_classify_model,
        ai_temperature: Number(form.ai_temperature),
        ai_filename_max_tokens: Number(form.ai_filename_max_tokens),
        ai_classify_max_tokens: Number(form.ai_classify_max_tokens),
        ai_filename_prompt: form.ai_filename_prompt,
        ai_classify_prompt: form.ai_classify_prompt,
        ai_opening_prompt: form.ai_opening_prompt,
        ai_opening_chars: Number(form.ai_opening_chars),
        ai_tag_vocabulary: form.ai_tag_vocabulary,
        metadata_providers: form.metadata_providers,
        metadata_browser_fallback: form.metadata_browser_fallback === 'true',
        metadata_browser_concurrency: Number(form.metadata_browser_concurrency),
        metadata_browser_wait_ms: Number(form.metadata_browser_wait_ms),
        max_upload_txt_mb: Number(form.max_upload_txt_mb),
        max_upload_epub_mb: Number(form.max_upload_epub_mb),
        max_upload_other_mb: Number(form.max_upload_other_mb),
        import_upload_concurrency: Number(form.import_upload_concurrency),
        txt_stream_threshold_mb: Number(form.txt_stream_threshold_mb),
        txt_stream_chunk_mb: Number(form.txt_stream_chunk_mb),
        auto_enrich_enabled: form.auto_enrich_enabled === 'true',
        auto_enrich_interval_minutes: Number(form.auto_enrich_interval_minutes),
        auto_enrich_batch_size: Number(form.auto_enrich_batch_size),
        job_stale_minutes: Number(form.job_stale_minutes),
        ai_audit_use_ai: form.ai_audit_use_ai === 'true',
        ai_audit_batch_size: Number(form.ai_audit_batch_size),
        search_mode: form.search_mode,
        open_api_enabled: form.open_api_enabled === 'true',
        allow_registration: form.allow_registration === 'true',
        open_api_key: form.open_api_key,
        open_api_rate_limit: Number(form.open_api_rate_limit),
        alert_webhook_url: form.alert_webhook_url,
        cors_origins: form.cors_origins,
        auto_publish_threshold: Number(form.auto_publish_threshold),
        download_enabled: form.download_enabled === 'true',
        organize_by_category: form.organize_by_category === 'true',
        ...(clearAiKey ? { ai_external_api_key: '' } : newAiKey ? { ai_external_api_key: newAiKey } : {})
      }),
    onSuccess: async () => {
      toast.success('设置已保存');
      setNewAiKey('');
      setClearAiKey(false);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '保存失败')
  });

  const scheduleStatus = useQuery({
    queryKey: ['admin', 'auto-enrich-status'],
    queryFn: () =>
      api<{
        enabled: boolean;
        intervalMinutes: number;
        batchSize: number;
        lastRun: number;
        pending: number;
        providersEnabled: boolean;
      }>('/api/admin/auto-enrich/status'),
    refetchInterval: 30_000
  });

  const runEnrichNow = useMutation({
    mutationFn: () => postJson<{ scheduled: number }>('/api/admin/auto-enrich/run-now'),
    onSuccess: async result => {
      toast.success(`已入队 ${result.scheduled} 本补全任务`);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: error => toast.error(error instanceof Error ? error.message : '触发失败')
  });

  const testAi = useMutation({
    mutationFn: (body: {
      task?: 'filename' | 'classify';
      provider: 'workers' | 'external';
      model?: string;
      baseUrl?: string;
      apiKey?: string;
    }) => postJson<AiTestResult>('/api/admin/ai/test', body),
    onSuccess: result => {
      if (result.ok) {
        toast.success(`${result.provider} / ${result.model} 连通 · ${result.latencyMs}ms · ${result.sample || ''}`);
      } else {
        toast.error(`连接失败：${result.error || '未知错误'}`);
      }
    },
    onError: error => toast.error(error instanceof Error ? error.message : '测试失败')
  });

  function effectiveProvider(task: 'filename' | 'classify'): 'workers' | 'external' {
    const override = task === 'filename' ? form.ai_filename_provider : form.ai_classify_provider;
    const provider = override || form.ai_provider;
    if (provider === 'external' || provider === 'workers') return provider;
    if (task === 'filename') return 'workers';
    return settings.data?.ai_external_api_key_configured || newAiKey ? 'external' : 'workers';
  }

  function testTask(task: 'filename' | 'classify') {
    const provider = effectiveProvider(task);
    const taskModel = task === 'filename' ? form.ai_filename_model : form.ai_classify_model;
    const model = taskModel || (provider === 'external' ? form.ai_external_model : form.ai_model);
    testAi.mutate({
      task,
      provider,
      model,
      ...(provider === 'external'
        ? {
            baseUrl: form.ai_external_base_url,
            ...(newAiKey ? { apiKey: newAiKey } : {})
          }
        : {})
    });
  }

  function testExternal() {
    testAi.mutate({
      provider: 'external',
      model: form.ai_external_model,
      baseUrl: form.ai_external_base_url,
      ...(newAiKey ? { apiKey: newAiKey } : {})
    });
  }

  if (settings.isLoading) return <LoadingBlock label="正在读取设置" />;
  if (settings.error || !settings.data) return <ErrorState message="设置加载失败" retry={() => settings.refetch()} />;

  const saveButton = (
    <Button loading={save.isPending} onClick={() => save.mutate()}>
      <Save className="h-4 w-4" /> 保存设置
    </Button>
  );

  return (
    <div>
      <AdminPageHeader
        title="站点设置"
        description="页签按一本书的处理顺序排列：站点 → 导入与解析 → AI 与抓取 → 发布与自动化 → 搜索与接口 → 备份与通知。切换页签不会丢失未保存的修改。"
        actions={saveButton}
      />

      <div className="mb-5 flex flex-wrap gap-1.5 rounded-2xl border border-ink-900/10 bg-white/45 p-1.5">
        {TABS.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => changeTab(item.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                tab === item.id
                  ? 'bg-ink-900 text-paper shadow-[0_8px_20px_-14px_rgba(11,20,38,0.9)]'
                  : 'text-ink-500 hover:bg-white/70 hover:text-ink-900'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'site' ? (
        <AdminPanel title="站点信息">
          <div className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <Field label="站点名称">
                <Input value={form.site_name} onChange={event => setForm({ ...form, site_name: event.target.value })} />
              </Field>
              <Field label="站点描述">
                <Input
                  value={form.site_description}
                  onChange={event => setForm({ ...form, site_description: event.target.value })}
                />
              </Field>
            </div>
            <Field label="公告" hint="显示在首页顶部，留空不显示">
              <Textarea
                rows={2}
                value={form.announcement}
                onChange={event => setForm({ ...form, announcement: event.target.value })}
              />
            </Field>
            <Field label="媒体基础 URL（预留）" hint="当前封面统一走 /media；配置 R2 自定义域后可在此切换到独立域名">
              <Input
                value={form.media_base_url}
                onChange={event => setForm({ ...form, media_base_url: event.target.value })}
                placeholder="https://img.inkseek.wort.uk"
              />
            </Field>
            <SwitchRow
              label="开放原始文件下载"
              hint="关闭时前台隐藏下载按钮，API 也会拒绝下载"
              checked={form.download_enabled === 'true'}
              onChange={checked => setForm({ ...form, download_enabled: checked ? 'true' : 'false' })}
            />
          </div>
        </AdminPanel>
      ) : null}

      {tab === 'import' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="导入" description="文件进入系统时的第一道限制。">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="TXT 上限（MB）" hint="默认 30">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={form.max_upload_txt_mb}
                    onChange={event => setForm({ ...form, max_upload_txt_mb: event.target.value })}
                  />
                </Field>
                <Field label="EPUB 上限（MB）" hint="默认 50">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={form.max_upload_epub_mb}
                    onChange={event => setForm({ ...form, max_upload_epub_mb: event.target.value })}
                  />
                </Field>
                <Field label="其他格式上限（MB）" hint="默认 100；平台单请求上限 100MB">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={form.max_upload_other_mb}
                    onChange={event => setForm({ ...form, max_upload_other_mb: event.target.value })}
                  />
                </Field>
              </div>
              <Field label="导入并发数" hint="1-8；同时上传的文件数，批量初始化时可调高">
                <Input
                  type="number"
                  min={1}
                  max={8}
                  value={form.import_upload_concurrency}
                  onChange={event => setForm({ ...form, import_upload_concurrency: event.target.value })}
                />
              </Field>
              <p className="rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-[11px] leading-relaxed text-ink-300">
                导入时先按文件名规则识别书名与作者，并计算 SHA-256 去重；这一步不调用 AI，也不会读取完整正文。
              </p>
            </div>
          </AdminPanel>

          <AdminPanel title="解析" description="解析任务读取原始文件、识别编码并切分章节。">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="切片阈值（MB）" hint="不超过该大小的 TXT 整本解析，默认 20">
                  <Input
                    type="number"
                    min={5}
                    max={100}
                    value={form.txt_stream_threshold_mb}
                    onChange={event => setForm({ ...form, txt_stream_threshold_mb: event.target.value })}
                  />
                </Field>
                <Field label="切片大小（MB）" hint="超过阈值后按该大小分段读取，默认 15">
                  <Input
                    type="number"
                    min={4}
                    max={60}
                    value={form.txt_stream_chunk_mb}
                    onChange={event => setForm({ ...form, txt_stream_chunk_mb: event.target.value })}
                  />
                </Field>
              </div>
              <p className="rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-[11px] leading-relaxed text-ink-300">
                TXT 会识别 UTF-8 / GB18030 / Big5 并切分章节；EPUB 读取 OPF 元数据与内嵌封面。解析阶段只使用规则和文件内明确写出的信息，不调用 AI。
              </p>
            </div>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'ai' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="AI 运行模式" description="全局模型与密钥；下面每个环节可以单独覆盖模型。">
            <div className="space-y-4">
              <Field label="AI 模式">
                <Select
                  value={form.ai_provider}
                  onChange={event => setForm({ ...form, ai_provider: event.target.value })}
                >
                  <option value="hybrid">混合（推荐）</option>
                  <option value="workers">仅 Workers AI</option>
                  <option value="external">仅外部 API</option>
                  <option value="off">关闭 AI</option>
                </Select>
              </Field>
              <Field label="Workers AI 模型" hint="默认 @cf/qwen/qwen3.8-27b，可替换为账号可用模型">
                <Input value={form.ai_model} onChange={event => setForm({ ...form, ai_model: event.target.value })} />
              </Field>
              <Field label="外部 API 地址" hint="NVIDIA NIM 填 https://integrate.api.nvidia.com/v1">
                <Input
                  value={form.ai_external_base_url}
                  onChange={event => setForm({ ...form, ai_external_base_url: event.target.value })}
                />
              </Field>
              <Field
                label="外部模型"
                hint="NVIDIA 示例：meta/llama-3.1-70b-instruct；JSON 任务建议用 instruct 模型，推理模型会自动读取 reasoning_content"
              >
                <Input
                  value={form.ai_external_model}
                  onChange={event => setForm({ ...form, ai_external_model: event.target.value })}
                  placeholder="meta/llama-3.1-70b-instruct"
                />
              </Field>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className="text-[11px] text-vermilion hover:underline"
                  onClick={() =>
                    setForm({
                      ...form,
                      ai_external_base_url: 'https://integrate.api.nvidia.com/v1',
                      ai_external_model: 'meta/llama-3.1-70b-instruct'
                    })
                  }
                >
                  使用 NVIDIA NIM 预设（OpenAI 兼容）
                </button>
                <button type="button" className="text-[11px] text-ink-500 hover:underline" onClick={() => testExternal()}>
                  测试外部 API
                </button>
              </div>
              <Field
                label="外部 API Key"
                hint={
                  settings.data.ai_external_api_key_configured
                    ? '已配置；留空保持不变'
                    : '未配置；填写后启用外部 AI（NVIDIA Key 以 nvapi- 开头）'
                }
              >
                <Input
                  type="password"
                  value={newAiKey}
                  onChange={event => {
                    setNewAiKey(event.target.value);
                    setClearAiKey(false);
                  }}
                  placeholder={settings.data.ai_external_api_key_configured ? '已配置，输入新 Key 可替换' : 'sk-...'}
                />
              </Field>
              {settings.data.ai_external_api_key_configured ? (
                <button
                  type="button"
                  onClick={() => {
                    setClearAiKey(true);
                    setNewAiKey('');
                  }}
                  className="text-[11px] text-red-600 hover:underline"
                >
                  {clearAiKey ? '将在保存时清除 Key（点击撤销）' : '清除已配置的 Key'}
                </button>
              ) : null}
              <Field label="温度" hint="0-1.5，越低越稳定；所有 AI 环节共用">
                <Input
                  type="number"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={form.ai_temperature}
                  onChange={event => setForm({ ...form, ai_temperature: event.target.value })}
                />
              </Field>
            </div>
          </AdminPanel>

          <AdminPanel title="基础信息识别" description="补全流程的第一步：文件名 + 正文开头，识别书名、作者、别名、版本与初步分类。">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-[140px_1fr] sm:items-end">
                <Field label="模型来源">
                  <Select
                    value={form.ai_filename_provider}
                    onChange={event => setForm({ ...form, ai_filename_provider: event.target.value })}
                  >
                    <option value="">继承全局</option>
                    <option value="workers">Workers AI</option>
                    <option value="external">外部 API</option>
                  </Select>
                </Field>
                <Field label="模型名" hint="留空继承全局模型">
                  <Input
                    value={form.ai_filename_model}
                    onChange={event => setForm({ ...form, ai_filename_model: event.target.value })}
                    placeholder="留空继承全局模型"
                  />
                </Field>
              </div>
              <Field label="max tokens" hint="默认 6000；推理模型已关闭思考，token 主要留给 JSON 输出">
                <Input
                  type="number"
                  min={200}
                  max={8000}
                  step={100}
                  value={form.ai_filename_max_tokens}
                  onChange={event => setForm({ ...form, ai_filename_max_tokens: event.target.value })}
                />
              </Field>
              <PromptField
                label="提示词"
                hint="书名以文件名为准；作者、分类、标签只采用文件名或正文开头中明确写出的内容，没有明确写出时留空，不允许猜测编造。"
                value={form.ai_filename_prompt}
                defaultValue={DEFAULT_FILENAME_PROMPT}
                onChange={value => setForm({ ...form, ai_filename_prompt: value })}
              />
              <Button variant="ghost" size="sm" loading={testAi.isPending} onClick={() => testTask('filename')}>
                <PlugZap className="h-3.5 w-3.5" /> 测试该环节
              </Button>
            </div>
          </AdminPanel>

          <AdminPanel
            title="主角名识别"
            description="仅在基础信息识别后仍然没有作者时触发，用于百科词条旁证，不写入简介。"
          >
            <div className="space-y-4">
              <PromptField
                label="提示词"
                hint="只从正文开头提取主角姓名；无法确定就留空。主角名只参与百科校验。"
                value={form.ai_opening_prompt}
                defaultValue={DEFAULT_OPENING_PROMPT}
                onChange={value => setForm({ ...form, ai_opening_prompt: value })}
              />
              <Field label="截取字符数" hint="从正文开头截取多少个字符用于识别，200-8000，默认 5000">
                <Input
                  type="number"
                  min={200}
                  max={8000}
                  step={100}
                  value={form.ai_opening_chars}
                  onChange={event => setForm({ ...form, ai_opening_chars: event.target.value })}
                />
              </Field>
              <p className="rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-[11px] leading-relaxed text-ink-300">
                该步骤复用「基础信息识别」的模型来源与模型名；触发条件只有「没有作者」，与置信度无关。
              </p>
            </div>
          </AdminPanel>

          <AdminPanel title="可信源抓取" description="主角名之后执行：百度百科优先，百科成功后不再请求起点。">
            <div className="space-y-4">
              <Field label="元数据抓取源" hint="默认 baike,qidian：百科优先，成功则不再请求起点；填 none 关闭抓取">
                <Input
                  value={form.metadata_providers}
                  onChange={event => setForm({ ...form, metadata_providers: event.target.value })}
                />
              </Field>
              <SwitchRow
                label="反爬页面用 Browser Rendering"
                hint="起点/百科直连被挑战时，用 Cloudflare 无头浏览器执行 JS 再抓取；免费额度每天 10 分钟"
                checked={form.metadata_browser_fallback === 'true'}
                onChange={checked => setForm({ ...form, metadata_browser_fallback: checked ? 'true' : 'false' })}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="浏览器并发上限" hint="1-10；账号级并发由 Cloudflare Browser Rendering 限制">
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={form.metadata_browser_concurrency}
                    onChange={event => setForm({ ...form, metadata_browser_concurrency: event.target.value })}
                  />
                </Field>
                <Field label="渲染等待（ms）" hint="JS 探针加载后的额外等待，默认 1000">
                  <Input
                    type="number"
                    min={500}
                    max={10000}
                    step={100}
                    value={form.metadata_browser_wait_ms}
                    onChange={event => setForm({ ...form, metadata_browser_wait_ms: event.target.value })}
                  />
                </Field>
              </div>
              <p className="text-[11px] leading-relaxed text-ink-300">
                百科会校验书名相似度、小说类词条与作者一致性；没有作者时要求书名完全一致且词条提到作者，或用主角名旁证。无法确认时宁可不采纳，再回退起点。
              </p>
            </div>
          </AdminPanel>

          <AdminPanel title="AI 补全" description="可信源之后执行：只在简介缺失、标签不足或分类缺失时补齐。">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-[140px_1fr] sm:items-end">
                <Field label="模型来源">
                  <Select
                    value={form.ai_classify_provider}
                    onChange={event => setForm({ ...form, ai_classify_provider: event.target.value })}
                  >
                    <option value="">继承全局</option>
                    <option value="workers">Workers AI</option>
                    <option value="external">外部 API</option>
                  </Select>
                </Field>
                <Field label="模型名" hint="留空继承全局模型">
                  <Input
                    value={form.ai_classify_model}
                    onChange={event => setForm({ ...form, ai_classify_model: event.target.value })}
                    placeholder="留空继承全局模型"
                  />
                </Field>
              </div>
              <Field label="max tokens" hint="默认 15000；简介与标签输出更长，推理模型已关闭思考">
                <Input
                  type="number"
                  min={500}
                  max={16000}
                  step={100}
                  value={form.ai_classify_max_tokens}
                  onChange={event => setForm({ ...form, ai_classify_max_tokens: event.target.value })}
                />
              </Field>
              <PromptField
                label="提示词"
                hint="分类与标签候选清单会自动追加；可信源已有标签时不会混入 AI 标签。"
                value={form.ai_classify_prompt}
                defaultValue={DEFAULT_CLASSIFY_PROMPT}
                onChange={value => setForm({ ...form, ai_classify_prompt: value })}
              />
              <Button variant="ghost" size="sm" loading={testAi.isPending} onClick={() => testTask('classify')}>
                <PlugZap className="h-3.5 w-3.5" /> 测试该环节
              </Button>
              <Field
                label="AI 标签清单"
                hint="逗号分隔；AI 只能从该清单选标签，可信源标签不受限制。清空恢复内置 74 项"
              >
                <Textarea
                  rows={3}
                  value={form.ai_tag_vocabulary}
                  onChange={event => setForm({ ...form, ai_tag_vocabulary: event.target.value })}
                  placeholder="豪门,孤儿,盗贼,特工,黑客,明星..."
                />
              </Field>
            </div>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'automation' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="定时补全">
            <div className="space-y-4">
              <p className="text-[11px] leading-relaxed text-ink-300">
                大批量导入时可以先把「元数据抓取源」设为 none 快速入库，再开启定时补全，让系统按间隔分批抓取，避免实时并发过高被外部站点限流。
                补全只处理「已解析出章节、但从未抓过元数据」的书。
              </p>
              <SwitchRow
                label="启用定时补全"
                hint="每 15 分钟检查一次是否到点；抓取源为 none 时自动跳过"
                checked={form.auto_enrich_enabled === 'true'}
                onChange={checked => setForm({ ...form, auto_enrich_enabled: checked ? 'true' : 'false' })}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="补全间隔（分钟）" hint="15-1440，默认 30">
                  <Input
                    type="number"
                    min={15}
                    max={1440}
                    value={form.auto_enrich_interval_minutes}
                    onChange={event => setForm({ ...form, auto_enrich_interval_minutes: event.target.value })}
                  />
                </Field>
                <Field label="每次补全本数" hint="1-200，默认 50；每轮最多入队这么多本">
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    value={form.auto_enrich_batch_size}
                    onChange={event => setForm({ ...form, auto_enrich_batch_size: event.target.value })}
                  />
                </Field>
              </div>
              {scheduleStatus.data ? (
                <div className="rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-500">
                    <span>
                      待补全 <b className="text-ink-900">{scheduleStatus.data.pending}</b> 本
                    </span>
                    <span>
                      上次调度{' '}
                      <b className="text-ink-900">
                        {scheduleStatus.data.lastRun ? new Date(scheduleStatus.data.lastRun).toLocaleString() : '从未执行'}
                      </b>
                    </span>
                    <span className={scheduleStatus.data.providersEnabled ? 'text-jade' : 'text-red-600'}>
                      抓取源{scheduleStatus.data.providersEnabled ? '已启用' : '已关闭（none）'}
                    </span>
                  </div>
                  <div className="mt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={runEnrichNow.isPending}
                      onClick={() => runEnrichNow.mutate()}
                      disabled={!scheduleStatus.data.providersEnabled}
                    >
                      立即补全一批（{scheduleStatus.data.batchSize} 本）
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </AdminPanel>

          <AdminPanel title="发布与存储" description="补全完成后的最后两步：按置信度决定是否发布，并把原文整理进分类目录。">
            <div className="space-y-4">
              <Field label="自动发布阈值" hint="0-1；置信度达到阈值且具备封面时自动发布，否则进入待审核">
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={form.auto_publish_threshold}
                  onChange={event => setForm({ ...form, auto_publish_threshold: event.target.value })}
                />
              </Field>
              <SwitchRow
                label="按分类整理存储目录"
                hint="分类确定后把原文移动到 library/分类/bookId/，并按「书名 - 作者」重命名；关闭则保留 inbox 原路径"
                checked={form.organize_by_category === 'true'}
                onChange={checked => setForm({ ...form, organize_by_category: checked ? 'true' : 'false' })}
              />
              <p className="rounded-xl border border-ink-900/10 bg-white/40 px-4 py-3 text-[11px] leading-relaxed text-ink-300">
                存储文件名在这里生成；之后修改书名或作者并重新补全，或执行「整理已有书籍」，才会按新元数据重命名。
              </p>
            </div>
          </AdminPanel>

          <AdminPanel title="任务与 AI 整理">
            <div className="space-y-4">
              <Field
                label="僵死任务判定（分钟）"
                hint="10-120，默认 10；任务超过该时间没有心跳就自动回收，未达重试上限的重新入队"
              >
                <Input
                  type="number"
                  min={10}
                  max={120}
                  value={form.job_stale_minutes}
                  onChange={event => setForm({ ...form, job_stale_minutes: event.target.value })}
                />
              </Field>
              <SwitchRow
                label="AI 查重时调用模型确认"
                hint="规则拿不准的书名（错别字、多字少字、版本后缀）交给 AI 判断；关闭则只保留规则结果"
                checked={form.ai_audit_use_ai === 'true'}
                onChange={checked => setForm({ ...form, ai_audit_use_ai: checked ? 'true' : 'false' })}
              />
              <Field label="AI 整理每次扫描本数" hint="1-500，默认 100；分批扫描，避免单次任务过长">
                <Input
                  type="number"
                  min={1}
                  max={500}
                  value={form.ai_audit_batch_size}
                  onChange={event => setForm({ ...form, ai_audit_batch_size: event.target.value })}
                />
              </Field>
            </div>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'interfaces' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="搜索">
            <div className="space-y-4">
              <Field label="搜索模式">
                <Select value={form.search_mode} onChange={event => setForm({ ...form, search_mode: event.target.value })}>
                  <option value="fts">FTS5 2-gram（推荐）</option>
                  <option value="like">LIKE 模糊匹配</option>
                </Select>
              </Field>
              <p className="text-[11px] leading-relaxed text-ink-300">
                FTS5 对中文使用双字切分；修改搜索模式后即刻生效。若搜索异常可在任务中心重建索引。
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await api('/api/admin/search/rebuild', { method: 'POST', body: '{}' });
                  toast.success('索引重建任务已入队');
                }}
              >
                重建搜索索引
              </Button>
            </div>
          </AdminPanel>

          <AdminPanel title="Open API">
            <div className="space-y-4">
              <SwitchRow
                label="启用 Open API"
                hint="供 Atlas 等聚合项目读取书目"
                checked={form.open_api_enabled === 'true'}
                onChange={checked => setForm({ ...form, open_api_enabled: checked ? 'true' : 'false' })}
              />
              <SwitchRow
                label="开放新用户注册"
                hint="关闭后仅管理员可在后台「用户管理」中创建新账号"
                checked={form.allow_registration === 'true'}
                onChange={checked => setForm({ ...form, allow_registration: checked ? 'true' : 'false' })}
              />
              <Field label="API Key" hint="留空表示公开只读；填写后调用方需带 X-API-Key">
                <Input value={form.open_api_key} onChange={event => setForm({ ...form, open_api_key: event.target.value })} />
              </Field>
              <Field label="限流（次/分钟/IP）" hint="默认 120；填 0 关闭限流">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={form.open_api_rate_limit}
                  onChange={event => setForm({ ...form, open_api_rate_limit: event.target.value })}
                />
              </Field>
              <Field label="CORS 允许来源" hint="逗号分隔，例如 https://atlas.wort.uk">
                <Input value={form.cors_origins} onChange={event => setForm({ ...form, cors_origins: event.target.value })} />
              </Field>
              <p className="text-[11px] text-ink-300">
                接口：<code>/api/open/v1/search?q=关键词</code>、<code>/api/open/v1/books?updated_since=毫秒</code>，
                OpenSearch 描述：<code>/opensearch.xml</code>
              </p>
            </div>
          </AdminPanel>
        </div>
      ) : null}

      {tab === 'maintenance' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title="备份与恢复">
            <div className="space-y-4">
              <p className="text-[11px] leading-relaxed text-ink-300">
                导出 D1 元数据（书籍、作者、分类、标签、设置）。R2 原文与封面需用对象存储工具另行备份。
                恢复采用「忽略已存在记录」的方式补齐，不会覆盖现有数据。
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={exportBackup}>导出备份 JSON</Button>
                <label className="btn-ghost btn-sm cursor-pointer">
                  <input
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={event => {
                      const file = event.target.files?.[0];
                      if (file) void restoreBackup(file);
                      event.target.value = '';
                    }}
                  />
                  {restoring ? '恢复中…' : '导入备份'}
                </label>
              </div>
            </div>
          </AdminPanel>

          <AdminPanel title="通知">
            <div className="space-y-4">
              <Field
                label="任务告警 Webhook"
                hint="留空关闭；任务僵死或进入死信时，向该地址 POST JSON（type/at/health）"
              >
                <Input
                  value={form.alert_webhook_url}
                  onChange={event => setForm({ ...form, alert_webhook_url: event.target.value })}
                  placeholder="https://example.com/hooks/inkseek"
                />
              </Field>
              <p className="text-[11px] leading-relaxed text-ink-300">
                任务健康检查由定时清理任务触发；僵死任务会按「任务与 AI 整理」中的判定时间回收。
              </p>
            </div>
          </AdminPanel>
        </div>
      ) : null}

      <div className="mt-5 flex justify-end">{saveButton}</div>
    </div>
  );
}
