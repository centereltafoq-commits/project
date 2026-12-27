import { describe, expect, it, vi } from 'vitest';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';

function makeSettings(overrides: Record<string, unknown> = {}) {
  return {
    id: 'default',
    provider: 'BAILEYS',
    enabled: true,
    isPaused: false,
    pauseReason: null,
    connectedPhone: '201012345678',
    connectedFirstAt: new Date('2026-11-01T00:00:00Z'),
    warmupEnabled: false,
    dailyLimit: 120,
    hourlyLimit: 20,
    minDelaySec: 15,
    maxDelaySec: 40,
    batchSize: 15,
    batchCooldownMinSec: 300,
    batchCooldownMaxSec: 600,
    allowedStartHour: 0,
    allowedEndHour: 24,
    timezone: 'Africa/Cairo',
    typingSimulationEnabled: false,
    categoryCooldownMinutes: 360,
    overdueCooldownHours: 24,
    recipientPhonePreference: 'guardian',
    autoNotifyAbsence: true,
    autoNotifyAttendance: false,
    autoNotifyPayment: true,
    autoNotifyScheduleChange: false,
    autoOverdueEnabled: false,
    autoOverdueTime: '18:00',
    allowOperatorOverride: true,
    retentionDays: 90,
    consecutiveFailures: 0,
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('WhatsappQueueWorker', () => {
  it('sends queued message after checking opt-out and WhatsApp existence cache', async () => {
    const claimed = {
      id: 'm1',
      recipientPhone: '201099999999',
      body: 'مرحباً أحمد',
      attempts: 0,
      maxAttempts: 3,
    };
    const settingsService = {
      getSettings: vi.fn().mockResolvedValue(makeSettings()),
      resetConsecutiveFailures: vi.fn().mockResolvedValue(undefined),
      incrementConsecutiveFailures: vi.fn().mockResolvedValue(1),
      setPaused: vi.fn().mockResolvedValue(undefined),
    };
    const messagesRepo = {
      purgeOldMessages: vi.fn().mockResolvedValue(0),
      countSentSince: vi.fn().mockResolvedValue(0),
      claimNextReadyMessage: vi.fn().mockResolvedValue(claimed),
      isOptedOut: vi.fn().mockResolvedValue(false),
      getCachedContact: vi.fn().mockResolvedValue(null),
      upsertContactCache: vi.fn().mockResolvedValue(undefined),
      markSent: vi.fn().mockResolvedValue(undefined),
      markSkipped: vi.fn().mockResolvedValue(undefined),
      requeueForLater: vi.fn().mockResolvedValue(undefined),
      markAttemptFailed: vi.fn().mockResolvedValue('QUEUED'),
    };
    const baileysHost = {
      getRuntimeSnapshot: vi.fn().mockReturnValue({ state: 'CONNECTED' }),
      checkNumber: vi.fn().mockResolvedValue({ exists: true, jid: '201099999999@s.whatsapp.net' }),
      sendPresence: vi.fn().mockResolvedValue(undefined),
      sendText: vi.fn().mockResolvedValue({ success: true, messageId: 'wa-123' }),
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };

    const worker = new WhatsappQueueWorker(
      settingsService as never,
      messagesRepo as never,
      new WhatsappAntiBanService(),
      { enqueueOverdueReminders: vi.fn() } as never,
      baileysHost as never,
      audit as never,
    );

    const delay = await worker.runCycle();
    worker.onModuleDestroy();

    expect(messagesRepo.upsertContactCache).toHaveBeenCalledWith(
      '201099999999',
      true,
      '201099999999@s.whatsapp.net',
      30,
    );
    expect(baileysHost.sendText).toHaveBeenCalledWith(
      '201099999999',
      'مرحباً أحمد',
      '201099999999@s.whatsapp.net',
    );
    expect(messagesRepo.markSent).toHaveBeenCalledWith('m1', 'wa-123');
    expect(delay).toBeGreaterThanOrEqual(15_000);
    expect(delay).toBeLessThanOrEqual(40_000);
  });

  it('skips unregistered WhatsApp numbers without attempting send', async () => {
    const claimed = {
      id: 'm2',
      recipientPhone: '201088888888',
      body: 'اختبار',
      attempts: 0,
      maxAttempts: 3,
    };
    const messagesRepo = {
      purgeOldMessages: vi.fn().mockResolvedValue(0),
      countSentSince: vi.fn().mockResolvedValue(0),
      claimNextReadyMessage: vi.fn().mockResolvedValue(claimed),
      isOptedOut: vi.fn().mockResolvedValue(false),
      getCachedContact: vi.fn().mockResolvedValue({ existsOnWhatsapp: false, jid: null }),
      markSkipped: vi.fn().mockResolvedValue(undefined),
    };
    const baileysHost = {
      getRuntimeSnapshot: vi.fn().mockReturnValue({ state: 'CONNECTED' }),
      sendText: vi.fn(),
    };

    const worker = new WhatsappQueueWorker(
      { getSettings: vi.fn().mockResolvedValue(makeSettings()) } as never,
      messagesRepo as never,
      new WhatsappAntiBanService(),
      {} as never,
      baileysHost as never,
      { record: vi.fn() } as never,
    );

    await worker.runCycle();
    worker.onModuleDestroy();

    expect(baileysHost.sendText).not.toHaveBeenCalled();
    expect(messagesRepo.markSkipped).toHaveBeenCalledWith(
      'm2',
      'SKIPPED_INVALID_PHONE',
      expect.any(String),
    );
  });

  it('trips circuit breaker and requeues message on risk error (401/403/rate-overlimit)', async () => {
    const claimed = {
      id: 'm3',
      recipientPhone: '201077777777',
      body: 'اختبار',
      attempts: 0,
      maxAttempts: 3,
    };
    const settingsService = {
      getSettings: vi.fn().mockResolvedValue(makeSettings()),
      setPaused: vi.fn().mockResolvedValue(undefined),
    };
    const messagesRepo = {
      purgeOldMessages: vi.fn().mockResolvedValue(0),
      countSentSince: vi.fn().mockResolvedValue(0),
      claimNextReadyMessage: vi.fn().mockResolvedValue(claimed),
      isOptedOut: vi.fn().mockResolvedValue(false),
      getCachedContact: vi
        .fn()
        .mockResolvedValue({ existsOnWhatsapp: true, jid: '201077777777@s.whatsapp.net' }),
      requeueForLater: vi.fn().mockResolvedValue(undefined),
    };
    const baileysHost = {
      getRuntimeSnapshot: vi.fn().mockReturnValue({ state: 'CONNECTED' }),
      sendText: vi.fn().mockResolvedValue({
        success: false,
        isRiskError: true,
        error: 'rate-overlimit',
      }),
    };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };

    const worker = new WhatsappQueueWorker(
      settingsService as never,
      messagesRepo as never,
      new WhatsappAntiBanService(),
      {} as never,
      baileysHost as never,
      audit as never,
    );

    await worker.runCycle();
    worker.onModuleDestroy();

    expect(messagesRepo.requeueForLater).toHaveBeenCalledWith(
      'm3',
      expect.any(Date),
      'rate-overlimit',
    );
    expect(settingsService.setPaused).toHaveBeenCalledWith(true, 'rate-overlimit');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WHATSAPP_CIRCUIT_BREAKER_TRIPPED' }),
    );
  });

  it('sends admin TEST messages immediately even outside allowed quiet hours', async () => {
    const claimedTest = {
      id: 'm-test',
      recipientPhone: '201203084080',
      category: 'TEST',
      body: 'رسالة اختبار',
      attempts: 0,
      maxAttempts: 3,
    };
    const settingsService = {
      // Force outside allowed window regardless of current hour
      getSettings: vi.fn().mockResolvedValue(
        makeSettings({ allowedStartHour: 23, allowedEndHour: 24 }),
      ),
      resetConsecutiveFailures: vi.fn().mockResolvedValue(undefined),
    };
    const antiBan = new WhatsappAntiBanService();
    vi.spyOn(antiBan, 'isWithinAllowedWindow').mockReturnValue({
      allowed: false,
      nextWindowStart: new Date(Date.now() + 3600_000),
    });

    const messagesRepo = {
      purgeOldMessages: vi.fn().mockResolvedValue(0),
      countSentSince: vi.fn().mockResolvedValue(0),
      claimNextReadyMessage: vi.fn().mockResolvedValue(claimedTest),
      isOptedOut: vi.fn().mockResolvedValue(false),
      getCachedContact: vi
        .fn()
        .mockResolvedValue({ existsOnWhatsapp: true, jid: '201203084080@s.whatsapp.net' }),
      markSent: vi.fn().mockResolvedValue(undefined),
    };
    const baileysHost = {
      getRuntimeSnapshot: vi.fn().mockReturnValue({ state: 'CONNECTED' }),
      sendText: vi.fn().mockResolvedValue({ success: true, messageId: 'wa-test-1' }),
    };

    const worker = new WhatsappQueueWorker(
      settingsService as never,
      messagesRepo as never,
      antiBan,
      {} as never,
      baileysHost as never,
      { record: vi.fn() } as never,
    );

    await worker.runCycle();
    worker.onModuleDestroy();

    expect(messagesRepo.claimNextReadyMessage).toHaveBeenCalledWith(
      expect.any(Date),
      { onlyCategory: 'TEST' },
    );
    expect(baileysHost.sendText).toHaveBeenCalledWith(
      '201203084080',
      'رسالة اختبار',
      '201203084080@s.whatsapp.net',
    );
    expect(messagesRepo.markSent).toHaveBeenCalledWith('m-test', 'wa-test-1');
  });
});
