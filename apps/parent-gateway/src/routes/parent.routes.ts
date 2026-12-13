import { Hono } from 'hono';
import type { Client } from '@libsql/client';
import type { GatewayEnv } from '../types/env.types';
import {
  type ParentAuthVariables,
  requireParentJwt,
} from '../middlewares/auth.middleware';
import { createRateLimiter } from '../middlewares/rate-limit.middleware';
import {
  listChannelMessages,
  listParentChannels,
  markParentMessagesRead,
} from '../services/messages.service';
import { getCenterConfigMap } from '../services/purge.service';
import { getParentChildren } from '../services/students.service';

export function createParentRoutes(getDb: (env: GatewayEnv) => Client) {
  const app = new Hono<{ Bindings: GatewayEnv; Variables: ParentAuthVariables }>();

  app.use('*', createRateLimiter({ windowMs: 60_000, maxRequests: 60, keyPrefix: 'parent-api' }));
  app.use('*', requireParentJwt);

  app.get('/me', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const db = getDb(c.env);
    const [children, channels, centerConfig] = await Promise.all([
      getParentChildren(db, guardianPhone),
      listParentChannels(db, guardianPhone),
      getCenterConfigMap(db),
    ]);
    const totalUnread = channels.reduce((sum, ch) => sum + ch.unreadCount, 0);

    return c.json({
      guardianPhone,
      centerName: centerConfig.center_name || 'تواصل السنتر',
      children,
      totalUnread,
    });
  });

  app.get('/channels', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const db = getDb(c.env);
    const channels = await listParentChannels(db, guardianPhone);
    return c.json({ channels });
  });

  app.get('/channels/:channel/messages', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const channel = c.req.param('channel').trim().slice(0, 32);
    if (!/^[A-Z0-9_-]+$/i.test(channel)) {
      return c.json({ error: 'معرف القناة غير صالح' }, 400);
    }
    const limit = Number(c.req.query('limit') || 60);
    const db = getDb(c.env);
    const messages = await listChannelMessages(db, guardianPhone, channel, limit);
    return c.json({ channel, messages });
  });

  app.post('/messages/mark-read', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const body = await c.req
      .json<{ channel?: string; messageIds?: string[] }>()
      .catch(() => ({}));
    const db = getDb(c.env);
    const result = await markParentMessagesRead(db, guardianPhone, body);
    return c.json(result);
  });

  app.get('/children', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const db = getDb(c.env);
    const children = await getParentChildren(db, guardianPhone);
    return c.json({ children });
  });

  app.post('/devices', async (c) => {
    const guardianPhone = c.get('guardianPhone');
    const body = await c.req
      .json<{ fcmToken?: string; deviceModel?: string }>()
      .catch((): { fcmToken?: string; deviceModel?: string } => ({}));
    const token = String(body.fcmToken || '').trim();
    if (!token || token.length > 512) {
      return c.json({ error: 'رمز الإشعارات (FCM Token) غير صالح' }, 400);
    }

    const db = getDb(c.env);
    const nowIso = new Date().toISOString();
    await db.execute({
      sql: `INSERT INTO parent_devices (id, guardian_phone, fcm_token, device_model, last_seen_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(fcm_token) DO UPDATE SET
              guardian_phone = excluded.guardian_phone,
              device_model = excluded.device_model,
              last_seen_at = excluded.last_seen_at`,
      args: [
        crypto.randomUUID(),
        guardianPhone,
        token,
        body.deviceModel?.trim() || null,
        nowIso,
        nowIso,
      ],
    });

    return c.json({ registered: true });
  });

  return app;
}
