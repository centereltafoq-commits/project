import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { DrizzleDatabase } from '../../../database/database.module';
import {
  financialPolicies,
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  payments,
  systemSettings,
  TeacherSettlementPolicy,
} from '../../../database/schemas';
import { parseMoney, roundMoney } from '../utils/money.util';
import {
  calculateCumulativeTeacherShare,
  resolveEffectiveCenterShare,
} from './payment-staff-allocation.util';

export interface StudentRecordShareInput {
  studentId: string;
  groupId: string;
  yearMonth: string;
  totalDue: number;
  totalPaid: number;
}

export interface StudentRecordShareFields {
  teacherAmount: number | null;
  centerAmount: number | null;
  shareSource: 'ACTUAL' | 'EXPECTED' | 'PER_SESSION';
  sessionRate: number | null;
  isPerSessionSplit: boolean;
}

export function computeStudentRecordShare(params: {
  totalDue: number;
  totalPaid: number;
  policy: TeacherSettlementPolicy;
  allocation?: {
    paidGross: number;
    recordedTeacherAmount: number;
    hasRecordedTeacherShare: boolean;
    hasPerSessionAlloc: boolean;
    maxSessionRate: number | null;
  };
}): StudentRecordShareFields {
  const { totalDue, totalPaid, policy, allocation } = params;
  const isPerSession =
    Boolean(allocation?.hasPerSessionAlloc) ||
    policy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION;

  if (isPerSession) {
    return {
      teacherAmount: null,
      centerAmount: null,
      shareSource: 'PER_SESSION',
      sessionRate: roundMoney(allocation?.maxSessionRate ?? policy.teacherShare),
      isPerSessionSplit: true,
    };
  }

  if (totalPaid > 0.009) {
    const teacherAmount =
      allocation && allocation.hasRecordedTeacherShare && allocation.paidGross > 0.009
        ? roundMoney(Math.max(0, Math.min(totalPaid, allocation.recordedTeacherAmount)))
        : calculateCumulativeTeacherShare(totalPaid, policy);
    const centerAmount = roundMoney(Math.max(0, totalPaid - teacherAmount));
    return {
      teacherAmount,
      centerAmount,
      shareSource: 'ACTUAL',
      sessionRate: null,
      isPerSessionSplit: false,
    };
  }

  if (totalDue <= 0.009) {
    return {
      teacherAmount: 0,
      centerAmount: 0,
      shareSource: 'EXPECTED',
      sessionRate: null,
      isPerSessionSplit: false,
    };
  }

  const expectedTeacher = calculateCumulativeTeacherShare(totalDue, policy);
  const expectedCenter = roundMoney(Math.max(0, totalDue - expectedTeacher));
  return {
    teacherAmount: expectedTeacher,
    centerAmount: expectedCenter,
    shareSource: 'EXPECTED',
    sessionRate: null,
    isPerSessionSplit: false,
  };
}

/**
 * Attaches batched teacher/center share fields to paginated student monthly rows
 * using zero N+1 queries (4 indexed batch queries max for the current page).
 */
export async function attachStudentRecordShares<T extends StudentRecordShareInput>(
  db: DrizzleDatabase,
  rows: T[],
): Promise<Array<T & StudentRecordShareFields>> {
  if (rows.length === 0) return [];

  const studentIds = Array.from(new Set(rows.map((r) => r.studentId)));
  const groupIds = Array.from(new Set(rows.map((r) => r.groupId)));
  const yearMonths = Array.from(new Set(rows.map((r) => r.yearMonth)));

  const [policyRows, monthPricingRows, allocAggRows, settingsRows] = await Promise.all([
    db
      .select({
        groupId: groups.id,
        monthlyPrice: groups.monthlyPrice,
        revenueSplitMethod: financialPolicies.revenueSplitMethod,
        teacherSharePerStudent: financialPolicies.teacherSharePerStudent,
        centerSharePerStudent: financialPolicies.centerSharePerStudent,
        teacherPercentage: financialPolicies.teacherPercentage,
      })
      .from(groups)
      .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
      .where(inArray(groups.id, groupIds)),
    db
      .select({
        groupId: groupMonthlyPricings.groupId,
        yearMonth: groupMonthlyPricings.yearMonth,
        monthlyPrice: groupMonthlyPricings.monthlyPrice,
        revenueSplitMethod: groupMonthlyPricings.revenueSplitMethod,
        teacherSharePerStudent: groupMonthlyPricings.teacherSharePerStudent,
        centerSharePerStudent: groupMonthlyPricings.centerSharePerStudent,
        teacherPercentage: groupMonthlyPricings.teacherPercentage,
      })
      .from(groupMonthlyPricings)
      .where(
        and(
          inArray(groupMonthlyPricings.groupId, groupIds),
          inArray(groupMonthlyPricings.yearMonth, yearMonths),
        ),
      ),
    db
      .select({
        studentId: payments.studentId,
        groupId: paymentAllocations.groupId,
        yearMonth: paymentAllocations.yearMonth,
        paidGross: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
        recordedTeacherAmount: sql<string>`COALESCE(SUM(${paymentAllocations.teacherAmount}), 0)`,
        recordedCount: sql<number>`COUNT(*) FILTER (WHERE ${paymentAllocations.teacherAmount} IS NOT NULL)::int`,
        perSessionCount: sql<number>`COUNT(*) FILTER (WHERE ${paymentAllocations.teacherAmount} IS NULL AND ${paymentAllocations.sessionRate} IS NOT NULL)::int`,
        maxSessionRate: sql<string | null>`MAX(${paymentAllocations.sessionRate})`,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(
        and(
          inArray(payments.studentId, studentIds),
          inArray(paymentAllocations.groupId, groupIds),
          inArray(paymentAllocations.yearMonth, yearMonths),
        ),
      )
      .groupBy(
        payments.studentId,
        paymentAllocations.groupId,
        paymentAllocations.yearMonth,
      ),
    db
      .select({ priority: systemSettings.partialPaymentSplitPriority })
      .from(systemSettings)
      .where(eq(systemSettings.id, 'default'))
      .limit(1),
  ]);

  const priority =
    settingsRows[0]?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST;
  const policyByGroup = new Map(policyRows.map((p) => [p.groupId, p]));
  const monthPricingByKey = new Map(
    monthPricingRows.map((p) => [`${p.groupId}:${p.yearMonth}`, p]),
  );
  const allocByKey = new Map(
    allocAggRows.map((a) => [
      `${a.studentId}:${a.groupId}:${a.yearMonth}`,
      {
        paidGross: parseMoney(a.paidGross),
        recordedTeacherAmount: parseMoney(a.recordedTeacherAmount),
        hasRecordedTeacherShare: Number(a.recordedCount ?? 0) > 0,
        hasPerSessionAlloc: Number(a.perSessionCount ?? 0) > 0,
        maxSessionRate: a.maxSessionRate !== null ? parseMoney(a.maxSessionRate) : null,
      },
    ]),
  );

  return rows.map((row) => {
    const basePol = policyByGroup.get(row.groupId);
    const monthPol = monthPricingByKey.get(`${row.groupId}:${row.yearMonth}`);
    const monthlyPrice = parseMoney(monthPol?.monthlyPrice ?? basePol?.monthlyPrice);
    const teacherShare = parseMoney(
      monthPol?.teacherSharePerStudent ?? basePol?.teacherSharePerStudent,
    );
    const rawCenterShare = parseMoney(
      monthPol?.centerSharePerStudent ?? basePol?.centerSharePerStudent,
    );
    const policy: TeacherSettlementPolicy = {
      revenueSplitMethod:
        monthPol?.revenueSplitMethod ??
        basePol?.revenueSplitMethod ??
        GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherShare,
      centerShare: resolveEffectiveCenterShare(rawCenterShare, teacherShare, monthlyPrice),
      teacherPercentage: parseMoney(
        monthPol?.teacherPercentage ?? basePol?.teacherPercentage,
      ),
      partialPaymentSplitPriority: priority,
    };

    const alloc = allocByKey.get(`${row.studentId}:${row.groupId}:${row.yearMonth}`);
    const shareFields = computeStudentRecordShare({
      totalDue: row.totalDue,
      totalPaid: row.totalPaid,
      policy,
      allocation: alloc,
    });

    return {
      ...row,
      ...shareFields,
    };
  });
}
