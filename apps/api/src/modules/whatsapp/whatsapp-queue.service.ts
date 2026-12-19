import * as crypto from 'crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  expandSpintax,
  normalizeWhatsAppPhone,
  renderWhatsAppTemplate,
} from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getAccountingDate } from '../finance/utils/money.util';
import {
  EnqueueBatchWhatsappDto,
  EnqueueOverdueWhatsappDto,
  EnqueueSingleWhatsappDto,
} from './dto/whatsapp-automation.dto';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import {
  pickRecipientPhone,
  WhatsappRecipientsRepository,
} from './whatsapp-recipients.repository';
import { WhatsappSettingsService } from './whatsapp-settings.service';
import {
  EnqueueWhatsappMessageInput,
  WHATSAPP_CATEGORY_PRIORITY,
  WhatsappMessageCategory,
} from './whatsapp.types';

export interface EnqueueResult {
  queued: boolean;
  reason?: 'INVALID_PHONE' | 'OPT_OUT' | 'DUPLICATE' | 'COOLDOWN' | 'EMPTY_BODY';
  messageId?: string;
}

export interface BatchEnqueueSummary {
  queuedCount: number;
  skippedInvalidPhone: number;
  skippedOptOut: number;
  skippedDuplicate: number;
  skippedCooldown: number;
  identicalBodyWarning: boolean;
  estimatedMinMinutes: number;
  estimatedMaxMinutes: number;
}

function hashBody(text: string): string {
  return crypto
    .createHash('sha256')
    .update(text.trim().replace(/\s+/g, ' '))
    .digest('hex');
}

@Injectable()
export class WhatsappQueueService {
  constructor(
    private readonly messagesRepo: WhatsappMessagesRepository,
    private readonly recipientsRepo: WhatsappRecipientsRepository,
    private readonly settingsService: WhatsappSettingsService,
    private readonly antiBanService: WhatsappAntiBanService,
  ) {}

  async enqueueMessage(input: EnqueueWhatsappMessageInput): Promise<EnqueueResult> {
    const phoneResult = normalizeWhatsAppPhone(input.recipientPhone);
    if (!phoneResult.valid) {
      return { queued: false, reason: 'INVALID_PHONE' };
    }

    const body = expandSpintax(input.body).trim().slice(0, 2000);
    if (body.length < 2) {
      return { queued: false, reason: 'EMPTY_BODY' };
    }

    if (await this.messagesRepo.isOptedOut(phoneResult.normalized)) {
      return { queued: false, reason: 'OPT_OUT' };
    }

    const settings = await this.settingsService.getSettings();
    if (!input.bypassCooldown && input.category !== 'TEST') {
      const cooldownMinutes =
        input.category === 'OVERDUE'
          ? settings.overdueCooldownHours * 60
          : input.category === 'PAYMENT' || input.category === 'ABSENCE'
            ? 30
            : settings.categoryCooldownMinutes;
      const lastSent = await this.messagesRepo.findLastSentInCategory(
        phoneResult.normalized,
        input.category,
      );
      if (this.antiBanService.shouldSkipForCooldown(lastSent, cooldownMinutes)) {
        return { queued: false, reason: 'COOLDOWN' };
      }
    }

    const { row, duplicate } = await this.messagesRepo.insertQueuedMessage({
      externalEventKey: input.externalEventKey ?? null,
      studentId: input.studentId ?? null,
      groupId: input.groupId ?? null,
      recipientPhone: phoneResult.normalized,
      recipientName: input.recipientName?.trim().slice(0, 160) || null,
      category: input.category,
      priority: input.priority ?? WHATSAPP_CATEGORY_PRIORITY[input.category],
      body,
      bodyHash: hashBody(body),
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      nextAttemptAt: new Date(),
      createdByUserId: input.createdByUserId ?? null,
    });

    if (duplicate || !row) {
      return { queued: false, reason: 'DUPLICATE' };
    }

    return { queued: true, messageId: row.id };
  }

  async enqueueSingle(dto: EnqueueSingleWhatsappDto, actor?: AuthenticatedUser) {
    const res = await this.enqueueMessage({
      studentId: dto.studentId ?? null,
      groupId: dto.groupId ?? null,
      recipientPhone: dto.phone,
      recipientName: dto.recipientName ?? null,
      category: dto.category ?? 'GENERAL',
      body: dto.message,
      bypassCooldown: dto.bypassCooldown ?? true,
      createdByUserId: actor?.id ?? null,
    });

    if (!res.queued) {
      const messages: Record<string, string> = {
        INVALID_PHONE: 'رقم الهاتف غير صالح للإرسال عبر واتساب',
        OPT_OUT: 'هذا الرقم موجود في قائمة إيقاف الاستلام (Opt-Out)',
        DUPLICATE: 'هذه الرسالة مسجلة بالفعل في الطابور',
        COOLDOWN: 'تم إرسال رسالة مشابهة لهذا الرقم مؤخراً',
        EMPTY_BODY: 'نص الرسالة فارغ أو قصير جداً',
      };
      throw new BadRequestException(messages[res.reason ?? ''] || 'تعذر إضافة الرسالة للطابور');
    }

    return res;
  }

  async enqueueBatch(
    dto: EnqueueBatchWhatsappDto,
    actor?: AuthenticatedUser,
  ): Promise<BatchEnqueueSummary> {
    const settings = await this.settingsService.getSettings();
    const category: WhatsappMessageCategory = dto.category ?? 'GENERAL';
    const hashCounts = new Map<string, number>();

    let queuedCount = 0;
    let skippedInvalidPhone = 0;
    let skippedOptOut = 0;
    let skippedDuplicate = 0;
    let skippedCooldown = 0;

    for (const item of dto.recipients) {
      const expandedPreview = expandSpintax(item.message).trim();
      const h = hashBody(expandedPreview);
      hashCounts.set(h, (hashCounts.get(h) ?? 0) + 1);

      const res = await this.enqueueMessage({
        studentId: item.studentId ?? null,
        groupId: dto.groupId ?? null,
        recipientPhone: item.phone,
        recipientName: item.recipientName ?? null,
        category,
        body: expandedPreview,
        createdByUserId: actor?.id ?? null,
      });

      if (res.queued) {
        queuedCount += 1;
      } else if (res.reason === 'INVALID_PHONE') {
        skippedInvalidPhone += 1;
      } else if (res.reason === 'OPT_OUT') {
        skippedOptOut += 1;
      } else if (res.reason === 'COOLDOWN') {
        skippedCooldown += 1;
      } else {
        skippedDuplicate += 1;
      }
    }

    const identicalBodyWarning =
      dto.recipients.length >= 3 && Math.max(0, ...hashCounts.values()) >= dto.recipients.length;
    const estimate = this.antiBanService.estimateBatchDurationMinutes(queuedCount, settings);

    return {
      queuedCount,
      skippedInvalidPhone,
      skippedOptOut,
      skippedDuplicate,
      skippedCooldown,
      identicalBodyWarning,
      estimatedMinMinutes: estimate.minMinutes,
      estimatedMaxMinutes: estimate.maxMinutes,
    };
  }

  async enqueueOverdueReminders(
    dto: EnqueueOverdueWhatsappDto,
    actor?: AuthenticatedUser,
  ): Promise<BatchEnqueueSummary> {
    const currentYearMonth = getAccountingDate().slice(0, 7);
    if (dto.yearMonth > currentYearMonth) {
      throw new BadRequestException(
        `لا يمكن إرسال تذكير متأخرات لشهر مستقبلي (${dto.yearMonth})`,
      );
    }

    const [settings, centerName, overdueRows] = await Promise.all([
      this.settingsService.getSettings(),
      this.recipientsRepo.getCenterName(),
      this.recipientsRepo.findOverdueRecipients({
        yearMonth: dto.yearMonth,
        groupId: dto.groupId,
        studentIds: dto.studentIds,
      }),
    ]);

    if (overdueRows.length === 0) {
      return {
        queuedCount: 0,
        skippedInvalidPhone: 0,
        skippedOptOut: 0,
        skippedDuplicate: 0,
        skippedCooldown: 0,
        identicalBodyWarning: false,
        estimatedMinMinutes: 0,
        estimatedMaxMinutes: 0,
      };
    }

    const todayIso = getAccountingDate();
    const template =
      dto.customTemplate?.trim() ||
      '{السلام عليكم|تحية طيبة} ولي أمر الطالب {اسم_الطالب}،\nنود تذكيركم بوجود مبلغ متبقٍ قدره {المتبقي} ج.م عن شهر {الشهر} في مجموعة ({المجموعة}).\nنرجو السداد في {إدارة|مقر} {اسم_السنتر}.';

    let queuedCount = 0;
    let skippedInvalidPhone = 0;
    let skippedOptOut = 0;
    let skippedDuplicate = 0;
    let skippedCooldown = 0;

    for (const row of overdueRows) {
      const targetPhone = pickRecipientPhone(row, settings.recipientPhonePreference);
      const rendered = renderWhatsAppTemplate(
        template,
        {
          studentName: row.studentName,
          studentCode: row.studentCode,
          gradeLevel: row.gradeLevel,
          groupName: row.groupName,
          centerName,
          remainingBalance: row.remainingBalance,
          yearMonth: row.yearMonth,
          date: todayIso,
        },
        { expandSpintax: true },
      );

      const res = await this.enqueueMessage({
        externalEventKey: `wa:overdue:${row.studentId}:${row.groupId}:${row.yearMonth}:${todayIso}`,
        studentId: row.studentId,
        groupId: row.groupId,
        recipientPhone: targetPhone,
        recipientName: row.studentName,
        category: 'OVERDUE',
        body: rendered,
        createdByUserId: actor?.id ?? null,
      });

      if (res.queued) queuedCount += 1;
      else if (res.reason === 'INVALID_PHONE') skippedInvalidPhone += 1;
      else if (res.reason === 'OPT_OUT') skippedOptOut += 1;
      else if (res.reason === 'COOLDOWN') skippedCooldown += 1;
      else skippedDuplicate += 1;
    }

    const estimate = this.antiBanService.estimateBatchDurationMinutes(queuedCount, settings);
    return {
      queuedCount,
      skippedInvalidPhone,
      skippedOptOut,
      skippedDuplicate,
      skippedCooldown,
      identicalBodyWarning: false,
      estimatedMinMinutes: estimate.minMinutes,
      estimatedMaxMinutes: estimate.maxMinutes,
    };
  }
}
