import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import { whatsappSettings } from '../../database/schemas';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { UpdateWhatsappSettingsDto } from './dto/whatsapp-automation.dto';
import {
  WhatsappPhonePreference,
  WhatsappProviderType,
  WhatsappSettingsModel,
} from './whatsapp.types';

const DEFAULT_ROW_ID = 'default';

@Injectable()
export class WhatsappSettingsService {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private normalizeRow(row: typeof whatsappSettings.$inferSelect): WhatsappSettingsModel {
    return {
      ...row,
      provider: (row.provider === 'BAILEYS' ? 'BAILEYS' : 'MANUAL_WEB') as WhatsappProviderType,
      recipientPhonePreference: (
        row.recipientPhonePreference === 'student' || row.recipientPhonePreference === 'auto'
          ? row.recipientPhonePreference
          : 'guardian'
      ) as WhatsappPhonePreference,
    };
  }

  async getSettings(): Promise<WhatsappSettingsModel> {
    const [existing] = await this.db
      .select()
      .from(whatsappSettings)
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID))
      .limit(1);

    if (existing) {
      return this.normalizeRow(existing);
    }

    const [inserted] = await this.db
      .insert(whatsappSettings)
      .values({ id: DEFAULT_ROW_ID })
      .onConflictDoNothing()
      .returning();

    if (inserted) {
      return this.normalizeRow(inserted);
    }

    const [refetched] = await this.db
      .select()
      .from(whatsappSettings)
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID))
      .limit(1);

    return this.normalizeRow(refetched!);
  }

  async updateSettings(
    dto: UpdateWhatsappSettingsDto,
    actor?: AuthenticatedUser,
  ): Promise<WhatsappSettingsModel> {
    const current = await this.getSettings();

    const nextMinDelay = dto.minDelaySec ?? current.minDelaySec;
    const nextMaxDelay = dto.maxDelaySec ?? current.maxDelaySec;
    if (nextMaxDelay < nextMinDelay) {
      throw new BadRequestException(
        'أقصى تأخير عشوائي يجب أن يكون أكبر من أو يساوي أقل تأخير عشوائي',
      );
    }

    const nextCooldownMin = dto.batchCooldownMinSec ?? current.batchCooldownMinSec;
    const nextCooldownMax = dto.batchCooldownMaxSec ?? current.batchCooldownMaxSec;
    if (nextCooldownMax < nextCooldownMin) {
      throw new BadRequestException(
        'أقصى مدة تبريد للدفعة يجب أن تكون أكبر من أو تساوي أقل مدة تبريد',
      );
    }

    const nextStartHour = dto.allowedStartHour ?? current.allowedStartHour;
    const nextEndHour = dto.allowedEndHour ?? current.allowedEndHour;
    if (nextStartHour >= nextEndHour) {
      throw new BadRequestException(
        'ساعة بداية الإرسال يجب أن تكون قبل ساعة نهاية الإرسال',
      );
    }

    const [updated] = await this.db
      .update(whatsappSettings)
      .set({
        provider: dto.provider ?? current.provider,
        enabled: dto.enabled ?? current.enabled,
        warmupEnabled: dto.warmupEnabled ?? current.warmupEnabled,
        dailyLimit: dto.dailyLimit ?? current.dailyLimit,
        hourlyLimit: dto.hourlyLimit ?? current.hourlyLimit,
        minDelaySec: nextMinDelay,
        maxDelaySec: nextMaxDelay,
        batchSize: dto.batchSize ?? current.batchSize,
        batchCooldownMinSec: nextCooldownMin,
        batchCooldownMaxSec: nextCooldownMax,
        allowedStartHour: nextStartHour,
        allowedEndHour: nextEndHour,
        timezone: dto.timezone?.trim() || current.timezone,
        typingSimulationEnabled:
          dto.typingSimulationEnabled ?? current.typingSimulationEnabled,
        categoryCooldownMinutes:
          dto.categoryCooldownMinutes ?? current.categoryCooldownMinutes,
        overdueCooldownHours: dto.overdueCooldownHours ?? current.overdueCooldownHours,
        recipientPhonePreference:
          dto.recipientPhonePreference ?? current.recipientPhonePreference,
        autoNotifyAbsence: dto.autoNotifyAbsence ?? current.autoNotifyAbsence,
        autoNotifyAttendance: dto.autoNotifyAttendance ?? current.autoNotifyAttendance,
        autoNotifyPayment: dto.autoNotifyPayment ?? current.autoNotifyPayment,
        autoNotifyScheduleChange:
          dto.autoNotifyScheduleChange ?? current.autoNotifyScheduleChange,
        autoOverdueEnabled: dto.autoOverdueEnabled ?? current.autoOverdueEnabled,
        autoOverdueTime: dto.autoOverdueTime ?? current.autoOverdueTime,
        allowOperatorOverride:
          dto.allowOperatorOverride ?? current.allowOperatorOverride,
        retentionDays: dto.retentionDays ?? current.retentionDays,
        updatedAt: new Date(),
        updatedBy: actor?.id ?? null,
      })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID))
      .returning();

    const normalized = this.normalizeRow(updated!);

    await this.auditLogsService.record({
      actorUserId: actor?.id,
      actorName: actor?.fullName,
      action: 'WHATSAPP_SETTINGS_UPDATE',
      entityType: 'WHATSAPP_SETTINGS',
      entityId: DEFAULT_ROW_ID,
      beforeData: {
        provider: current.provider,
        enabled: current.enabled,
        dailyLimit: current.dailyLimit,
        hourlyLimit: current.hourlyLimit,
        warmupEnabled: current.warmupEnabled,
        autoNotifyAbsence: current.autoNotifyAbsence,
        autoNotifyAttendance: current.autoNotifyAttendance,
        autoNotifyPayment: current.autoNotifyPayment,
        autoOverdueEnabled: current.autoOverdueEnabled,
      },
      afterData: {
        provider: normalized.provider,
        enabled: normalized.enabled,
        dailyLimit: normalized.dailyLimit,
        hourlyLimit: normalized.hourlyLimit,
        warmupEnabled: normalized.warmupEnabled,
        autoNotifyAbsence: normalized.autoNotifyAbsence,
        autoNotifyAttendance: normalized.autoNotifyAttendance,
        autoNotifyPayment: normalized.autoNotifyPayment,
        autoOverdueEnabled: normalized.autoOverdueEnabled,
      },
    });

    return normalized;
  }

  async activateBaileysProvider(actor?: AuthenticatedUser): Promise<void> {
    await this.getSettings();
    await this.db
      .update(whatsappSettings)
      .set({
        provider: 'BAILEYS',
        enabled: true,
        isPaused: false,
        pauseReason: null,
        consecutiveFailures: 0,
        updatedAt: new Date(),
        updatedBy: actor?.id ?? null,
      })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID));
  }

  async markConnectedPhone(phone: string): Promise<void> {
    const current = await this.getSettings();
    const isNewPhone = !current.connectedPhone || current.connectedPhone !== phone;
    const shouldAutoActivate = current.provider !== 'BAILEYS';
    await this.db
      .update(whatsappSettings)
      .set({
        ...(shouldAutoActivate ? { provider: 'BAILEYS', enabled: true } : {}),
        connectedPhone: phone,
        connectedFirstAt:
          current.connectedFirstAt && !isNewPhone ? current.connectedFirstAt : new Date(),
        consecutiveFailures: 0,
        updatedAt: new Date(),
      })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID));
  }

  async setPaused(isPaused: boolean, reason: string | null, actor?: AuthenticatedUser): Promise<void> {
    await this.getSettings();
    await this.db
      .update(whatsappSettings)
      .set({
        isPaused,
        pauseReason: isPaused ? reason : null,
        consecutiveFailures: isPaused ? undefined : 0,
        updatedAt: new Date(),
        updatedBy: actor?.id ?? null,
      })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID));
  }

  async incrementConsecutiveFailures(): Promise<number> {
    const current = await this.getSettings();
    const next = current.consecutiveFailures + 1;
    await this.db
      .update(whatsappSettings)
      .set({ consecutiveFailures: next, updatedAt: new Date() })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID));
    return next;
  }

  async resetConsecutiveFailures(): Promise<void> {
    await this.db
      .update(whatsappSettings)
      .set({ consecutiveFailures: 0, updatedAt: new Date() })
      .where(eq(whatsappSettings.id, DEFAULT_ROW_ID));
  }
}
