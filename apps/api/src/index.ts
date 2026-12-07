import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from './types.js';
import { storesRoutes } from './routes/stores.js';
import { staffRoutes } from './routes/staff.js';
import { requestsRoutes } from './routes/requests.js';
import { shiftsRoutes } from './routes/shifts.js';
import { aiRoutes } from './routes/ai.js';

const app = new Hono<AppEnv>();

app.use('/api/*', async (c, next) => {
  const middleware = cors({
    origin: c.env.CORS_ORIGIN || '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Staff-Token', 'X-Admin-Key'],
  });
  return middleware(c, next);
});

app.get('/api/health', async (c) => {
  try {
    const row = await c.env.DB.prepare('SELECT COUNT(*) AS store_count FROM stores').first<{
      store_count: number;
    }>();
    return c.json({
      ok: true,
      environment: c.env.ENVIRONMENT,
      geminiModel: c.env.GEMINI_MODEL,
      storeCount: row?.store_count ?? 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database check failed';
    return c.json({ ok: false, error: message }, 500);
  }
});

app.route('/api', storesRoutes);
app.route('/api', staffRoutes);
app.route('/api', requestsRoutes);
app.route('/api', shiftsRoutes);
app.route('/api', aiRoutes);

app.notFound((c) => {
  return c.json({ error: 'Not Found', message: '指定されたAPIエンドポイントが存在しません。' }, 404);
});

app.onError((err, c) => {
  if (err instanceof SyntaxError) {
    return c.json({ error: 'Bad Request', message: 'リクエストのJSON形式が不正です。' }, 400);
  }
  console.error('Unhandled API error:', err);
  return c.json({ error: 'Internal Server Error', message: 'サーバー内部でエラーが発生しました。' }, 500);
});

export default app;
