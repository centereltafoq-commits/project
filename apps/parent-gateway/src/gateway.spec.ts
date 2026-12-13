import { createClient } from '@libsql/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from './app';
import { ensureGatewaySchema } from './db/schema';
import type { GatewayEnv } from './types/env.types';

describe('Parent Gateway (Turso SQLite + JWT + Read Receipts + Auto-TTL Purge)', () => {
  const env: GatewayEnv = {
    TURSO_DATABASE_URL: ':memory:',
    CENTER_API_KEY: 'test-center-secret-key-12345',
    JWT_SECRET: 'test-jwt-secret-key-67890',
    DEFAULT_RETENTION_DAYS: '30',
  };

  let db: ReturnType<typeof createClient>;
  let app: ReturnType<typeof createGatewayApp>;

  beforeEach(async () => {
    db = createClient({ url: ':memory:' });
    await ensureGatewaySchema(db);
    app = createGatewayApp({ dbOverride: db });
  });

  it('completes full lifecycle: sync student -> send messages -> parent login -> unread -> mark-read -> delivery report -> TTL purge', async () => {
    // 1. Center syncs center config + student snapshot
    const cfgRes = await app.request(
      '/api/internal/config',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Center-Api-Key': env.CENTER_API_KEY,
        },
        body: JSON.stringify({ centerName: 'سنتر التفوق التعليمي', retentionDays: 30 }),
      },
      env,
    );
    expect(cfgRes.status).toBe(200);

    const syncRes = await app.request(
      '/api/internal/sync-students',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Center-Api-Key': env.CENTER_API_KEY,
        },
        body: JSON.stringify({
          students: [
            {
              centerStudentId: 'stu-1',
              guardianPhone: '+20 101-234-5678',
              studentName: 'أحمد محمد',
              studentCode: 'STU-101',
              gradeLevel: 'الصف الأول الثانوي',
              monthYear: '2026-12',
              monthPresentCount: 3,
              monthAbsentCount: 1,
              monthTotalSessions: 4,
              monthRemainingBalance: 150,
              groups: [{ groupName: 'فيزياء أ', subject: 'فيزياء', teacherName: 'أ. أحمد' }],
            },
          ],
        }),
      },
      env,
    );
    expect(syncRes.status).toBe(200);
    expect(((await syncRes.json()) as any).syncedCount).toBe(1);

    // 2. Center sends absence + overdue messages (with deduplication key)
    const sendRes = await app.request(
      '/api/internal/messages',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Center-Api-Key': env.CENTER_API_KEY,
        },
        body: JSON.stringify({
          messages: [
            {
              externalEventKey: 'abs:stu-1:sess-1',
              guardianPhone: '01012345678',
              centerStudentId: 'stu-1',
              studentName: 'أحمد محمد',
              channel: 'ATTENDANCE',
              category: 'ABSENCE_ALERT',
              body: 'تغيب الطالب أحمد محمد عن حصة الفيزياء اليوم',
            },
            {
              externalEventKey: 'abs:stu-1:sess-1', // Duplicate event key must be skipped!
              guardianPhone: '01012345678',
              centerStudentId: 'stu-1',
              studentName: 'أحمد محمد',
              channel: 'ATTENDANCE',
              category: 'ABSENCE_ALERT',
              body: 'تغيب الطالب أحمد محمد عن حصة الفيزياء اليوم',
            },
            {
              externalEventKey: 'pay:stu-1:2026-12',
              guardianPhone: '01012345678',
              centerStudentId: 'stu-1',
              studentName: 'أحمد محمد',
              channel: 'FINANCE',
              category: 'PAYMENT_OVERDUE',
              body: 'يتبقى 150 ج.م عن اشتراك شهر ديسمبر',
            },
          ],
        }),
      },
      env,
    );
    expect(sendRes.status).toBe(200);
    const sendBody = (await sendRes.json()) as any;
    expect(sendBody.sentCount).toBe(2);
    expect(sendBody.duplicateSkippedCount).toBe(1);

    // 3. Parent logs in using normalized phone only
    const loginRes = await app.request(
      '/api/auth/phone-login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '01012345678' }),
      },
      env,
    );
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as any;
    expect(loginBody.token).toBeTruthy();
    expect(loginBody.centerName).toBe('سنتر التفوق التعليمي');
    expect(loginBody.children).toHaveLength(1);
    expect(loginBody.children[0].attendanceRate).toBe(75);

    const authHeaders = { Authorization: `Bearer ${loginBody.token}` };

    // 4. Parent checks channels -> 2 channels, each unreadCount = 1
    const channelsRes = await app.request('/api/parent/channels', { headers: authHeaders }, env);
    expect(channelsRes.status).toBe(200);
    const { channels } = (await channelsRes.json()) as any;
    expect(channels).toHaveLength(2);
    expect(channels.find((ch: any) => ch.channel === 'ATTENDANCE')?.unreadCount).toBe(1);

    // 5. Parent opens ATTENDANCE channel and marks it as read
    const msgsRes = await app.request(
      '/api/parent/channels/ATTENDANCE/messages',
      { headers: authHeaders },
      env,
    );
    expect(msgsRes.status).toBe(200);
    const { messages } = (await msgsRes.json()) as any;
    expect(messages).toHaveLength(1);
    expect(messages[0].deliveredAt).toBeTruthy();
    expect(messages[0].readAt).toBeNull();

    const readRes = await app.request(
      '/api/parent/messages/mark-read',
      {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'ATTENDANCE' }),
      },
      env,
    );
    expect(readRes.status).toBe(200);
    expect(((await readRes.json()) as any).updatedCount).toBe(1);

    // 6. Center checks delivery report -> 1 READ (ATTENDANCE), 1 SENT (FINANCE)
    const reportRes = await app.request(
      '/api/internal/messages',
      { headers: { 'X-Center-Api-Key': env.CENTER_API_KEY } },
      env,
    );
    expect(reportRes.status).toBe(200);
    const report = (await reportRes.json()) as any;
    expect(report.summary.readCount).toBe(1);
    expect(report.summary.sentOnlyCount).toBe(1);
    expect(report.data.find((m: any) => m.channel === 'ATTENDANCE')?.deliveryStatus).toBe('READ');

    // 7. Simulate an expired message & run auto-TTL purge
    await db.execute({
      sql: `INSERT INTO messages (id, guardian_phone, channel, channel_title, category, body, created_at, expires_at)
            VALUES ('expired-1', '01012345678', 'ADMIN', 'إدارة السنتر', 'ANNOUNCEMENT', 'رسالة قديمة', '2025-01-01T00:00:00Z', '2025-02-01T00:00:00Z')`,
      args: [],
    });

    const purgeRes = await app.request(
      '/api/internal/purge',
      { method: 'POST', headers: { 'X-Center-Api-Key': env.CENTER_API_KEY } },
      env,
    );
    expect(purgeRes.status).toBe(200);
    expect(((await purgeRes.json()) as any).deletedMessagesCount).toBe(1);

    // Active messages remain intact!
    const afterPurge = await db.execute(`SELECT COUNT(*) AS cnt FROM messages`);
    expect(Number(afterPurge.rows[0]?.cnt)).toBe(2);
  });

  it('rejects unauthorized internal calls and unregistered phone numbers', async () => {
    const badKeyRes = await app.request(
      '/api/internal/health',
      { headers: { 'X-Center-Api-Key': 'wrong-key' } },
      env,
    );
    expect(badKeyRes.status).toBe(401);

    const unknownPhoneRes = await app.request(
      '/api/auth/phone-login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '10.0.0.2',
        },
        body: JSON.stringify({ phone: '01599999999' }),
      },
      env,
    );
    expect(unknownPhoneRes.status).toBe(404);
  });

  it('enforces security headers, payload caps, JWT integrity, and login rate limiting', async () => {
    // 1. Security headers on API response
    const healthRes = await app.request(
      '/api/internal/health',
      { headers: { 'X-Center-Api-Key': env.CENTER_API_KEY } },
      env,
    );
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('cache-control')).toBe('no-store');

    // 2. Reject forged alg=none JWT
    const forgedToken = `${btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${btoa(
      JSON.stringify({ sub: '01012345678', iat: 1, exp: 9999999999 }),
    )}.fake`;
    const forgedRes = await app.request(
      '/api/parent/me',
      { headers: { Authorization: `Bearer ${forgedToken}` } },
      env,
    );
    expect(forgedRes.status).toBe(401);

    // 3. Reject oversized payload on public auth endpoint
    const hugeRes = await app.request(
      '/api/auth/phone-login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(32 * 1024),
          'CF-Connecting-IP': '10.0.0.99',
        },
        body: JSON.stringify({ phone: '01012345678' }),
      },
      env,
    );
    expect(hugeRes.status).toBe(413);

    // 4. Enforce brute-force rate limiting (6 attempts/min per IP)
    let lastStatus = 0;
    for (let i = 0; i < 7; i++) {
      const res = await app.request(
        '/api/auth/phone-login',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '10.0.0.55',
          },
          body: JSON.stringify({ phone: `0101234567${i}` }),
        },
        env,
      );
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
