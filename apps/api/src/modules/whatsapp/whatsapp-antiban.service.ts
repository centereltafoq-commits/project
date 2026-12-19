import { Injectable } from '@nestjs/common';
import { WhatsappSettingsModel } from './whatsapp.types';

export interface EffectiveLimitsResult {
  effectiveDailyLimit: number;
  effectiveHourlyLimit: number;
  warmupStageDays: number | null;
}

export interface AllowedWindowResult {
  allowed: boolean;
  nextWindowStart: Date;
}

export interface NextDelayResult {
  delayMs: number;
  triggeredBatchCooldown: boolean;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

@Injectable()
export class WhatsappAntiBanService {
  /**
   * Computes daily and hourly message caps factoring in the automatic warm-up ramp
   * based on how many days the dedicated center phone has been connected.
   */
  computeEffectiveLimits(
    settings: Pick<
      WhatsappSettingsModel,
      'warmupEnabled' | 'connectedFirstAt' | 'dailyLimit' | 'hourlyLimit'
    >,
    now: Date = new Date(),
  ): EffectiveLimitsResult {
    if (!settings.warmupEnabled || !settings.connectedFirstAt) {
      return {
        effectiveDailyLimit: settings.dailyLimit,
        effectiveHourlyLimit: settings.hourlyLimit,
        warmupStageDays: settings.warmupEnabled ? 0 : null,
      };
    }

    const ageMs = Math.max(0, now.getTime() - new Date(settings.connectedFirstAt).getTime());
    const dayNumber = Math.floor(ageMs / MS_PER_DAY) + 1;

    if (dayNumber <= 3) {
      return {
        effectiveDailyLimit: Math.min(settings.dailyLimit, 20),
        effectiveHourlyLimit: Math.min(settings.hourlyLimit, 5),
        warmupStageDays: dayNumber,
      };
    }
    if (dayNumber <= 7) {
      return {
        effectiveDailyLimit: Math.min(settings.dailyLimit, 40),
        effectiveHourlyLimit: Math.min(settings.hourlyLimit, 10),
        warmupStageDays: dayNumber,
      };
    }
    if (dayNumber <= 14) {
      return {
        effectiveDailyLimit: Math.min(settings.dailyLimit, 75),
        effectiveHourlyLimit: Math.min(settings.hourlyLimit, 15),
        warmupStageDays: dayNumber,
      };
    }

    return {
      effectiveDailyLimit: settings.dailyLimit,
      effectiveHourlyLimit: settings.hourlyLimit,
      warmupStageDays: null,
    };
  }

  /**
   * Extracts hour/minute parts in the configured IANA timezone (default Africa/Cairo)
   * using built-in Intl without external timezone libraries.
   */
  getLocalHourMinute(
    date: Date,
    timeZone: string,
  ): { year: number; month: number; day: number; hour: number; minute: number } {
    let safeTz = timeZone || 'Africa/Cairo';
    let formatter: Intl.DateTimeFormat;
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      safeTz = 'Africa/Cairo';
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }

    const parts = formatter.formatToParts(date);
    const map = new Map(parts.map((p) => [p.type, p.value]));
    const rawHour = Number(map.get('hour') ?? '0');
    return {
      year: Number(map.get('year') ?? date.getUTCFullYear()),
      month: Number(map.get('month') ?? date.getUTCMonth() + 1),
      day: Number(map.get('day') ?? date.getUTCDate()),
      hour: rawHour === 24 ? 0 : rawHour,
      minute: Number(map.get('minute') ?? date.getUTCMinutes()),
    };
  }

  /**
   * Checks whether `now` is inside the center's allowed sending window (quiet-hours protection).
   */
  isWithinAllowedWindow(
    settings: Pick<
      WhatsappSettingsModel,
      'allowedStartHour' | 'allowedEndHour' | 'timezone'
    >,
    now: Date = new Date(),
  ): AllowedWindowResult {
    const startH = Math.max(0, Math.min(23, settings.allowedStartHour));
    const endH = Math.max(startH + 1, Math.min(24, settings.allowedEndHour));
    const local = this.getLocalHourMinute(now, settings.timezone);

    if (local.hour >= startH && local.hour < endH) {
      return { allowed: true, nextWindowStart: now };
    }

    // Approximate next window start accurately in milliseconds from current local offset
    const minutesNow = local.hour * 60 + local.minute;
    const startMinutes = startH * 60;
    const minutesUntilNext =
      minutesNow < startMinutes
        ? startMinutes - minutesNow
        : 24 * 60 - minutesNow + startMinutes;

    const nextWindowStart = new Date(now.getTime() + minutesUntilNext * MS_PER_MINUTE);
    nextWindowStart.setSeconds(0, 0);
    return { allowed: false, nextWindowStart };
  }

  /**
   * Computes non-uniform human-like delay between consecutive messages,
   * triggering a longer batch cool-down pause after every `batchSize` messages.
   */
  computeNextDelayMs(
    settings: Pick<
      WhatsappSettingsModel,
      | 'minDelaySec'
      | 'maxDelaySec'
      | 'batchSize'
      | 'batchCooldownMinSec'
      | 'batchCooldownMaxSec'
    >,
    sentInCurrentBatch: number,
    rng: () => number = Math.random,
  ): NextDelayResult {
    const safeMin = Math.max(5, settings.minDelaySec);
    const safeMax = Math.max(safeMin, settings.maxDelaySec);
    const safeBatchSize = Math.max(5, settings.batchSize);

    if (sentInCurrentBatch > 0 && sentInCurrentBatch % safeBatchSize === 0) {
      const coolMin = Math.max(60, settings.batchCooldownMinSec);
      const coolMax = Math.max(coolMin, settings.batchCooldownMaxSec);
      const jitter = this.sampleSkewedRandom(rng);
      return {
        delayMs: Math.round((coolMin + jitter * (coolMax - coolMin)) * 1000),
        triggeredBatchCooldown: true,
      };
    }

    const jitter = this.sampleSkewedRandom(rng);
    return {
      delayMs: Math.round((safeMin + jitter * (safeMax - safeMin)) * 1000),
      triggeredBatchCooldown: false,
    };
  }

  /**
   * Simulates realistic typing duration proportional to message length (1.5s - 4.5s).
   */
  computeTypingDurationMs(messageBody: string, rng: () => number = Math.random): number {
    const base = Math.min(4500, Math.max(1500, (messageBody?.length ?? 0) * 25));
    const jitter = Math.round((Math.max(0, Math.min(1, rng())) - 0.5) * 600);
    return Math.min(4800, Math.max(1200, base + jitter));
  }

  /**
   * Checks whether sending another message to the same recipient/category violates cooldown.
   */
  shouldSkipForCooldown(
    lastSentAt: Date | null,
    cooldownMinutes: number,
    now: Date = new Date(),
  ): boolean {
    if (!lastSentAt || cooldownMinutes <= 0) return false;
    const elapsedMs = now.getTime() - new Date(lastSentAt).getTime();
    return elapsedMs >= 0 && elapsedMs < cooldownMinutes * MS_PER_MINUTE;
  }

  /**
   * Computes exponential backoff delay for transient connection/send failures (60s -> 3m -> 9m...).
   */
  computeRetryBackoffMs(attempts: number): number {
    const exp = Math.max(0, attempts - 1);
    return Math.min(30 * MS_PER_MINUTE, 60 * 1000 * Math.pow(3, exp));
  }

  /**
   * Estimates safe sending window duration in minutes for UI feedback before enqueuing a batch.
   */
  estimateBatchDurationMinutes(
    count: number,
    settings: Pick<
      WhatsappSettingsModel,
      | 'minDelaySec'
      | 'maxDelaySec'
      | 'batchSize'
      | 'batchCooldownMinSec'
      | 'batchCooldownMaxSec'
    >,
  ): { minMinutes: number; maxMinutes: number } {
    if (count <= 0) return { minMinutes: 0, maxMinutes: 0 };
    const batches = Math.max(0, Math.floor((count - 1) / Math.max(5, settings.batchSize)));
    const minSec = (count - 1) * settings.minDelaySec + batches * settings.batchCooldownMinSec;
    const maxSec = (count - 1) * settings.maxDelaySec + batches * settings.batchCooldownMaxSec;
    return {
      minMinutes: Math.max(1, Math.ceil(minSec / 60)),
      maxMinutes: Math.max(1, Math.ceil(maxSec / 60)),
    };
  }

  private sampleSkewedRandom(rng: () => number): number {
    // Averaging two samples produces a natural bell-like human distribution rather than flat uniform noise
    const a = Math.max(0, Math.min(1, rng()));
    const b = Math.max(0, Math.min(1, rng()));
    return (a + b) / 2;
  }
}
