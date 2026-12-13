import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { CacheService } from '../../common/cache/cache.module';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import {
  getAccountingDate,
  parseMoney,
  roundMoney,
  toMoneyString,
} from '../finance/utils/money.util';
import { UpsertGroupMonthlyPricingDto } from './dto/group-monthly-pricing.dto';
import { GroupMonthlyPricingRepository } from './group-monthly-pricing.repository';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface GroupMonthlyPricingEntryView {
  yearMonth: string;
  monthNumber: number;
  isCustom: boolean;
  isClosed: boolean;
  monthlyPrice: number;
  monthlySessionsCount: number;
  calculatedSessionPrice: number;
  revenueSplitMethod: string;
  teacherSharePerStudent: number;
  centerSharePerStudent: number;
  teacherPercentage: number;
  notes: string | null;
  updatedAt: string | null;
}

export interface GroupMonthlyPricingYearResponse {
  groupId: string;
  groupName: string;
  groupCode: string;
  year: number;
  currentYearMonth: string;
  defaultPricing: {
    monthlyPrice: number;
    monthlySessionsCount: number;
    calculatedSessionPrice: number;
    revenueSplitMethod: string;
    teacherSharePerStudent: number;
    centerSharePerStudent: number;
    teacherPercentage: number;
  };
  months: GroupMonthlyPricingEntryView[];
}

@Injectable()
export class GroupMonthlyPricingService {
  constructor(
    private readonly repo: GroupMonthlyPricingRepository,
    private readonly settlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
  ) {}

  private assertValidYearMonth(yearMonth: string): void {
    if (!YEAR_MONTH_RE.test(yearMonth)) {
      throw new BadRequestException('صيغة الشهر يجب أن تكون YYYY-MM (مثال: 2026-03)');
    }
  }

  private normalizeYear(rawYear?: number | string): number {
    const currentYear = Number(getAccountingDate().slice(0, 4));
    if (rawYear === undefined || rawYear === null || rawYear === '') {
      return currentYear;
    }
    const parsed = Number(rawYear);
    if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
      throw new BadRequestException('السنة غير صالحة (يجب أن تكون بين 2000 و 2100)');
    }
    return parsed;
  }

  async getYearSchedule(
    groupId: string,
    rawYear?: number | string,
  ): Promise<GroupMonthlyPricingYearResponse> {
    const year = this.normalizeYear(rawYear);
    const group = await this.repo.findGroupWithPolicy(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const [customRows, closedMonths] = await Promise.all([
      this.repo.findByGroupAndYear(groupId, year),
      this.repo.findClosedMonthsForYear(year),
    ]);

    const byMonth = new Map(customRows.map((r) => [r.yearMonth, r]));
    const defaultPricing = {
      monthlyPrice: parseMoney(group.monthlyPrice),
      monthlySessionsCount: group.monthlySessionsCount,
      calculatedSessionPrice: parseMoney(group.calculatedSessionPrice),
      revenueSplitMethod:
        group.revenueSplitMethod ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: parseMoney(group.teacherSharePerStudent),
      centerSharePerStudent: parseMoney(group.centerSharePerStudent),
      teacherPercentage: parseMoney(group.teacherPercentage),
    };

    const months: GroupMonthlyPricingEntryView[] = [];
    for (let m = 1; m <= 12; m++) {
      const yearMonth = `${year}-${String(m).padStart(2, '0')}`;
      const custom = byMonth.get(yearMonth);
      months.push({
        yearMonth,
        monthNumber: m,
        isCustom: Boolean(custom),
        isClosed: closedMonths.has(yearMonth),
        monthlyPrice: custom ? parseMoney(custom.monthlyPrice) : defaultPricing.monthlyPrice,
        monthlySessionsCount: custom
          ? custom.monthlySessionsCount
          : defaultPricing.monthlySessionsCount,
        calculatedSessionPrice: custom
          ? parseMoney(custom.calculatedSessionPrice)
          : defaultPricing.calculatedSessionPrice,
        revenueSplitMethod: custom
          ? custom.revenueSplitMethod
          : defaultPricing.revenueSplitMethod,
        teacherSharePerStudent: custom
          ? parseMoney(custom.teacherSharePerStudent)
          : defaultPricing.teacherSharePerStudent,
        centerSharePerStudent: custom
          ? parseMoney(custom.centerSharePerStudent)
          : defaultPricing.centerSharePerStudent,
        teacherPercentage: custom
          ? parseMoney(custom.teacherPercentage)
          : defaultPricing.teacherPercentage,
        notes: custom?.notes ?? null,
        updatedAt: custom?.updatedAt ? new Date(custom.updatedAt).toISOString() : null,
      });
    }

    return {
      groupId: group.id,
      groupName: group.name,
      groupCode: group.groupCode,
      year,
      currentYearMonth: getAccountingDate().slice(0, 7),
      defaultPricing,
      months,
    };
  }

  async upsertMonthPricing(
    groupId: string,
    yearMonth: string,
    dto: UpsertGroupMonthlyPricingDto,
    actor: AuthenticatedUser,
  ) {
    this.assertValidYearMonth(yearMonth);
    const group = await this.repo.findGroupWithPolicy(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const monthlyPrice = roundMoney(Math.max(0, Number(dto.monthlyPrice)));
    const monthlySessionsCount = Math.max(1, Math.trunc(Number(dto.monthlySessionsCount)));
    const calculatedSessionPrice = roundMoney(monthlyPrice / monthlySessionsCount);

    const method =
      dto.revenueSplitMethod ??
      (group.revenueSplitMethod as GroupRevenueSplitMethod | null) ??
      GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO;

    let teacherShare =
      dto.teacherSharePerStudent !== undefined
        ? roundMoney(Math.max(0, Number(dto.teacherSharePerStudent)))
        : parseMoney(group.teacherSharePerStudent);
    let centerShare =
      dto.centerSharePerStudent !== undefined
        ? roundMoney(Math.max(0, Number(dto.centerSharePerStudent)))
        : parseMoney(group.centerSharePerStudent);
    let teacherPercentage =
      dto.teacherPercentage !== undefined
        ? roundMoney(Math.min(100, Math.max(0, Number(dto.teacherPercentage))))
        : parseMoney(group.teacherPercentage);

    if (method === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
      teacherShare = roundMoney((monthlyPrice * teacherPercentage) / 100);
      centerShare = roundMoney(Math.max(0, monthlyPrice - teacherShare));
    } else if (method === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
      // teacherSharePerStudent holds the fixed rate per session
      centerShare = 0;
      teacherPercentage = 0;
    } else {
      // ACTUAL_ATTENDANCE_RATIO or FIXED_PER_STUDENT
      if (dto.teacherSharePerStudent !== undefined && dto.centerSharePerStudent === undefined) {
        centerShare = roundMoney(Math.max(0, monthlyPrice - teacherShare));
      } else if (
        dto.centerSharePerStudent !== undefined &&
        dto.teacherSharePerStudent === undefined
      ) {
        teacherShare = roundMoney(Math.max(0, monthlyPrice - centerShare));
      } else if (
        dto.teacherSharePerStudent === undefined &&
        dto.centerSharePerStudent === undefined &&
        roundMoney(teacherShare + centerShare) > monthlyPrice + 0.01
      ) {
        // Scale down proportionally if default group shares exceed the lower custom month price
        const baseSum = teacherShare + centerShare;
        teacherShare = baseSum > 0 ? roundMoney((monthlyPrice * teacherShare) / baseSum) : monthlyPrice;
        centerShare = roundMoney(Math.max(0, monthlyPrice - teacherShare));
      }

      if (roundMoney(teacherShare + centerShare) > monthlyPrice + 0.01) {
        throw new BadRequestException(
          `مجموع نصيب المدرس (${teacherShare}) ونصيب السنتر (${centerShare}) لا يمكن أن يتجاوز الاشتراك الشهري (${monthlyPrice})`,
        );
      }
      teacherPercentage = 0;
    }

    const saved = await this.repo.upsertInTx(groupId, yearMonth, {
      monthlyPrice: toMoneyString(monthlyPrice),
      monthlySessionsCount,
      calculatedSessionPrice: toMoneyString(calculatedSessionPrice),
      revenueSplitMethod: method,
      teacherSharePerStudent: toMoneyString(teacherShare),
      centerSharePerStudent: toMoneyString(centerShare),
      teacherPercentage: toMoneyString(teacherPercentage),
      notes: dto.notes?.trim() || null,
      updatedByUserId: actor.id,
    });

    await this.settlementService.recalculateMonth(yearMonth);
    try {
      await this.cache.invalidatePrefix('');
    } catch {}

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'UPSERT_GROUP_MONTHLY_PRICING',
      entityType: 'GROUP',
      entityId: groupId,
      afterData: {
        groupName: group.name,
        yearMonth,
        monthlyPrice,
        monthlySessionsCount,
        calculatedSessionPrice,
        revenueSplitMethod: method,
        teacherSharePerStudent: teacherShare,
        centerSharePerStudent: centerShare,
        teacherPercentage,
        notes: saved.notes,
      },
    });

    return {
      id: saved.id,
      groupId: saved.groupId,
      yearMonth: saved.yearMonth,
      monthlyPrice: parseMoney(saved.monthlyPrice),
      monthlySessionsCount: saved.monthlySessionsCount,
      calculatedSessionPrice: parseMoney(saved.calculatedSessionPrice),
      revenueSplitMethod: saved.revenueSplitMethod,
      teacherSharePerStudent: parseMoney(saved.teacherSharePerStudent),
      centerSharePerStudent: parseMoney(saved.centerSharePerStudent),
      teacherPercentage: parseMoney(saved.teacherPercentage),
      notes: saved.notes,
      updatedAt: saved.updatedAt ? new Date(saved.updatedAt).toISOString() : null,
    };
  }

  async deleteMonthPricing(
    groupId: string,
    yearMonth: string,
    actor: AuthenticatedUser,
  ) {
    this.assertValidYearMonth(yearMonth);
    const group = await this.repo.findGroupWithPolicy(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const deleted = await this.repo.deleteInTx(groupId, yearMonth);
    if (deleted) {
      await this.settlementService.recalculateMonth(yearMonth);
      try {
        await this.cache.invalidatePrefix('');
      } catch {}

      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'DELETE_GROUP_MONTHLY_PRICING',
        entityType: 'GROUP',
        entityId: groupId,
        beforeData: {
          groupName: group.name,
          yearMonth,
          monthlyPrice: parseMoney(deleted.monthlyPrice),
          monthlySessionsCount: deleted.monthlySessionsCount,
        },
      });
    }

    return {
      deleted: Boolean(deleted),
      groupId,
      yearMonth,
      message: deleted
        ? `تم إرجاع تسعير المجموعة في شهر ${yearMonth} إلى السعر الافتراضي وإعادة احتساب الشهر.`
        : 'لا يوجد تسعير مخصص لهذا الشهر.',
    };
  }
}
