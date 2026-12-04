import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  ActivateGroupMonthDto,
  BulkActivateGroupsMonthDto,
  DeactivateGroupMonthDto,
  StopStudentMonthsDto,
} from './dto/month-billings.dto';
import { MonthlySettlementService } from './monthly-settlement.service';
import {
  MonthBillingsRepository,
  NewStudentMonthBillingRow,
} from './repositories/month-billings.repository';
import { parseMoney, roundMoney, toMoneyString } from './utils/money.util';

@Injectable()
export class MonthBillingsService {
  constructor(
    private readonly repo: MonthBillingsRepository,
    private readonly monthlySettlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async activateGroupMonth(
    groupId: string,
    dto: ActivateGroupMonthDto,
    actor: AuthenticatedUser,
  ) {
    await this.monthlySettlementService.assertMonthOpen(dto.yearMonth);

    const group = await this.repo.findGroup(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const activeEnrollments = await this.repo.findActiveEnrollmentsForGroup(
      groupId,
      dto.studentIds,
    );
    if (activeEnrollments.length === 0) {
      throw new BadRequestException('لا يوجد طلاب نشطون في هذه المجموعة لتفعيل الشهر لهم');
    }

    const existingBillings = await this.repo.findExistingBillings(groupId, dto.yearMonth);
    const existingStudentSet = new Set(existingBillings.map((b) => b.studentId));

    const toInsert: NewStudentMonthBillingRow[] = [];
    let naturallyBilledCount = 0;
    let skippedExistingCount = 0;

    for (const enr of activeEnrollments) {
      if (existingStudentSet.has(enr.studentId)) {
        skippedExistingCount += 1;
        continue;
      }

      const startYm = enr.startDate.slice(0, 7);
      const endYm = enr.endDate ? enr.endDate.slice(0, 7) : null;
      const isAlreadyInWindow = startYm <= dto.yearMonth && (!endYm || endYm >= dto.yearMonth);

      if (isAlreadyInWindow) {
        naturallyBilledCount += 1;
        continue;
      }

      const monthlyFee = this.resolveEffectiveMonthlyFee(enr);

      if (monthlyFee <= 0) {
        skippedExistingCount += 1;
        continue;
      }

      toInsert.push({
        studentId: enr.studentId,
        groupId,
        yearMonth: dto.yearMonth,
        amount: toMoneyString(monthlyFee),
        notes: dto.notes?.trim() || null,
        createdByUserId: actor.id,
      });
    }

    const inserted = await this.repo.insertBillings(toInsert);

    // Always recalculate the target month so student dues, teacher dues, and center shares stay 100% synced
    await this.monthlySettlementService.recalculateMonth(dto.yearMonth);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_ACTIVATE_GROUP_MONTH',
      entityType: 'group',
      entityId: groupId,
      afterData: {
        groupName: group.name,
        yearMonth: dto.yearMonth,
        activatedCount: inserted.length,
        naturallyBilledCount,
        skippedExistingCount,
      },
    });

    return {
      groupId,
      groupName: group.name,
      yearMonth: dto.yearMonth,
      activatedCount: inserted.length,
      naturallyBilledCount,
      skippedExistingCount,
      totalActiveCount: activeEnrollments.length,
    };
  }

  async deactivateGroupMonth(
    groupId: string,
    dto: DeactivateGroupMonthDto,
    actor: AuthenticatedUser,
  ) {
    await this.monthlySettlementService.assertMonthOpen(dto.yearMonth);

    const existing = await this.repo.findExistingBillings(groupId, dto.yearMonth, dto.studentId);
    if (existing.length === 0) {
      throw new NotFoundException('لا توجد مستحقات شهر مفعّلة يدوياً لإلغائها');
    }

    const paidMap = await this.repo.findPaidByStudentInGroupMonth(groupId, dto.yearMonth);
    const removableStudentIds: string[] = [];
    let skippedPaidCount = 0;

    for (const row of existing) {
      const paid = paidMap.get(row.studentId) ?? 0;
      if (paid > 0) {
        skippedPaidCount += 1;
      } else {
        removableStudentIds.push(row.studentId);
      }
    }

    if (removableStudentIds.length === 0) {
      throw new BadRequestException(
        'لا يمكن إلغاء تفعيل هذا الشهر لأنه تم سداد مبالغ عليه بالفعل',
      );
    }

    const removedCount = await this.repo.deleteBillings(
      groupId,
      dto.yearMonth,
      removableStudentIds,
    );

    await this.monthlySettlementService.recalculateMonth(dto.yearMonth);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_DEACTIVATE_GROUP_MONTH',
      entityType: 'group',
      entityId: groupId,
      afterData: {
        yearMonth: dto.yearMonth,
        studentId: dto.studentId ?? null,
        removedCount,
        skippedPaidCount,
      },
    });

    return {
      groupId,
      yearMonth: dto.yearMonth,
      removedCount,
      skippedPaidCount,
    };
  }

  async stopStudentMonths(
    groupId: string,
    dto: StopStudentMonthsDto,
    actor: AuthenticatedUser,
  ) {
    const group = await this.repo.findGroup(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const uniqueMonths = Array.from(new Set(dto.yearMonths)).sort();
    for (const ym of uniqueMonths) {
      await this.monthlySettlementService.assertMonthOpen(ym);
      const paidMap = await this.repo.findPaidByStudentInGroupMonth(groupId, ym);
      const paid = paidMap.get(dto.studentId) ?? 0;
      if (paid > 0) {
        throw new BadRequestException(
          `لا يمكن إيقاف شهر (${ym}) لهذا الطالب لأنه تم سداد مبلغ (${paid} ج.م) فيه بالفعل`,
        );
      }
    }

    const rows: NewStudentMonthBillingRow[] = uniqueMonths.map((ym) => ({
      studentId: dto.studentId,
      groupId,
      yearMonth: ym,
      amount: '0.00',
      notes: dto.notes?.trim() || 'إيقاف / إعفاء شهر محدد',
      createdByUserId: actor.id,
    }));

    await this.repo.upsertStoppedMonths(rows);

    for (const ym of uniqueMonths) {
      await this.monthlySettlementService.recalculateMonth(ym);
    }

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_STOP_STUDENT_MONTHS',
      entityType: 'group',
      entityId: groupId,
      afterData: {
        groupName: group.name,
        studentId: dto.studentId,
        stoppedMonths: uniqueMonths,
        notes: dto.notes?.trim() || undefined,
      },
    });

    return {
      groupId,
      studentId: dto.studentId,
      stoppedMonths: uniqueMonths,
    };
  }

  async bulkActivateGroupsMonth(
    dto: BulkActivateGroupsMonthDto,
    actor: AuthenticatedUser,
  ) {
    await this.monthlySettlementService.assertMonthOpen(dto.yearMonth);

    const targetGroupIds =
      dto.applyToAllActiveGroups || !dto.groupIds || dto.groupIds.length === 0
        ? undefined
        : dto.groupIds;

    if (!dto.applyToAllActiveGroups && (!dto.groupIds || dto.groupIds.length === 0)) {
      throw new BadRequestException('يرجى تحديد مجموعة واحدة على الأقل أو اختيار كل المجموعات النشطة');
    }

    const activeGroups = await this.repo.findActiveGroups(targetGroupIds);
    if (activeGroups.length === 0) {
      throw new NotFoundException('لا توجد مجموعات نشطة مطابقة للاختيار');
    }

    const resolvedGroupIds = activeGroups.map((g) => g.id);
    const [activeEnrollments, existingBillings] = await Promise.all([
      this.repo.findActiveEnrollmentsForGroups(resolvedGroupIds),
      this.repo.findExistingBillingsForGroups(resolvedGroupIds, dto.yearMonth),
    ]);

    const existingKeys = new Set(
      existingBillings.map((b) => `${b.studentId}:${b.groupId}`),
    );

    const toInsert: NewStudentMonthBillingRow[] = [];
    let naturallyBilledCount = 0;
    let skippedExistingCount = 0;

    for (const enr of activeEnrollments) {
      const key = `${enr.studentId}:${enr.groupId}`;
      if (existingKeys.has(key)) {
        skippedExistingCount += 1;
        continue;
      }

      const startYm = enr.startDate.slice(0, 7);
      const endYm = enr.endDate ? enr.endDate.slice(0, 7) : null;
      const isAlreadyInWindow = startYm <= dto.yearMonth && (!endYm || endYm >= dto.yearMonth);

      if (isAlreadyInWindow) {
        naturallyBilledCount += 1;
        continue;
      }

      const monthlyFee = this.resolveEffectiveMonthlyFee(enr);

      if (monthlyFee <= 0) {
        skippedExistingCount += 1;
        continue;
      }

      toInsert.push({
        studentId: enr.studentId,
        groupId: enr.groupId,
        yearMonth: dto.yearMonth,
        amount: toMoneyString(monthlyFee),
        notes: dto.notes?.trim() || null,
        createdByUserId: actor.id,
      });
    }

    const inserted = await this.repo.insertBillings(toInsert);
    await this.monthlySettlementService.recalculateMonth(dto.yearMonth);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_BULK_ACTIVATE_GROUPS_MONTH',
      entityType: 'monthly_settlement',
      entityId: dto.yearMonth,
      afterData: {
        yearMonth: dto.yearMonth,
        applyToAllActiveGroups: Boolean(dto.applyToAllActiveGroups),
        groupsProcessedCount: activeGroups.length,
        activatedStudentsCount: inserted.length,
        naturallyBilledCount,
        skippedExistingCount,
      },
    });

    return {
      yearMonth: dto.yearMonth,
      groupsProcessedCount: activeGroups.length,
      activatedStudentsCount: inserted.length,
      naturallyBilledCount,
      skippedExistingCount,
    };
  }

  /** Resolves live group pricing first, falling back to stored enrollment terms. */
  private resolveEffectiveMonthlyFee(enr: {
    agreedMonthlyPrice: string;
    agreedSessionsCount: number;
    agreedSessionPrice: string;
    groupMonthlyPrice?: string | null;
    groupMonthlySessionsCount?: number | null;
    groupCalculatedSessionPrice?: string | null;
  }): number {
    const liveGroupPrice = parseMoney(enr.groupMonthlyPrice);
    if (liveGroupPrice > 0) return liveGroupPrice;

    const agreedPrice = parseMoney(enr.agreedMonthlyPrice);
    if (agreedPrice > 0) return agreedPrice;

    const sessionsCount = Number(enr.groupMonthlySessionsCount || enr.agreedSessionsCount || 0);
    const liveSessPrice = parseMoney(enr.groupCalculatedSessionPrice);
    const unitPrice = liveSessPrice > 0 ? liveSessPrice : parseMoney(enr.agreedSessionPrice);
    return roundMoney(sessionsCount * unitPrice);
  }
}
