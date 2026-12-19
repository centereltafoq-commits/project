import { describe, expect, it } from 'vitest';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';

describe('WhatsappAntiBanService', () => {
  const service = new WhatsappAntiBanService();

  it('applies progressive warm-up ramp limits based on phone connection age', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const base = { warmupEnabled: true, dailyLimit: 120, hourlyLimit: 20 };

    // Day 2
    expect(
      service.computeEffectiveLimits(
        { ...base, connectedFirstAt: new Date('2026-12-18T12:00:00Z') },
        now,
      ),
    ).toEqual({ effectiveDailyLimit: 20, effectiveHourlyLimit: 5, warmupStageDays: 2 });

    // Day 5
    expect(
      service.computeEffectiveLimits(
        { ...base, connectedFirstAt: new Date('2026-12-15T12:00:00Z') },
        now,
      ),
    ).toEqual({ effectiveDailyLimit: 40, effectiveHourlyLimit: 10, warmupStageDays: 5 });

    // Day 10
    expect(
      service.computeEffectiveLimits(
        { ...base, connectedFirstAt: new Date('2026-12-10T12:00:00Z') },
        now,
      ),
    ).toEqual({ effectiveDailyLimit: 75, effectiveHourlyLimit: 15, warmupStageDays: 10 });

    // Day 20 -> full configured limits
    expect(
      service.computeEffectiveLimits(
        { ...base, connectedFirstAt: new Date('2026-11-30T12:00:00Z') },
        now,
      ),
    ).toEqual({ effectiveDailyLimit: 120, effectiveHourlyLimit: 20, warmupStageDays: null });

    // Warm-up disabled -> full limits immediately
    expect(
      service.computeEffectiveLimits(
        { ...base, warmupEnabled: false, connectedFirstAt: new Date('2026-12-19T11:00:00Z') },
        now,
      ),
    ).toEqual({ effectiveDailyLimit: 120, effectiveHourlyLimit: 20, warmupStageDays: null });
  });

  it('enforces quiet hours accurately in Africa/Cairo timezone', () => {
    const windowCfg = { allowedStartHour: 9, allowedEndHour: 22, timezone: 'Africa/Cairo' };

    // 2026-12-19 10:00 UTC = 12:00 Cairo (allowed)
    expect(service.isWithinAllowedWindow(windowCfg, new Date('2026-12-19T10:00:00Z')).allowed).toBe(
      true,
    );

    // 2026-12-19 21:30 UTC = 23:30 Cairo (blocked until next morning 09:00)
    const blocked = service.isWithinAllowedWindow(windowCfg, new Date('2026-12-19T21:30:00Z'));
    expect(blocked.allowed).toBe(false);
    const nextLocal = service.getLocalHourMinute(blocked.nextWindowStart, 'Africa/Cairo');
    expect(nextLocal.hour).toBe(9);
    expect(nextLocal.minute).toBe(0);
  });

  it('computes random delay and triggers batch cooldown after batchSize messages', () => {
    const cfg = {
      minDelaySec: 15,
      maxDelaySec: 40,
      batchSize: 15,
      batchCooldownMinSec: 300,
      batchCooldownMaxSec: 600,
    };

    const normal = service.computeNextDelayMs(cfg, 4, () => 0.5);
    expect(normal.triggeredBatchCooldown).toBe(false);
    expect(normal.delayMs).toBe(27500);

    const cooldown = service.computeNextDelayMs(cfg, 15, () => 0.5);
    expect(cooldown.triggeredBatchCooldown).toBe(true);
    expect(cooldown.delayMs).toBe(450000);
  });

  it('scales typing duration cleanly within realistic bounds', () => {
    expect(service.computeTypingDurationMs('مرحباً', () => 0.5)).toBe(1500);
    expect(service.computeTypingDurationMs('أ'.repeat(500), () => 0.5)).toBe(4500);
  });

  it('respects category cooldown window and retry backoff', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(service.shouldSkipForCooldown(new Date('2026-12-19T11:30:00Z'), 60, now)).toBe(true);
    expect(service.shouldSkipForCooldown(new Date('2026-12-19T10:00:00Z'), 60, now)).toBe(false);
    expect(service.computeRetryBackoffMs(1)).toBe(60000);
    expect(service.computeRetryBackoffMs(2)).toBe(180000);
    expect(service.computeRetryBackoffMs(3)).toBe(540000);
  });
});
