import {
  boolean,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { groups } from './groups.schema';
import { users } from './identity.schema';
import { students } from './profiles.schema';

export const whatsappSettings = pgTable('whatsapp_settings', {
  id: varchar('id', { length: 32 }).primaryKey().default('default'),
  provider: varchar('provider', { length: 24 }).notNull().default('MANUAL_WEB'),
  enabled: boolean('enabled').notNull().default(false),
  isPaused: boolean('is_paused').notNull().default(false),
  pauseReason: text('pause_reason'),
  connectedPhone: varchar('connected_phone', { length: 32 }),
  connectedFirstAt: timestamp('connected_first_at', { withTimezone: true }),
  warmupEnabled: boolean('warmup_enabled').notNull().default(true),
  dailyLimit: integer('daily_limit').notNull().default(120),
  hourlyLimit: integer('hourly_limit').notNull().default(20),
  minDelaySec: integer('min_delay_sec').notNull().default(15),
  maxDelaySec: integer('max_delay_sec').notNull().default(40),
  batchSize: integer('batch_size').notNull().default(15),
  batchCooldownMinSec: integer('batch_cooldown_min_sec').notNull().default(300),
  batchCooldownMaxSec: integer('batch_cooldown_max_sec').notNull().default(600),
  allowedStartHour: integer('allowed_start_hour').notNull().default(9),
  allowedEndHour: integer('allowed_end_hour').notNull().default(22),
  timezone: varchar('timezone', { length: 64 }).notNull().default('Africa/Cairo'),
  typingSimulationEnabled: boolean('typing_simulation_enabled').notNull().default(true),
  categoryCooldownMinutes: integer('category_cooldown_minutes').notNull().default(360),
  overdueCooldownHours: integer('overdue_cooldown_hours').notNull().default(24),
  recipientPhonePreference: varchar('recipient_phone_preference', { length: 16 })
    .notNull()
    .default('guardian'),
  autoNotifyAbsence: boolean('auto_notify_absence').notNull().default(false),
  autoNotifyAttendance: boolean('auto_notify_attendance').notNull().default(false),
  autoNotifyPayment: boolean('auto_notify_payment').notNull().default(false),
  autoNotifyScheduleChange: boolean('auto_notify_schedule_change').notNull().default(false),
  autoOverdueEnabled: boolean('auto_overdue_enabled').notNull().default(false),
  autoOverdueTime: varchar('auto_overdue_time', { length: 8 }).notNull().default('18:00'),
  allowOperatorOverride: boolean('allow_operator_override').notNull().default(true),
  retentionDays: integer('retention_days').notNull().default(90),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
});

export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    externalEventKey: varchar('external_event_key', { length: 180 }),
    studentId: uuid('student_id').references(() => students.id, { onDelete: 'set null' }),
    groupId: uuid('group_id').references(() => groups.id, { onDelete: 'set null' }),
    recipientPhone: varchar('recipient_phone', { length: 24 }).notNull(),
    recipientName: varchar('recipient_name', { length: 160 }),
    category: varchar('category', { length: 32 }).notNull().default('GENERAL'),
    priority: smallint('priority').notNull().default(10),
    body: text('body').notNull(),
    bodyHash: varchar('body_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('QUEUED'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    providerMessageId: varchar('provider_message_id', { length: 180 }),
    lastError: text('last_error'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_wa_messages_external_event_key').on(t.externalEventKey),
    index('idx_wa_messages_queue_poll').on(t.status, t.nextAttemptAt, t.priority, t.createdAt),
    index('idx_wa_messages_recipient_cat').on(t.recipientPhone, t.category, t.createdAt),
    index('idx_wa_messages_sent_at').on(t.sentAt),
    index('idx_wa_messages_student').on(t.studentId),
  ],
);

export const whatsappContactsCache = pgTable('whatsapp_contacts_cache', {
  phone: varchar('phone', { length: 24 }).primaryKey(),
  existsOnWhatsapp: boolean('exists_on_whatsapp').notNull(),
  jid: varchar('jid', { length: 64 }),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const whatsappOptOuts = pgTable(
  'whatsapp_opt_outs',
  {
    phone: varchar('phone', { length: 24 }).primaryKey(),
    studentId: uuid('student_id').references(() => students.id, { onDelete: 'set null' }),
    reason: varchar('reason', { length: 255 }).notNull().default('MANUAL_ADMIN'),
    sourceMessage: text('source_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_wa_opt_outs_student').on(t.studentId)],
);
