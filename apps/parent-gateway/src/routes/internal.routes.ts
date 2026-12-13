import { Hono } from 'hono';
import type { Client } from '@libsql/client';
import type { GatewayEnv } from '../types/env.types';
import { requireCenterApiKey } from '../middlewares/auth.middleware';
import { createRateLimiter } from '../middlewares/rate-limit.middleware';
import {
  listDeliveryReport,
  sendParentMessages,
  type SendParentMessageInput,
} from '../services/messages.service';
import {
  getCenterConfigMap,
  getRetentionDays,
  purgeExpiredData,
  upsertCenterConfig,
} from '../services/purge.service';
import {
  upsertStudentSnapshots,
  type SyncStudentSnapshotInput,
} from '../services/students.service';

export function createInternalRoutes(getDb: (env: GatewayEnv) => Client) {
  const app = new Hono<{ Bindings: GatewayEnv }>();

  app.use('*', createRateLimiter({ windowMs: 60_000, maxRequests: 120, keyPrefix: 'internal-api' }));
  app.use('*', requireCenterApiKey);

  app.get('/health', async (c) => {
    const db = getDb(c.env);
    const [config, statsRes] = await Promise.all([
      getCenterConfigMap(db),
      db.execute(`SELECT
        (SELECT COUNT(*) FROM parent_students) AS students_count,
        (SELECT COUNT(*) FROM messages WHERE expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) AS active_messages_count,
        (SELECT COUNT(*) FROM parent_devices) AS devices_count`),
    ]);
    const retentionDays = await getRetentionDays(
      db,
      Number(c.env.DEFAULT_RETENTION_DAYS || 30),
    );
    const stats = statsRes.rows[0];
    return c.json({
      ok: true,
      centerName: config.center_name || '',
      retentionDays,
      studentsCount: Number(stats?.students_count ?? 0),
      activeMessagesCount: Number(stats?.active_messages_count ?? 0),
      devicesCount: Number(stats?.devices_count ?? 0),
      fcmConfigured: Boolean(
        c.env.FCM_PROJECT_ID && c.env.FCM_CLIENT_EMAIL && c.env.FCM_PRIVATE_KEY,
      ),
    });
  });

  app.post('/config', async (c) => {
    const body = await c.req
      .json<{ centerName?: string; retentionDays?: number }>()
      .catch((): { centerName?: string; retentionDays?: number } => ({}));
    const entries: Array<{ key: string; value: string }> = [];

    if (typeof body.centerName === 'string' && body.centerName.trim()) {
      entries.push({ key: 'center_name', value: body.centerName.trim().slice(0, 200) });
    }
    if (body.retentionDays !== undefined) {
      const days = Math.trunc(Number(body.retentionDays));
      if (!Number.isFinite(days) || days < 7 || days > 365) {
        return c.json({ error: 'مدة الاحتفاظ بالرسائل يجب أن تكون بين 7 و 365 يوماً' }, 400);
      }
      entries.push({ key: 'retention_days', value: String(days) });
    }

    const db = getDb(c.env);
    await upsertCenterConfig(db, entries);
    const config = await getCenterConfigMap(db);
    return c.json({ ok: true, config });
  });

  app.post('/sync-students', async (c) => {
    const body = await c.req
      .json<{ students?: SyncStudentSnapshotInput[] }>()
      .catch(() => ({ students: [] }));
    const list = Array.isArray(body.students) ? body.students : [];
    if (list.length > 2000) {
      return c.json({ error: 'الحد الأقصى 2000 طالب في الدفعة الواحدة' }, 400);
    }
    const db = getDb(c.env);
    const result = await upsertStudentSnapshots(db, list);
    return c.json({ ok: true, ...result });
  });

  app.post('/messages', async (c) => {
    const body = await c.req
      .json<{ messages?: SendParentMessageInput[] }>()
      .catch(() => ({ messages: [] }));
    const list = Array.isArray(body.messages) ? body.messages : [];
    if (list.length === 0) {
      return c.json({ error: 'لا توجد رسائل للإرسال' }, 400);
    }
    if (list.length > 1000) {
      return c.json({ error: 'الحد الأقصى 1000 رسالة في الدفعة الواحدة' }, 400);
    }
    const db = getDb(c.env);
    const result = await sendParentMessages(db, c.env, list);
    return c.json({ ok: true, ...result });
  });

  app.get('/messages', async (c) => {
    const db = getDb(c.env);
    const statusParam = (c.req.query('status') || 'ALL').toUpperCase();
    const status =
      statusParam === 'READ' || statusParam === 'UNREAD' || statusParam === 'DELIVERED'
        ? statusParam
        : 'ALL';

    const result = await listDeliveryReport(db, {
      search: c.req.query('search') || undefined,
      status,
      channel: c.req.query('channel') || 'ALL',
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 25),
    });

    return c.json(result);
  });

  app.post('/purge', async (c) => {
    const db = getDb(c.env);
    const result = await purgeExpiredData(db);
    return c.json({ ok: true, ...result });
  });

  return app;
}
