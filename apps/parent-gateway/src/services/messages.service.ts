import type { Client } from '@libsql/client';
import type {
  GatewayEnv,
  ParentChannelType,
  ParentMessageCategory,
} from '../types/env.types';
import { isValidGuardianPhone, normalizeGuardianPhone } from '../utils/phone.util';
import { sendPushBatch, type PushBatchItem } from './fcm.service';
import { getRetentionDays } from './purge.service';

export interface SendParentMessageInput {
  externalEventKey?: string;
  guardianPhone: string;
  centerStudentId?: string;
  studentName?: string;
  channel: ParentChannelType;
  channelTitle?: string;
  category: ParentMessageCategory;
  body: string;
}

const ALLOWED_CHANNELS = new Set<string>(['ADMIN', 'FINANCE', 'ATTENDANCE', 'GROUP']);

const DEFAULT_CHANNEL_TITLES: Record<ParentChannelType, string> = {
  ADMIN: 'إدارة السنتر (الإشعارات العامة)',
  FINANCE: 'قسم الحسابات والاشتراكات',
  ATTENDANCE: 'متابعة الحضور والغياب',
  GROUP: 'إعلانات المجموعات والمدرسين',
};

export async function sendParentMessages(
  db: Client,
  env: GatewayEnv,
  items: SendParentMessageInput[],
) {
  const defaultRetention = Number(env.DEFAULT_RETENTION_DAYS || 30);
  const retentionDays = await getRetentionDays(db, defaultRetention);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000).toISOString();

  let sentCount = 0;
  let duplicateSkippedCount = 0;
  let invalidPhoneCount = 0;
  const createdIds: string[] = [];
  const prepared: Array<{
    id: string;
    externalKey: string | null;
    guardianPhone: string;
    centerStudentId: string | null;
    studentName: string | null;
    channel: ParentChannelType;
    channelTitle: string;
    category: string;
    body: string;
  }> = [];

  for (const item of items) {
    const guardianPhone = normalizeGuardianPhone(item.guardianPhone);
    if (!isValidGuardianPhone(guardianPhone)) {
      invalidPhoneCount += 1;
      continue;
    }

    const body = String(item.body || '').trim().slice(0, 2000);
    if (!body) continue;

    const safeChannel: ParentChannelType = ALLOWED_CHANNELS.has(item.channel)
      ? item.channel
      : 'ADMIN';
    const channelTitle = (
      item.channelTitle?.trim() ||
      DEFAULT_CHANNEL_TITLES[safeChannel] ||
      'إدارة السنتر'
    ).slice(0, 120);

    prepared.push({
      id: crypto.randomUUID(),
      externalKey: item.externalEventKey?.trim().slice(0, 160) || null,
      guardianPhone,
      centerStudentId: item.centerStudentId || null,
      studentName: item.studentName?.trim().slice(0, 120) || null,
      channel: safeChannel,
      channelTitle,
      category: String(item.category || 'ANNOUNCEMENT').slice(0, 40),
      body,
    });
  }

  // Atomic batched INSERT OR IGNORE (eliminates N+1 SELECT + INSERT round-trips!)
  const insertSql = `INSERT OR IGNORE INTO messages (
              id, external_event_key, guardian_phone, center_student_id, student_name,
              channel, channel_title, category, body, created_at, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

  const pushQueue: PushBatchItem[] = [];
  const BATCH_SIZE = 100;

  for (let i = 0; i < prepared.length; i += BATCH_SIZE) {
    const chunk = prepared.slice(i, i + BATCH_SIZE);
    const results = await db.batch(
      chunk.map((p) => ({
        sql: insertSql,
        args: [
          p.id,
          p.externalKey,
          p.guardianPhone,
          p.centerStudentId,
          p.studentName,
          p.channel,
          p.channelTitle,
          p.category,
          p.body,
          nowIso,
          expiresAtIso,
        ],
      })),
      'write',
    );

    results.forEach((res, idx) => {
      const entry = chunk[idx]!;
      if (Number(res.rowsAffected ?? 0) > 0) {
        sentCount += 1;
        createdIds.push(entry.id);
        pushQueue.push({
          guardianPhone: entry.guardianPhone,
          title: entry.channelTitle,
          body: entry.body,
          channel: entry.channel,
          messageId: entry.id,
        });
      } else {
        duplicateSkippedCount += 1;
      }
    });
  }

  if (pushQueue.length > 0) {
    await sendPushBatch(db, env, pushQueue);
  }

  return {
    sentCount,
    duplicateSkippedCount,
    invalidPhoneCount,
    retentionDays,
    createdIds,
  };
}

export async function listParentChannels(db: Client, guardianPhone: string) {
  const nowIso = new Date().toISOString();
  const res = await db.execute({
    sql: `SELECT id, channel, channel_title, student_name, category, body, created_at, delivered_at, read_at
          FROM messages
          WHERE guardian_phone = ? AND expires_at > ?
          ORDER BY created_at DESC
          LIMIT 400`,
    args: [guardianPhone, nowIso],
  });

  const channelMap = new Map<
    string,
    {
      channel: string;
      channelTitle: string;
      lastMessageId: string;
      lastMessageBody: string;
      lastMessageCategory: string;
      lastMessageAt: string;
      studentName: string | null;
      unreadCount: number;
      totalCount: number;
    }
  >();

  for (const row of res.rows) {
    const channel = String(row.channel);
    const isUnread = !row.read_at;
    const existing = channelMap.get(channel);
    if (!existing) {
      channelMap.set(channel, {
        channel,
        channelTitle: String(row.channel_title || DEFAULT_CHANNEL_TITLES[channel as ParentChannelType] || channel),
        lastMessageId: String(row.id),
        lastMessageBody: String(row.body),
        lastMessageCategory: String(row.category),
        lastMessageAt: String(row.created_at),
        studentName: row.student_name ? String(row.student_name) : null,
        unreadCount: isUnread ? 1 : 0,
        totalCount: 1,
      });
    } else {
      existing.totalCount += 1;
      if (isUnread) existing.unreadCount += 1;
    }
  }

  return Array.from(channelMap.values());
}

export async function listChannelMessages(
  db: Client,
  guardianPhone: string,
  channel: string,
  limit = 60,
) {
  const nowIso = new Date().toISOString();
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));

  // Mark fetched messages as delivered immediately
  await db.execute({
    sql: `UPDATE messages
          SET delivered_at = COALESCE(delivered_at, ?)
          WHERE guardian_phone = ? AND channel = ? AND expires_at > ? AND delivered_at IS NULL`,
    args: [nowIso, guardianPhone, channel, nowIso],
  });

  const res = await db.execute({
    sql: `SELECT id, channel, channel_title, center_student_id, student_name, category,
                 body, created_at, delivered_at, read_at
          FROM messages
          WHERE guardian_phone = ? AND channel = ? AND expires_at > ?
          ORDER BY created_at DESC
          LIMIT ?`,
    args: [guardianPhone, channel, nowIso, safeLimit],
  });

  return res.rows
    .map((r) => ({
      id: String(r.id),
      channel: String(r.channel),
      channelTitle: String(r.channel_title),
      centerStudentId: r.center_student_id ? String(r.center_student_id) : null,
      studentName: r.student_name ? String(r.student_name) : null,
      category: String(r.category),
      body: String(r.body),
      createdAt: String(r.created_at),
      deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
      readAt: r.read_at ? String(r.read_at) : null,
    }))
    .reverse();
}

export async function markParentMessagesRead(
  db: Client,
  guardianPhone: string,
  params: { channel?: string; messageIds?: string[] },
) {
  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  if (Array.isArray(params.messageIds) && params.messageIds.length > 0) {
    const safeIds = params.messageIds
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 64)
      .slice(0, 100);
    if (safeIds.length === 0) return { updatedCount: 0, readAt: nowIso };
    const placeholders = safeIds.map(() => '?').join(', ');
    const res = await db.execute({
      sql: `UPDATE messages
            SET read_at = COALESCE(read_at, ?),
                delivered_at = COALESCE(delivered_at, ?)
            WHERE guardian_phone = ? AND id IN (${placeholders}) AND read_at IS NULL`,
      args: [nowIso, nowIso, guardianPhone, ...safeIds],
    });
    updatedCount = Number(res.rowsAffected ?? 0);
  } else if (typeof params.channel === 'string' && params.channel.trim().length > 0) {
    const safeChannel = params.channel.trim().slice(0, 32);
    const res = await db.execute({
      sql: `UPDATE messages
            SET read_at = COALESCE(read_at, ?),
                delivered_at = COALESCE(delivered_at, ?)
            WHERE guardian_phone = ? AND channel = ? AND read_at IS NULL`,
      args: [nowIso, nowIso, guardianPhone, safeChannel],
    });
    updatedCount = Number(res.rowsAffected ?? 0);
  }

  return { updatedCount, readAt: nowIso };
}

export async function listDeliveryReport(
  db: Client,
  params: {
    search?: string;
    status?: 'ALL' | 'READ' | 'UNREAD' | 'DELIVERED';
    channel?: string;
    page?: number;
    limit?: number;
  },
) {
  const nowIso = new Date().toISOString();
  const page = Math.max(1, Math.trunc(params.page ?? 1));
  const limit = Math.max(1, Math.min(100, Math.trunc(params.limit ?? 25)));
  const offset = (page - 1) * limit;

  const whereParts: string[] = ['expires_at > ?'];
  const args: Array<string | number> = [nowIso];

  if (params.channel && params.channel !== 'ALL') {
    whereParts.push('channel = ?');
    args.push(params.channel);
  }
  if (params.status === 'READ') {
    whereParts.push('read_at IS NOT NULL');
  } else if (params.status === 'UNREAD') {
    whereParts.push('read_at IS NULL');
  } else if (params.status === 'DELIVERED') {
    whereParts.push('delivered_at IS NOT NULL AND read_at IS NULL');
  }
  if (params.search?.trim()) {
    const pattern = `%${params.search.trim()}%`;
    whereParts.push('(guardian_phone LIKE ? OR student_name LIKE ? OR body LIKE ?)');
    args.push(pattern, pattern, pattern);
  }

  const whereSql = whereParts.join(' AND ');

  const [countRes, statsRes, rowsRes] = await Promise.all([
    db.execute({
      sql: `SELECT COUNT(*) AS total FROM messages WHERE ${whereSql}`,
      args,
    }),
    db.execute({
      sql: `SELECT
              COUNT(*) AS total_active,
              SUM(CASE WHEN read_at IS NOT NULL THEN 1 ELSE 0 END) AS read_count,
              SUM(CASE WHEN delivered_at IS NOT NULL AND read_at IS NULL THEN 1 ELSE 0 END) AS delivered_only_count,
              SUM(CASE WHEN delivered_at IS NULL AND read_at IS NULL THEN 1 ELSE 0 END) AS sent_only_count
            FROM messages
            WHERE expires_at > ?`,
      args: [nowIso],
    }),
    db.execute({
      sql: `SELECT id, guardian_phone, center_student_id, student_name, channel, channel_title,
                   category, body, created_at, delivered_at, read_at, expires_at
            FROM messages
            WHERE ${whereSql}
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?`,
      args: [...args, limit, offset],
    }),
  ]);

  const total = Number(countRes.rows[0]?.total ?? 0);
  const stats = statsRes.rows[0];

  return {
    data: rowsRes.rows.map((r) => {
      const readAt = r.read_at ? String(r.read_at) : null;
      const deliveredAt = r.delivered_at ? String(r.delivered_at) : null;
      const deliveryStatus: 'READ' | 'DELIVERED' | 'SENT' = readAt
        ? 'READ'
        : deliveredAt
          ? 'DELIVERED'
          : 'SENT';
      return {
        id: String(r.id),
        guardianPhone: String(r.guardian_phone),
        centerStudentId: r.center_student_id ? String(r.center_student_id) : null,
        studentName: r.student_name ? String(r.student_name) : null,
        channel: String(r.channel),
        channelTitle: String(r.channel_title),
        category: String(r.category),
        body: String(r.body),
        createdAt: String(r.created_at),
        deliveredAt,
        readAt,
        expiresAt: String(r.expires_at),
        deliveryStatus,
      };
    }),
    summary: {
      totalActive: Number(stats?.total_active ?? 0),
      readCount: Number(stats?.read_count ?? 0),
      deliveredOnlyCount: Number(stats?.delivered_only_count ?? 0),
      sentOnlyCount: Number(stats?.sent_only_count ?? 0),
    },
    meta: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
