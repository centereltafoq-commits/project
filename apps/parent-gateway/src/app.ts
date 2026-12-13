import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Client } from '@libsql/client';
import { ensureGatewaySchema } from './db/schema';
import { createTursoClient } from './db/turso.client';
import { createAuthRoutes } from './routes/auth.routes';
import { createInternalRoutes } from './routes/internal.routes';
import { createParentRoutes } from './routes/parent.routes';
import type { GatewayEnv } from './types/env.types';

export function createGatewayApp(options?: { dbOverride?: Client }) {
  const app = new Hono<{ Bindings: GatewayEnv }>();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Center-Api-Key'],
    }),
  );

  // Enterprise security headers on every response
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (c.req.path.startsWith('/api/')) {
      c.header('Cache-Control', 'no-store');
    }
  });

  // Request payload size caps (DoS defense)
  app.use('/api/*', async (c, next) => {
    const contentLength = Number(c.req.header('content-length') || 0);
    const maxBytes = c.req.path.startsWith('/api/internal/') ? 3 * 1024 * 1024 : 16 * 1024;
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return c.json({ error: 'حجم الطلب يتجاوز الحد المسموح به' }, 413);
    }
    await next();
  });

  const resolveDb = (env: GatewayEnv): Client => {
    if (options?.dbOverride) return options.dbOverride;
    return createTursoClient(env);
  };

  app.use('/api/*', async (c, next) => {
    const db = resolveDb(c.env);
    await ensureGatewaySchema(db, options?.dbOverride ? undefined : c.env.TURSO_DATABASE_URL?.trim());
    await next();
  });

  app.get('/health', (c) =>
    c.json({ ok: true, service: 'edu-center-parent-gateway', timestamp: new Date().toISOString() }),
  );

  app.route('/api/auth', createAuthRoutes(resolveDb));
  app.route('/api/parent', createParentRoutes(resolveDb));
  app.route('/api/internal', createInternalRoutes(resolveDb));

  app.onError((err, c) => {
    console.error('[ParentGatewayError]', err);
    return c.json({ error: 'حدث خطأ غير متوقع في الخادم' }, 500);
  });

  return app;
}
