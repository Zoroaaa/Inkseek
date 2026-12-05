import type { Env } from '../types';

/**
 * 跨 isolate 的外部请求节流。
 *
 * Worker 的 isolate 内存无法共享，7000 本书的导入又会由多个 isolate 同时处理，
 * 因此用 D1 表做分布式「并发槽 + 最小间隔 + 窗口预算」：
 * - maxConcurrent：同一 host 同时在途的请求上限
 * - minIntervalMs：同一 host 两次请求之间的最小间隔
 * - windowCount / windowMs：时间窗口内的调用预算（用于浏览器渲染这类昂贵操作）
 */
export interface ThrottleConfig {
  maxConcurrent: number;
  minIntervalMs: number;
  windowCount?: number;
  windowMs?: number;
}

const DEFAULT_WINDOW_MS = 60 * 60 * 1000;
const MAX_WAIT_MS = 20_000;
const POLL_MS = 200;

/** 每个 isolate 只需为同一 host 建一次行 */
const ensured = new Set<string>();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || 'unknown';
  } catch {
    return 'unknown';
  }
}

function configForHost(host: string): ThrottleConfig {
  if (host.includes('qidian.com')) return { maxConcurrent: 3, minIntervalMs: 400 };
  if (host.includes('douban.com')) return { maxConcurrent: 2, minIntervalMs: 800 };
  if (host.includes('baidu.com')) return { maxConcurrent: 2, minIntervalMs: 800 };
  return { maxConcurrent: 4, minIntervalMs: 150 };
}

async function ensureHost(db: D1Database, host: string): Promise<void> {
  if (ensured.has(host)) return;
  await db
    .prepare(
      'INSERT OR IGNORE INTO external_throttle (host, inflight, last_started_at, window_start, window_count, updated_at) VALUES (?, 0, 0, 0, 0, ?)'
    )
    .bind(host, Date.now())
    .run();
  ensured.add(host);
}

async function tryAcquire(db: D1Database, host: string, config: ThrottleConfig): Promise<boolean> {
  const now = Date.now();
  const windowCount = config.windowCount ?? 0;
  const windowCutoff = now - (config.windowMs ?? DEFAULT_WINDOW_MS);
  // 单条原子 UPDATE 同时校验并发、间隔与窗口预算；SQLite SET 右侧引用的是旧值
  const result = await db
    .prepare(
      `UPDATE external_throttle
       SET inflight = inflight + 1,
           last_started_at = ?,
           window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END,
           window_count = CASE WHEN window_start <= ? THEN 1 ELSE window_count + 1 END,
           updated_at = ?
       WHERE host = ?
         AND inflight < ?
         AND last_started_at <= ?
         AND (? = 0 OR window_start <= ? OR window_count < ?)`
    )
    .bind(
      now,
      windowCutoff,
      now,
      windowCutoff,
      now,
      host,
      config.maxConcurrent,
      now - config.minIntervalMs,
      windowCount,
      windowCutoff,
      windowCount
    )
    .run();
  return Boolean(result.meta.changes);
}

async function forceAcquire(db: D1Database, host: string): Promise<void> {
  const now = Date.now();
  await db
    .prepare('UPDATE external_throttle SET inflight = inflight + 1, last_started_at = ?, updated_at = ? WHERE host = ?')
    .bind(now, now, host)
    .run();
}

async function release(db: D1Database, host: string): Promise<void> {
  await db
    .prepare(
      'UPDATE external_throttle SET inflight = CASE WHEN inflight > 0 THEN inflight - 1 ELSE 0 END, updated_at = ? WHERE host = ?'
    )
    .bind(Date.now(), host)
    .run();
}

/**
 * 等待式节流：拿不到槽位就轮询等待，超时后放行。
 * 用于「宁可略微超限也不要让导入失败」的场景（元数据抓取、封面下载、AI）。
 */
export async function withThrottle<T>(
  env: Env,
  key: string,
  config: ThrottleConfig,
  fn: () => Promise<T>
): Promise<T> {
  const host = key === 'browser' ? key : hostOf(key);
  await ensureHost(env.DB, host);
  const deadline = Date.now() + MAX_WAIT_MS;
  let acquired = false;
  while (Date.now() < deadline) {
    if (await tryAcquire(env.DB, host, config)) {
      acquired = true;
      break;
    }
    await sleep(POLL_MS + Math.random() * 120);
  }
  if (!acquired) {
    console.warn('[inkseek] throttle wait timeout, proceeding', host);
    await forceAcquire(env.DB, host);
  }
  try {
    return await fn();
  } finally {
    await release(env.DB, host);
  }
}

export const QIDIAN_THROTTLE = configForHost('www.qidian.com');
export const DOUBAN_THROTTLE = configForHost('book.douban.com');
export const BAIKE_THROTTLE = configForHost('baike.baidu.com');
export const COVER_THROTTLE: ThrottleConfig = { maxConcurrent: 4, minIntervalMs: 150 };
export const AI_THROTTLE: ThrottleConfig = { maxConcurrent: 4, minIntervalMs: 120 };

/** 浏览器渲染属于账号级稀缺资源：并发压到 4，每小时最多 400 次，超预算直接跳过。 */
export const BROWSER_THROTTLE: ThrottleConfig = {
  maxConcurrent: 4,
  minIntervalMs: 300,
  windowCount: 400,
  windowMs: 60 * 60 * 1000
};

/** 按 URL host 自动选择元数据抓取配置 */
export function throttleForUrl(url: string): ThrottleConfig {
  return configForHost(hostOf(url));
}

/**
 * 非等待式节流：拿不到槽位立即返回 false，由调用方决定降级（如浏览器渲染）。
 */
export async function tryThrottle<T>(
  env: Env,
  key: string,
  config: ThrottleConfig,
  fn: () => Promise<T>
): Promise<{ acquired: boolean; value?: T }> {
  const host = key === 'browser' ? key : hostOf(key);
  await ensureHost(env.DB, host);
  if (!(await tryAcquire(env.DB, host, config))) return { acquired: false };
  try {
    return { acquired: true, value: await fn() };
  } finally {
    await release(env.DB, host);
  }
}
