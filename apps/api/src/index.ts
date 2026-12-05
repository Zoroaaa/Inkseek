import { Hono } from 'hono';
import type { AppEnv, Env, JobMessage } from './types';
import { errorHandler, notFoundHandler } from './middleware/error';
import { csrfMiddleware, securityHeaders } from './middleware/security';
import { authRoutes } from './routes/auth';
import { adminRoutes } from './routes/admin';
import { publicRoutes } from './routes/public';
import { openRoutes } from './routes/open';
import { mediaHandler } from './routes/media';
import { opensearchHandler, robotsHandler, seoBookHandler, seoReadHandler, sitemapHandler } from './routes/site';
import { handleQueue } from './jobs/consumer';
import { runCleanup } from './jobs/consumer';
import { runAutoEnrich } from './services/auto-enrich-service';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set('requestId', requestId);
  await next();
  c.header('X-Request-Id', requestId);
});
app.use('*', securityHeaders);
app.use('*', csrfMiddleware);

app.route('/api/auth', authRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/open/v1', openRoutes);
app.route('/api', publicRoutes);

app.on(['GET', 'HEAD'], '/media/*', mediaHandler);
app.get('/book/:id', seoBookHandler);
app.get('/read/:id/:chapter', seoReadHandler);
app.get('/sitemap.xml', sitemapHandler);
app.get('/robots.txt', robotsHandler);
app.get('/opensearch.xml', opensearchHandler);

app.all('/api/*', notFoundHandler);
app.all('*', c => c.env.ASSETS.fetch(c.req.raw));

app.onError(errorHandler);

export default {
  fetch: app.fetch,
  queue: async (batch: MessageBatch<unknown>, env: Env) => {
    await handleQueue(batch as MessageBatch<JobMessage>, env);
  },
  scheduled: async (controller: ScheduledController, env: Env, ctx: ExecutionContext) => {
    // 每 6 小时的 cron 做清理；每 15 分钟的 cron 负责定时补全调度
    if (controller.cron === '17 */6 * * *') {
      ctx.waitUntil(runCleanup(env));
      return;
    }
    ctx.waitUntil(
      runAutoEnrich(env).catch(error => {
        console.error('[inkseek] auto enrich failed', error instanceof Error ? error.message : error);
      })
    );
  }
} satisfies ExportedHandler<Env>;
