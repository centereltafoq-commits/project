import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  whatsappContactsCache,
  whatsappMessages,
  whatsappOptOuts,
} from '../../database/schemas';
import { normalizePagination } from '../../common/utils/pagination.util';
import { WhatsappMessagesQueryDto } from './dto/whatsapp-automation.dto';
import { WhatsappMessageCategory, WhatsappMessageStatus } from './whatsapp.types';

export type WhatsappMessageRow = typeof whatsappMessages.$inferSelect;
export type WhatsappOptOutRow = typeof whatsappOptOuts.$inferSelect;

@Injectable()
export class WhatsappMessagesRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async insertQueuedMessage(values: typeof whatsappMessages.$inferInsert): Promise<{
    row: WhatsappMessageRow | null;
    duplicate: boolean;
  }> {
    if (values.externalEventKey) {
      const [inserted] = await this.db
        .insert(whatsappMessages)
        .values(values)
        .onConflictDoNothing({ target: whatsappMessages.externalEventKey })
        .returning();
      return { row: inserted ?? null, duplicate: !inserted };
    }

    const [inserted] = await this.db.insert(whatsappMessages).values(values).returning();
    return { row: inserted ?? null, duplicate: false };
  }

  async findLastSentInCategory(
    phone: string,
    category: WhatsappMessageCategory,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ sentAt: whatsappMessages.sentAt, createdAt: whatsappMessages.createdAt })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.recipientPhone, phone),
          eq(whatsappMessages.category, category),
          inArray(whatsappMessages.status, ['QUEUED', 'PROCESSING', 'SENT']),
        ),
      )
      .orderBy(desc(whatsappMessages.createdAt))
      .limit(1);
    return row ? (row.sentAt ?? row.createdAt) : null;
  }

  async countRecentIdenticalBody(bodyHash: string, since: Date): Promise<number> {
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.bodyHash, bodyHash),
          gte(whatsappMessages.createdAt, since),
          inArray(whatsappMessages.status, ['QUEUED', 'PROCESSING', 'SENT']),
        ),
      );
    return Number(total);
  }

  async countSentSince(since: Date): Promise<number> {
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(whatsappMessages)
      .where(
        and(eq(whatsappMessages.status, 'SENT'), gte(whatsappMessages.sentAt, since)),
      );
    return Number(total);
  }

  async countQueued(): Promise<number> {
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(whatsappMessages)
      .where(eq(whatsappMessages.status, 'QUEUED'));
    return Number(total);
  }

  async getStatusCountsToday(dayStart: Date): Promise<Record<string, number>> {
    const rows = await this.db
      .select({
        status: whatsappMessages.status,
        total: count(),
      })
      .from(whatsappMessages)
      .where(gte(whatsappMessages.createdAt, dayStart))
      .groupBy(whatsappMessages.status);

    const map: Record<string, number> = {};
    for (const r of rows) {
      map[r.status] = Number(r.total);
    }
    return map;
  }

  /**
   * Atomically claims the next highest-priority ready message using FOR UPDATE SKIP LOCKED
   * so concurrent ticks or restarts never double-send the same row.
   */
  async claimNextReadyMessage(
    now: Date,
    options?: { onlyCategory?: WhatsappMessageCategory },
  ): Promise<WhatsappMessageRow | null> {
    const categoryCondition = options?.onlyCategory
      ? sql`AND category = ${options.onlyCategory}`
      : sql``;

    const res = await this.db.execute<Record<string, unknown>>(sql`
      UPDATE whatsapp_messages
      SET status = 'PROCESSING',
          updated_at = NOW()
      WHERE id = (
        SELECT id
        FROM whatsapp_messages
        WHERE status = 'QUEUED'
          AND next_attempt_at <= ${now.toISOString()}::timestamptz
          ${categoryCondition}
        ORDER BY priority ASC, next_attempt_at ASC, created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *
    `);

    const row = res.rows[0];
    if (!row) return null;

    return {
      id: String(row.id),
      externalEventKey: row.external_event_key ? String(row.external_event_key) : null,
      studentId: row.student_id ? String(row.student_id) : null,
      groupId: row.group_id ? String(row.group_id) : null,
      recipientPhone: String(row.recipient_phone),
      recipientName: row.recipient_name ? String(row.recipient_name) : null,
      category: String(row.category),
      priority: Number(row.priority),
      body: String(row.body),
      bodyHash: String(row.body_hash),
      status: String(row.status),
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      nextAttemptAt: new Date(String(row.next_attempt_at)),
      sentAt: row.sent_at ? new Date(String(row.sent_at)) : null,
      providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: new Date(String(row.created_at)),
      updatedAt: new Date(String(row.updated_at)),
    };
  }

  async recoverStuckProcessingMessages(olderThanMinutes = 5): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
    const updated = await this.db
      .update(whatsappMessages)
      .set({
        status: 'QUEUED',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(whatsappMessages.status, 'PROCESSING'),
          lt(whatsappMessages.updatedAt, cutoff),
        ),
      )
      .returning({ id: whatsappMessages.id });
    return updated.length;
  }

  async markSent(id: string, providerMessageId?: string | null): Promise<void> {
    const now = new Date();
    await this.db
      .update(whatsappMessages)
      .set({
        status: 'SENT',
        sentAt: now,
        providerMessageId: providerMessageId ?? null,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(whatsappMessages.id, id));
  }

  async markSkipped(
    id: string,
    status: Extract<
      WhatsappMessageStatus,
      'SKIPPED_OPT_OUT' | 'SKIPPED_INVALID_PHONE' | 'SKIPPED_DUPLICATE'
    >,
    reason: string,
  ): Promise<void> {
    await this.db
      .update(whatsappMessages)
      .set({
        status,
        lastError: reason,
        updatedAt: new Date(),
      })
      .where(eq(whatsappMessages.id, id));
  }

  async requeueForLater(id: string, nextAttemptAt: Date, reason?: string): Promise<void> {
    await this.db
      .update(whatsappMessages)
      .set({
        status: 'QUEUED',
        nextAttemptAt,
        lastError: reason ?? null,
        updatedAt: new Date(),
      })
      .where(eq(whatsappMessages.id, id));
  }

  async markAttemptFailed(
    id: string,
    attempts: number,
    maxAttempts: number,
    error: string,
    backoffMs: number,
  ): Promise<'QUEUED' | 'FAILED'> {
    const exhausted = attempts >= maxAttempts;
    const nextStatus: 'QUEUED' | 'FAILED' = exhausted ? 'FAILED' : 'QUEUED';
    await this.db
      .update(whatsappMessages)
      .set({
        status: nextStatus,
        attempts,
        lastError: error.slice(0, 500),
        nextAttemptAt: exhausted ? new Date() : new Date(Date.now() + backoffMs),
        updatedAt: new Date(),
      })
      .where(eq(whatsappMessages.id, id));
    return nextStatus;
  }

  async retryMessage(id: string): Promise<WhatsappMessageRow | null> {
    const [updated] = await this.db
      .update(whatsappMessages)
      .set({
        status: 'QUEUED',
        attempts: 0,
        nextAttemptAt: new Date(),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(whatsappMessages.id, id),
          inArray(whatsappMessages.status, ['FAILED', 'CANCELLED']),
        ),
      )
      .returning();
    return updated ?? null;
  }

  async cancelMessage(id: string): Promise<WhatsappMessageRow | null> {
    const [updated] = await this.db
      .update(whatsappMessages)
      .set({
        status: 'CANCELLED',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(whatsappMessages.id, id),
          inArray(whatsappMessages.status, ['QUEUED']),
        ),
      )
      .returning();
    return updated ?? null;
  }

  async findPaginated(query: WhatsappMessagesQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.status) conditions.push(eq(whatsappMessages.status, query.status));
    if (query.category) conditions.push(eq(whatsappMessages.category, query.category));
    if (query.studentId) conditions.push(eq(whatsappMessages.studentId, query.studentId));
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(whatsappMessages.recipientPhone, pattern),
          ilike(whatsappMessages.recipientName, pattern),
          ilike(whatsappMessages.body, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(whatsappMessages)
        .where(whereClause)
        .orderBy(desc(whatsappMessages.createdAt))
        .limit(limit)
        .offset(offset),
      this.db.select({ total: count() }).from(whatsappMessages).where(whereClause),
    ]);

    return { rows, total: Number(total), page, limit };
  }

  async purgeOldMessages(retentionDays: number): Promise<number> {
    const cutoff = new Date(Date.now() - Math.max(7, retentionDays) * 24 * 60 * 60 * 1000);
    const deleted = await this.db
      .delete(whatsappMessages)
      .where(
        and(
          lt(whatsappMessages.createdAt, cutoff),
          inArray(whatsappMessages.status, [
            'SENT',
            'FAILED',
            'CANCELLED',
            'SKIPPED_OPT_OUT',
            'SKIPPED_INVALID_PHONE',
            'SKIPPED_DUPLICATE',
          ]),
        ),
      )
      .returning({ id: whatsappMessages.id });
    return deleted.length;
  }

  // ---- Contacts existence cache ----

  async getCachedContact(phone: string, now: Date = new Date()) {
    const [row] = await this.db
      .select()
      .from(whatsappContactsCache)
      .where(
        and(
          eq(whatsappContactsCache.phone, phone),
          gte(whatsappContactsCache.expiresAt, now),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async upsertContactCache(
    phone: string,
    existsOnWhatsapp: boolean,
    jid: string | null,
    ttlDays = 30,
  ): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
    await this.db
      .insert(whatsappContactsCache)
      .values({ phone, existsOnWhatsapp, jid, checkedAt: now, expiresAt })
      .onConflictDoUpdate({
        target: whatsappContactsCache.phone,
        set: { existsOnWhatsapp, jid, checkedAt: now, expiresAt },
      });
  }

  // ---- Opt-outs ----

  async isOptedOut(phone: string): Promise<boolean> {
    const [row] = await this.db
      .select({ phone: whatsappOptOuts.phone })
      .from(whatsappOptOuts)
      .where(eq(whatsappOptOuts.phone, phone))
      .limit(1);
    return Boolean(row);
  }

  async listOptOuts(): Promise<WhatsappOptOutRow[]> {
    return this.db
      .select()
      .from(whatsappOptOuts)
      .orderBy(desc(whatsappOptOuts.createdAt));
  }

  async upsertOptOut(input: {
    phone: string;
    studentId?: string | null;
    reason: string;
    sourceMessage?: string | null;
  }): Promise<WhatsappOptOutRow> {
    const [row] = await this.db
      .insert(whatsappOptOuts)
      .values({
        phone: input.phone,
        studentId: input.studentId ?? null,
        reason: input.reason.slice(0, 255),
        sourceMessage: input.sourceMessage?.slice(0, 500) ?? null,
      })
      .onConflictDoUpdate({
        target: whatsappOptOuts.phone,
        set: {
          reason: input.reason.slice(0, 255),
          sourceMessage: input.sourceMessage?.slice(0, 500) ?? null,
          createdAt: new Date(),
        },
      })
      .returning();
    return row!;
  }

  async removeOptOut(phone: string): Promise<boolean> {
    const deleted = await this.db
      .delete(whatsappOptOuts)
      .where(eq(whatsappOptOuts.phone, phone))
      .returning({ phone: whatsappOptOuts.phone });
    return deleted.length > 0;
  }
}
