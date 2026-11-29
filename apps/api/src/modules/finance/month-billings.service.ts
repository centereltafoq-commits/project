import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ActivateGroupMonthDto, DeactivateGroupMonthDto } from './dto/month-billings.dto';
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

      const agreedPrice = parseMoney(enr.agreedMonthlyPrice);
      const fallbackPrice = roundMoney(
        (enr.agreedSessionsCount || 0) * parseMoney(enr.agreedSessionPrice),
      );
      const monthlyFee = agreedPrice > 0 ? agreedPrice : fallbackPrice;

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
}
