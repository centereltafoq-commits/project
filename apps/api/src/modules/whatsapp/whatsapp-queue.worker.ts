import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { getAccountingDate } from '../finance/utils/money.util';
import { BaileysWorkerHostService } from './providers/baileys-worker-host.service';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappSettingsService } from './whatsapp-settings.service';

@Injectable()
export class WhatsappQueueWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsappQueueWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunningCycle = false;
  private isDestroyed = false;
  private sentInCurrentBatch = 0;
  private lastOverdueRunDate: string | null = null;
  private lastPurgeDate: string | null = null;

  constructor(
    private readonly settingsService: WhatsappSettingsService,
    private readonly messagesRepo: WhatsappMessagesRepository,
    private readonly antiBanService: WhatsappAntiBanService,
    private readonly queueService: WhatsappQueueService,
    private readonly baileysHost: BaileysWorkerHostService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  onModuleInit(): void {
    void this.messagesRepo
      .recoverStuckProcessingMessages(5)
      .then((count) => {
        if (count > 0) {
          this.logger.log(`Recovered ${count} stuck WhatsApp processing messages.`);
        }
      })
      .catch(() => undefined);

    this.scheduleNext(4_000);
  }

  onModuleDestroy(): void {
    this.isDestroyed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.isDestroyed) return;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runCycle();
    }, Math.max(250, delayMs));
  }

  /**
   * Wakes up the worker promptly after a new message is enqueued or settings are activated
   * so admins do not wait for the full idle poll interval.
   */
  triggerImmediateCycle(): void {
    if (this.isDestroyed || this.isRunningCycle) return;
    this.scheduleNext(300);
  }

  async runCycle(): Promise<number> {
    if (this.isRunningCycle || this.isDestroyed) return 10_000;
    this.isRunningCycle = true;
    let nextDelayMs = 10_000;

    try {
      const settings = await this.settingsService.getSettings();
      const now = new Date();

      await this.maybeRunScheduledMaintenance(settings, now);

      if (!settings.enabled || settings.isPaused || settings.provider !== 'BAILEYS') {
        nextDelayMs = 15_000;
        return nextDelayMs;
      }

      const runtime = this.baileysHost.getRuntimeSnapshot();
      if (runtime.state !== 'CONNECTED') {
        nextDelayMs = 15_000;
        return nextDelayMs;
      }

      const windowCheck = this.antiBanService.isWithinAllowedWindow(settings, now);
      let claimed: Awaited<ReturnType<WhatsappMessagesRepository['claimNextReadyMessage']>> = null;

      if (!windowCheck.allowed) {
        // Admin TEST messages are allowed outside quiet hours so QR setup can be verified anytime.
        claimed = await this.messagesRepo.claimNextReadyMessage(now, { onlyCategory: 'TEST' });
        if (!claimed) {
          nextDelayMs = 60_000;
          return nextDelayMs;
        }
      } else {
        const limits = this.antiBanService.computeEffectiveLimits(settings, now);
        const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
        const [sentToday, sentThisHour] = await Promise.all([
          this.messagesRepo.countSentSince(dayStart),
          this.messagesRepo.countSentSince(hourAgo),
        ]);

        if (sentToday >= limits.effectiveDailyLimit || sentThisHour >= limits.effectiveHourlyLimit) {
          claimed = await this.messagesRepo.claimNextReadyMessage(now, { onlyCategory: 'TEST' });
          if (!claimed) {
            nextDelayMs = 60_000;
            return nextDelayMs;
          }
        } else {
          claimed = await this.messagesRepo.claimNextReadyMessage(now);
        }
      }

      if (!claimed) {
        this.sentInCurrentBatch = 0;
        nextDelayMs = 8_000;
        return nextDelayMs;
      }

      // 1. Re-check Opt-Out right before sending
      if (await this.messagesRepo.isOptedOut(claimed.recipientPhone)) {
        await this.messagesRepo.markSkipped(
          claimed.id,
          'SKIPPED_OPT_OUT',
          'الرقم أوقف استقبال رسائل واتساب',
        );
        nextDelayMs = 1_500;
        return nextDelayMs;
      }

      // 2. Validate WhatsApp number existence (cached 30 days)
      let cached = await this.messagesRepo.getCachedContact(claimed.recipientPhone, now);
      if (!cached) {
        const check = await this.baileysHost.checkNumber(claimed.recipientPhone);
        if (check.isRiskError) {
          await this.triggerCircuitBreaker(
            claimed.id,
            check.error || 'خطأ أمني أثناء فحص الرقم على واتساب',
          );
          nextDelayMs = 60_000;
          return nextDelayMs;
        }
        if (!check.error) {
          await this.messagesRepo.upsertContactCache(
            claimed.recipientPhone,
            check.exists,
            check.jid ?? null,
            30,
          );
          cached = {
            phone: claimed.recipientPhone,
            existsOnWhatsapp: check.exists,
            jid: check.jid ?? null,
            checkedAt: now,
            expiresAt: now,
          };
        }
      }

      if (cached && !cached.existsOnWhatsapp) {
        await this.messagesRepo.markSkipped(
          claimed.id,
          'SKIPPED_INVALID_PHONE',
          'الرقم غير مسجل على واتساب',
        );
        nextDelayMs = 2_000;
        return nextDelayMs;
      }

      // 3. Human-like typing presence simulation
      if (settings.typingSimulationEnabled) {
        const typingMs = this.antiBanService.computeTypingDurationMs(claimed.body);
        await this.baileysHost.sendPresence(claimed.recipientPhone, 'composing', cached?.jid);
        await this.sleep(typingMs);
        await this.baileysHost.sendPresence(claimed.recipientPhone, 'paused', cached?.jid);
      }

      // 4. Send message
      const sendRes = await this.baileysHost.sendText(
        claimed.recipientPhone,
        claimed.body,
        cached?.jid,
      );

      if (sendRes.success) {
        await this.messagesRepo.markSent(claimed.id, sendRes.messageId);
        await this.settingsService.resetConsecutiveFailures();
        this.sentInCurrentBatch += 1;

        const delayInfo = this.antiBanService.computeNextDelayMs(
          settings,
          this.sentInCurrentBatch,
        );
        if (delayInfo.triggeredBatchCooldown) {
          this.logger.log(
            `Batch cooldown triggered after ${this.sentInCurrentBatch} messages (${Math.round(delayInfo.delayMs / 1000)}s).`,
          );
        }
        nextDelayMs = delayInfo.delayMs;
        return nextDelayMs;
      }

      if (sendRes.isRiskError) {
        await this.triggerCircuitBreaker(
          claimed.id,
          sendRes.error || 'رصد خطر أو حد معدل من واتساب — تم إيقاف الإرسال تلقائياً',
        );
        nextDelayMs = 60_000;
        return nextDelayMs;
      }

      const nextAttempts = claimed.attempts + 1;
      const backoffMs = this.antiBanService.computeRetryBackoffMs(nextAttempts);
      await this.messagesRepo.markAttemptFailed(
        claimed.id,
        nextAttempts,
        claimed.maxAttempts,
        sendRes.error || 'فشل إرسال الرسالة',
        backoffMs,
      );

      const consecutive = await this.settingsService.incrementConsecutiveFailures();
      if (consecutive >= 3) {
        await this.settingsService.setPaused(
          true,
          'تكرر فشل إرسال 3 رسائل متتالية — تم إيقاف الطابور مؤقتاً للمراجعة وحماية الرقم',
        );
        await this.auditLogsService.record({
          action: 'WHATSAPP_CIRCUIT_BREAKER_TRIPPED',
          entityType: 'WHATSAPP_SETTINGS',
          entityId: 'default',
          afterData: { consecutiveFailures: consecutive, lastError: sendRes.error ?? null },
        });
      }

      nextDelayMs = 20_000;
      return nextDelayMs;
    } catch (err: any) {
      this.logger.warn(`WhatsApp worker cycle error: ${err?.message ?? err}`);
      nextDelayMs = 20_000;
      return nextDelayMs;
    } finally {
      this.isRunningCycle = false;
      this.scheduleNext(nextDelayMs);
    }
  }

  private async triggerCircuitBreaker(messageId: string, reason: string): Promise<void> {
    await this.messagesRepo.requeueForLater(
      messageId,
      new Date(Date.now() + 5 * 60 * 1000),
      reason,
    );
    await this.settingsService.setPaused(true, reason);
    await this.auditLogsService.record({
      action: 'WHATSAPP_CIRCUIT_BREAKER_TRIPPED',
      entityType: 'WHATSAPP_SETTINGS',
      entityId: 'default',
      afterData: { reason },
    });
  }

  private async maybeRunScheduledMaintenance(
    settings: Awaited<ReturnType<WhatsappSettingsService['getSettings']>>,
    now: Date,
  ): Promise<void> {
    const local = this.antiBanService.getLocalHourMinute(now, settings.timezone);
    const todayKey = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;

    if (this.lastPurgeDate !== todayKey) {
      this.lastPurgeDate = todayKey;
      await this.messagesRepo.purgeOldMessages(settings.retentionDays).catch(() => undefined);
    }

    if (
      settings.enabled &&
      !settings.isPaused &&
      settings.provider === 'BAILEYS' &&
      settings.autoOverdueEnabled &&
      this.lastOverdueRunDate !== todayKey
    ) {
      const [schedH, schedM] = (settings.autoOverdueTime || '18:00').split(':').map(Number);
      if (
        Number.isFinite(schedH) &&
        Number.isFinite(schedM) &&
        (local.hour > schedH || (local.hour === schedH && local.minute >= schedM))
      ) {
        this.lastOverdueRunDate = todayKey;
        const currentYm = getAccountingDate(now).slice(0, 7);
        await this.queueService
          .enqueueOverdueReminders({ yearMonth: currentYm })
          .catch((err) =>
            this.logger.warn(`Scheduled overdue WhatsApp reminders skipped: ${err?.message}`),
          );
      }
    }
  }

  protected async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}
