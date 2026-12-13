import type { Client } from '@libsql/client';
import type { GatewayEnv } from '../types/env.types';

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToDer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseAccessToken(env: GatewayEnv): Promise<string | null> {
  if (!env.FCM_PROJECT_ID || !env.FCM_CLIENT_EMAIL || !env.FCM_PRIVATE_KEY) {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 60) {
    return cachedAccessToken.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: env.FCM_CLIENT_EMAIL,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(env.FCM_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claim}`),
  );
  const assertion = `${header}.${claim}.${base64UrlEncode(new Uint8Array(sig))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) return null;
  const json = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;

  cachedAccessToken = {
    token: json.access_token,
    expiresAt: now + (json.expires_in ?? 3500),
  };
  return cachedAccessToken.token;
}

export interface PushBatchItem {
  guardianPhone: string;
  title: string;
  body: string;
  channel: string;
  messageId: string;
}

export async function sendPushBatch(
  db: Client,
  env: GatewayEnv,
  items: PushBatchItem[],
): Promise<{ sentCount: number }> {
  if (
    items.length === 0 ||
    !env.FCM_PROJECT_ID ||
    !env.FCM_CLIENT_EMAIL ||
    !env.FCM_PRIVATE_KEY
  ) {
    return { sentCount: 0 };
  }

  const uniquePhones = Array.from(new Set(items.map((i) => i.guardianPhone)));
  const tokensByPhone = new Map<string, string[]>();

  // Batch fetch FCM tokens (chunks of 200 phones per query to stay well under SQLite variable cap)
  for (let i = 0; i < uniquePhones.length; i += 200) {
    const chunk = uniquePhones.slice(i, i + 200);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db.execute({
      sql: `SELECT guardian_phone, fcm_token FROM parent_devices WHERE guardian_phone IN (${placeholders})`,
      args: chunk,
    });
    for (const row of res.rows) {
      const phone = String(row.guardian_phone || '');
      const tok = String(row.fcm_token || '');
      if (!phone || !tok) continue;
      const list = tokensByPhone.get(phone) ?? [];
      list.push(tok);
      tokensByPhone.set(phone, list);
    }
  }

  if (tokensByPhone.size === 0) return { sentCount: 0 };

  const accessToken = await getFirebaseAccessToken(env);
  if (!accessToken) return { sentCount: 0 };

  const deliveredMessageIds = new Set<string>();
  const staleTokens = new Set<string>();
  let sentCount = 0;

  // Build flat push tasks and execute with bounded concurrency (10 parallel HTTP requests)
  const tasks: Array<{ item: PushBatchItem; fcmToken: string }> = [];
  for (const item of items) {
    const tokens = tokensByPhone.get(item.guardianPhone);
    if (!tokens) continue;
    for (const fcmToken of tokens) {
      tasks.push({ item, fcmToken });
    }
  }

  const CONCURRENCY = 10;
  for (let i = 0; i < tasks.length; i += CONCURRENCY) {
    const slice = tasks.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      slice.map(async ({ item, fcmToken }) => {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: fcmToken,
                notification: { title: item.title, body: item.body.slice(0, 180) },
                data: { channel: item.channel, messageId: item.messageId },
                android: {
                  priority: 'high',
                  notification: { sound: 'default', channel_id: 'center_alerts' },
                },
              },
            }),
          },
        );
        if (res.ok) {
          sentCount += 1;
          deliveredMessageIds.add(item.messageId);
        } else if (res.status === 404 || res.status === 400) {
          staleTokens.add(fcmToken);
        }
      }),
    );
  }

  // Single batched DB write for delivered_at + stale device cleanup
  const writeOps: Array<{ sql: string; args: string[] }> = [];
  const nowIso = new Date().toISOString();
  for (const msgId of deliveredMessageIds) {
    writeOps.push({
      sql: `UPDATE messages SET delivered_at = COALESCE(delivered_at, ?) WHERE id = ?`,
      args: [nowIso, msgId],
    });
  }
  for (const badToken of staleTokens) {
    writeOps.push({
      sql: `DELETE FROM parent_devices WHERE fcm_token = ?`,
      args: [badToken],
    });
  }
  for (let i = 0; i < writeOps.length; i += 100) {
    await db.batch(writeOps.slice(i, i + 100), 'write');
  }

  return { sentCount };
}

export async function sendPushToGuardian(params: {
  db: Client;
  env: GatewayEnv;
  guardianPhone: string;
  title: string;
  body: string;
  channel: string;
  messageId: string;
}): Promise<{ sentCount: number }> {
  return sendPushBatch(params.db, params.env, [
    {
      guardianPhone: params.guardianPhone,
      title: params.title,
      body: params.body,
      channel: params.channel,
      messageId: params.messageId,
    },
  ]);
}
