import puppeteer, { type BrowserWorker, type Page } from '@cloudflare/puppeteer';
import type { Env } from '../types';
import { BROWSER_THROTTLE, tryThrottle } from '../lib/throttle';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export interface RenderOptions {
  /** 页面加载后等待 JS 探针执行的毫秒数 */
  waitMs?: number;
  /** 当前 isolate 内同时打开的浏览器上限（账号级并发仍由 Cloudflare 限制） */
  concurrency?: number;
}

let activeSessions = 0;
const waiters: Array<() => void> = [];

async function acquireSlot(limit: number): Promise<void> {
  if (activeSessions < limit) {
    activeSessions += 1;
    return;
  }
  await new Promise<void>(resolve => waiters.push(resolve));
  activeSessions += 1;
}

function releaseSlot(): void {
  activeSessions = Math.max(0, activeSessions - 1);
  const next = waiters.shift();
  if (next) next();
}

async function withPage<T>(
  env: Env,
  url: string,
  options: RenderOptions,
  read: (page: Page) => Promise<T>
): Promise<T> {
  if (!env.BROWSER) throw new Error('未绑定 Browser Rendering');
  const limit = Math.max(1, Math.min(10, options.concurrency ?? 8));
  const waitMs = Math.max(500, Math.min(10_000, options.waitMs ?? 1000));
  await acquireSlot(limit);
  try {
    // 跨 isolate 的账号级预算：并发 + 每小时次数，超预算直接跳过，避免 7000 本批量导入被渲染拖死
    const slot = await Promise.race([
      tryThrottle(env, 'browser', BROWSER_THROTTLE, async () => {
        let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
        try {
          browser = await puppeteer.launch(env.BROWSER as BrowserWorker);
          const page = await browser.newPage();
          await page.setUserAgent(UA);
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
          // JS 探针通常会重载页面；等正文出现，避免抓到 300 字节的挑战页
          await page
            .waitForFunction(() => document.body && document.body.innerText.trim().length > 200, {
              timeout: 10_000,
              polling: 500
            })
            .catch(() => undefined);
          await new Promise(resolve => setTimeout(resolve, waitMs));
          return await read(page);
        } finally {
          if (browser) await browser.close().catch(() => undefined);
        }
      }),
      // 浏览器启动/关闭没有内置超时，整体兜底，避免任务一直挂起
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('浏览器渲染超时（120 秒）')), 120_000);
      })
    ]);
    if (!slot.acquired) throw new Error('浏览器渲染配额已用尽，跳过本次渲染');
    return slot.value as T;
  } finally {
    releaseSlot();
  }
}

/** 渲染 HTML 页面（起点/百科等被 JS 探针拦截的页面）。 */
export async function renderHtml(env: Env, url: string, options: RenderOptions = {}): Promise<string> {
  return withPage(env, url, options, async page => {
    let html = await page.content();
    if (html.length < 1500) {
      // 挑战页重载可能晚于 waitForFunction，再等一轮
      await new Promise(resolve => setTimeout(resolve, 3000));
      html = await page.content();
    }
    if (html.length < 1500) throw new Error(`渲染结果过短（${html.length} 字节）`);
    return html;
  });
}

/** 渲染 JSON/纯文本接口，返回页面可见文本。 */
export async function renderText(env: Env, url: string, options: RenderOptions = {}): Promise<string> {
  return withPage(env, url, options, async page => {
    const text = await page.evaluate(() => document.body.innerText);
    if (!text.trim()) throw new Error('渲染结果为空');
    return text;
  });
}
