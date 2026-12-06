import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentMethod } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  AssistantPayoutsQueryDto,
  CreateAssistantPayoutDto,
  CreateTeacherPayoutDto,
  TeacherPayoutsQueryDto,
} from './dto/payments-payouts.dto';
import { MonthlySettlementService } from './monthly-settlement.service';
import { AssistantPayoutsRepository } from './repositories/assistant-payouts.repository';
import { TeacherPayoutsRepository } from './repositories/teacher-payouts.repository';
import { generateReferenceCode, getAccountingDate, roundMoney } from './utils/money.util';

@Injectable()
export class PayoutsService {
  constructor(
    private readonly teacherRepo: TeacherPayoutsRepository,
    private readonly assistantRepo: AssistantPayoutsRepository,
    private readonly monthlySettlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
  ) {}

  async listTeacherPayouts(query: TeacherPayoutsQueryDto) {
    const { rows, total, page, limit } = await this.teacherRepo.findPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async recordTeacherPayout(dto: CreateTeacherPayoutDto, actor: AuthenticatedUser) {
    const cleanAmount = roundMoney(dto.amount);
    if (cleanAmount <= 0) {
      throw new BadRequestException('مبلغ الصرف يجب أن يكون أكبر من صفر');
    }

    // إذا كان الشهر مفتوحاً يُعاد احتسابه، وإذا كان مغلقاً يتم تخطي إعادة الاحتساب تلقائياً مع السماح بصرف المتبقي
    await this.monthlySettlementService.recalculateMonth(dto.yearMonth);

    const referenceNumber =
      dto.referenceNumber?.trim() || generateReferenceCode('TPY', dto.yearMonth, 4);
    const payoutDate = dto.payoutDate || getAccountingDate();

    const created = await this.teacherRepo.createTx({
      referenceNumber,
      teacherId: dto.teacherId,
      groupId: dto.groupId,
      yearMonth: dto.yearMonth,
      amount: cleanAmount,
      payoutDate,
      paymentMethod: dto.paymentMethod ?? PaymentMethod.CASH,
      paidByUserId: actor.id,
      notes: dto.notes?.trim() || undefined,
    });

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_TEACHER_PAYOUT',
      entityType: 'teacher_payout',
      entityId: created.id,
      afterData: {
        referenceNumber: created.referenceNumber,
        teacherId: created.teacherId,
        teacherName: created.teacherName,
        teacherCode: created.teacherCode,
        groupId: created.groupId ?? undefined,
        groupName: created.groupName ?? undefined,
        yearMonth: created.yearMonth,
        amount: created.amount,
        paymentMethod: created.paymentMethod,
      },
    });

    await this.invalidateFinanceReadCaches();

    return {
      ...created,
      paidByName: actor.fullName,
    };
  }

  async reverseTeacherPayout(
    payoutId: string,
    reason: string | undefined,
    actor: AuthenticatedUser,
  ) {
    const reversed = await this.teacherRepo.reverseTx(payoutId, { actorId: actor.id, reason });

    await this.invalidateFinanceReadCaches();

    const cleanReason = reason?.trim() || null;

    if (reversed.originalAuditLogId) {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'AUDIT_ROLLBACK',
        entityType: 'teacher_payout',
        entityId: payoutId,
        beforeData: reversed.payout,
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          referenceNumber: reversed.payout.referenceNumber,
          teacherId: reversed.payout.teacherId,
          teacherName: reversed.payout.teacherName,
          teacherCode: reversed.payout.teacherCode,
          groupId: reversed.payout.groupId ?? undefined,
          groupName: reversed.payout.groupName ?? undefined,
        },
        metadata: {
          revertedAuditLogId: reversed.originalAuditLogId,
          revertedAction: 'FINANCE_TEACHER_PAYOUT',
          revertedActionAr: 'صرف مستحقات مدرس',
          source: 'DIRECT_TEACHER_PAYOUT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payout.yearMonth],
        },
      });
    } else {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'FINANCE_REVERSE_TEACHER_PAYOUT',
        entityType: 'teacher_payout',
        entityId: payoutId,
        beforeData: reversed.payout,
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          referenceNumber: reversed.payout.referenceNumber,
          teacherId: reversed.payout.teacherId,
          teacherName: reversed.payout.teacherName,
          teacherCode: reversed.payout.teacherCode,
          groupId: reversed.payout.groupId ?? undefined,
          groupName: reversed.payout.groupName ?? undefined,
        },
        metadata: {
          source: 'DIRECT_TEACHER_PAYOUT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payout.yearMonth],
        },
      });
    }

    return {
      reversed: true,
      payoutId: reversed.payout.id,
      referenceNumber: reversed.payout.referenceNumber,
      teacherId: reversed.payout.teacherId,
      teacherName: reversed.payout.teacherName,
      teacherCode: reversed.payout.teacherCode,
      yearMonth: reversed.payout.yearMonth,
      amount: reversed.payout.amount,
      message: `تم التراجع عن إذن صرف المدرس (${reversed.payout.referenceNumber}) بقيمة ${reversed.payout.amount} ج.م بنجاح`,
    };
  }

  async listAssistantPayouts(query: AssistantPayoutsQueryDto) {
    const { rows, total, page, limit } = await this.assistantRepo.findPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async recordAssistantPayout(dto: CreateAssistantPayoutDto, actor: AuthenticatedUser) {
    const cleanAmount = roundMoney(dto.amount);
    if (cleanAmount <= 0) {
      throw new BadRequestException('مبلغ الصرف يجب أن يكون أكبر من صفر');
    }

    // إذا كان الشهر مفتوحاً يُعاد احتسابه، وإذا كان مغلقاً يتم تخطي إعادة الاحتساب تلقائياً مع السماح بصرف المتبقي
    await this.monthlySettlementService.recalculateMonth(dto.yearMonth);

    const referenceNumber =
      dto.referenceNumber?.trim() || generateReferenceCode('APY', dto.yearMonth, 4);
    const payoutDate = dto.payoutDate || getAccountingDate();

    const created = await this.assistantRepo.createTx({
      referenceNumber,
      assistantId: dto.assistantId,
      yearMonth: dto.yearMonth,
      amount: cleanAmount,
      payoutDate,
      paymentMethod: dto.paymentMethod ?? PaymentMethod.CASH,
      paidByUserId: actor.id,
      notes: dto.notes?.trim() || undefined,
    });

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_ASSISTANT_PAYOUT',
      entityType: 'assistant_payout',
      entityId: created.id,
      afterData: {
        referenceNumber: created.referenceNumber,
        assistantId: created.assistantId,
        assistantName: created.assistantName,
        assistantCode: created.assistantCode,
        yearMonth: created.yearMonth,
        amount: created.amount,
        paymentMethod: created.paymentMethod,
      },
    });

    await this.invalidateFinanceReadCaches();

    return {
      ...created,
      paidByName: actor.fullName,
    };
  }

  async reverseAssistantPayout(
    payoutId: string,
    reason: string | undefined,
    actor: AuthenticatedUser,
  ) {
    const reversed = await this.assistantRepo.reverseTx(payoutId, { actorId: actor.id, reason });

    await this.invalidateFinanceReadCaches();

    const cleanReason = reason?.trim() || null;

    if (reversed.originalAuditLogId) {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'AUDIT_ROLLBACK',
        entityType: 'assistant_payout',
        entityId: payoutId,
        beforeData: reversed.payout,
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          referenceNumber: reversed.payout.referenceNumber,
          assistantId: reversed.payout.assistantId,
          assistantName: reversed.payout.assistantName,
          assistantCode: reversed.payout.assistantCode,
        },
        metadata: {
          revertedAuditLogId: reversed.originalAuditLogId,
          revertedAction: 'FINANCE_ASSISTANT_PAYOUT',
          revertedActionAr: 'صرف مستحقات مساعد',
          source: 'DIRECT_ASSISTANT_PAYOUT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payout.yearMonth],
        },
      });
    } else {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'FINANCE_REVERSE_ASSISTANT_PAYOUT',
        entityType: 'assistant_payout',
        entityId: payoutId,
        beforeData: reversed.payout,
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          referenceNumber: reversed.payout.referenceNumber,
          assistantId: reversed.payout.assistantId,
          assistantName: reversed.payout.assistantName,
          assistantCode: reversed.payout.assistantCode,
        },
        metadata: {
          source: 'DIRECT_ASSISTANT_PAYOUT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payout.yearMonth],
        },
      });
    }

    return {
      reversed: true,
      payoutId: reversed.payout.id,
      referenceNumber: reversed.payout.referenceNumber,
      assistantId: reversed.payout.assistantId,
      assistantName: reversed.payout.assistantName,
      assistantCode: reversed.payout.assistantCode,
      yearMonth: reversed.payout.yearMonth,
      amount: reversed.payout.amount,
      message: `تم التراجع عن إذن صرف المساعد (${reversed.payout.referenceNumber}) بقيمة ${reversed.payout.amount} ج.م بنجاح`,
    };
  }

  private async invalidateFinanceReadCaches(): Promise<void> {
    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}
  }
}
