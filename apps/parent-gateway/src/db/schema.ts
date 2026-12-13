import type { Client } from '@libsql/client';

export const GATEWAY_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS center_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS parent_students (
    id TEXT PRIMARY KEY,
    center_student_id TEXT NOT NULL UNIQUE,
    guardian_phone TEXT NOT NULL,
    student_name TEXT NOT NULL,
    student_code TEXT NOT NULL,
    grade_level TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    month_year TEXT NOT NULL DEFAULT '',
    month_present_count INTEGER NOT NULL DEFAULT 0,
    month_absent_count INTEGER NOT NULL DEFAULT 0,
    month_total_sessions INTEGER NOT NULL DEFAULT 0,
    month_remaining_balance REAL NOT NULL DEFAULT 0,
    groups_summary_json TEXT NOT NULL DEFAULT '[]',
    months_json TEXT NOT NULL DEFAULT '[]',
    synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_parent_students_phone ON parent_students (guardian_phone)`,
  `CREATE TABLE IF NOT EXISTS parent_devices (
    id TEXT PRIMARY KEY,
    guardian_phone TEXT NOT NULL,
    fcm_token TEXT NOT NULL UNIQUE,
    device_model TEXT,
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_parent_devices_phone ON parent_devices (guardian_phone)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    external_event_key TEXT UNIQUE,
    guardian_phone TEXT NOT NULL,
    center_student_id TEXT,
    student_name TEXT,
    channel TEXT NOT NULL,
    channel_title TEXT NOT NULL,
    category TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    delivered_at TEXT,
    read_at TEXT,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_phone_channel_created ON messages (guardian_phone, channel, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_expires_at ON messages (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at DESC)`,
];

const schemaInitializedForClient = new WeakSet<Client>();
const schemaInitializedForUrl = new Set<string>();

export async function ensureGatewaySchema(db: Client, cacheKey?: string): Promise<void> {
  if (schemaInitializedForClient.has(db)) return;
  if (cacheKey && cacheKey !== ':memory:' && schemaInitializedForUrl.has(cacheKey)) {
    schemaInitializedForClient.add(db);
    return;
  }

  // Single batched HTTP round-trip on cold start instead of 10 sequential calls
  await db.batch(
    GATEWAY_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
    'write',
  );
  try {
    await db.execute(
      `ALTER TABLE parent_students ADD COLUMN months_json TEXT NOT NULL DEFAULT '[]'`,
    );
  } catch {
    // Column already exists on upgraded databases
  }
  schemaInitializedForClient.add(db);
  if (cacheKey && cacheKey !== ':memory:') {
    schemaInitializedForUrl.add(cacheKey);
  }
}
