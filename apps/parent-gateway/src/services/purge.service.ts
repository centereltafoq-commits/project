import type { Client } from '@libsql/client';

export async function purgeExpiredData(db: Client): Promise<{
  deletedMessagesCount: number;
  deletedDevicesCount: number;
}> {
  const nowIso = new Date().toISOString();
  const staleDeviceCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const msgRes = await db.execute({
    sql: `DELETE FROM messages WHERE expires_at <= ?`,
    args: [nowIso],
  });

  const devRes = await db.execute({
    sql: `DELETE FROM parent_devices WHERE last_seen_at <= ?`,
    args: [staleDeviceCutoff],
  });

  return {
    deletedMessagesCount: Number(msgRes.rowsAffected ?? 0),
    deletedDevicesCount: Number(devRes.rowsAffected ?? 0),
  };
}

export async function getRetentionDays(db: Client, fallback = 30): Promise<number> {
  const res = await db.execute({
    sql: `SELECT value FROM center_config WHERE key = 'retention_days' LIMIT 1`,
    args: [],
  });
  const raw = Number(res.rows[0]?.value);
  if (Number.isFinite(raw) && raw >= 7 && raw <= 365) {
    return Math.trunc(raw);
  }
  return Math.max(7, Math.min(365, Math.trunc(fallback || 30)));
}

export async function upsertCenterConfig(
  db: Client,
  entries: Array<{ key: string; value: string }>,
): Promise<void> {
  const nowIso = new Date().toISOString();
  for (const entry of entries) {
    await db.execute({
      sql: `INSERT INTO center_config (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [entry.key, entry.value, nowIso],
    });
  }
}

export async function getCenterConfigMap(db: Client): Promise<Record<string, string>> {
  const res = await db.execute(`SELECT key, value FROM center_config`);
  const map: Record<string, string> = {};
  for (const row of res.rows) {
    map[String(row.key)] = String(row.value);
  }
  return map;
}
