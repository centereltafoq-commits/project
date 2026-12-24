import { and, asc, eq } from 'drizzle-orm';
import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { DrizzleDatabase } from '../../database/database.module';
import {
  financialPolicies,
  groups,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  systemSettings,
  teacherDues,
  TeacherSettlementPolicy,
} from '../../database/schemas';
import {
  calculateReceiptTeacherShare,
  resolveEffectiveCenterShare,
} from '../finance/repositories/payment-staff-allocation.util';
import { parseMoney, roundMoney } from '../finance/utils/money.util';

export interface MismatchedPaymentSplitGroupPreview {
  groupId: string;
  groupCode: string;
  groupName: string;
  primaryTeacherId: string;
  monthlyPrice: number;
  revenueSplitMethod: string;
  teacherSharePerStudent: number;
  centerSharePerStudent: number;
  teacherPercentage: number;
  affectedReceiptsCount: number;
  policySummaryLabel: string;
}

export interface OpenMonthPaymentSplitsAuditResult {
  mismatchedSplitGroupsCount: number;
  mismatchedSplitReceiptsCount: number;
  affectedSplitGroups: MismatchedPaymentSplitGroupPreview[];
}

function formatPolicySummaryLabel(
  method: string,
  teacherShare: number,
  centerShare: number,
  teacherPercentage: number,
): string {
  if (method === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
    return `${teacherPercentage}% مدرس / ${roundMoney(Math.max(0, 100 - teacherPercentage))}% سنتر`;
  }
  if (method === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
    return `${teacherShare} ج.م / حصة`;
  }
  return `${teacherShare} ج.م مدرس / ${centerShare} ج.م سنتر`;
}

/**
 * Audits open-month payment allocations across all groups and detects any receipts
 * whose stored teacher/center split differs from the group's current financial policy.
 * Skips any group whose month is closed or locked.
 */
export async function auditOpenMonthPaymentSplits(
  db: DrizzleDatabase,
  yearMonth: string,
): Promise<OpenMonthPaymentSplitsAuditResult> {
  const [closedStudentGroups, lockedDueGroups, settingsRows, allocRows] = await Promise.all([
    db
      .selectDistinct({ groupId: studentMonthlyRecords.groupId })
      .from(studentMonthlyRecords)
      .where(
        and(
          eq(studentMonthlyRecords.yearMonth, yearMonth),
          eq(studentMonthlyRecords.isClosed, true),
        ),
      ),
    db
      .selectDistinct({ groupId: teacherDues.groupId })
      .from(teacherDues)
      .where(
        and(
          eq(teacherDues.yearMonth, yearMonth),
          eq(teacherDues.isLocked, true),
        ),
      ),
    db
      .select({ priority: systemSettings.partialPaymentSplitPriority })
      .from(systemSettings)
      .where(eq(systemSettings.id, 'default'))
      .limit(1),
    db
      .select({
        id: paymentAllocations.id,
        paymentId: paymentAllocations.paymentId,
        groupId: paymentAllocations.groupId,
        studentId: payments.studentId,
        reversesPaymentId: payments.reversesPaymentId,
        allocatedAmount: paymentAllocations.allocatedAmount,
        teacherAmount: paymentAllocations.teacherAmount,
        sessionRate: paymentAllocations.sessionRate,
        groupCode: groups.groupCode,
        groupName: groups.name,
        primaryTeacherId: groups.primaryTeacherId,
        monthlyPrice: groups.monthlyPrice,
        revenueSplitMethod: financialPolicies.revenueSplitMethod,
        teacherSharePerStudent: financialPolicies.teacherSharePerStudent,
        centerSharePerStudent: financialPolicies.centerSharePerStudent,
        teacherPercentage: financialPolicies.teacherPercentage,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .innerJoin(groups, eq(groups.id, paymentAllocations.groupId))
      .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
      .where(
        and(
          eq(paymentAllocations.yearMonth, yearMonth),
          eq(paymentAllocations.isClosedAdjustment, false),
        ),
      )
      .orderBy(
        asc(payments.createdAt),
        asc(paymentAllocations.createdAt),
        asc(paymentAllocations.id),
      ),
  ]);

  if (!allocRows || allocRows.length === 0) {
    return {
      mismatchedSplitGroupsCount: 0,
      mismatchedSplitReceiptsCount: 0,
      affectedSplitGroups: [],
    };
  }

  const closedGroupIds = new Set<string>([
    ...(closedStudentGroups ?? []).map((r) => r.groupId),
    ...(lockedDueGroups ?? []).map((r) => r.groupId),
  ]);

  const priority =
    settingsRows?.[0]?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST;

  const openAllocRows = allocRows.filter((row) => !closedGroupIds.has(row.groupId));
  if (openAllocRows.length === 0) {
    return {
      mismatchedSplitGroupsCount: 0,
      mismatchedSplitReceiptsCount: 0,
      affectedSplitGroups: [],
    };
  }

  const reversedOriginalIds = new Set(
    openAllocRows
      .map((row) => row.reversesPaymentId)
      .filter((id): id is string => Boolean(id)),
  );
  const originalTeacherByPaymentGroup = new Map<string, number | null>();
  for (const row of openAllocRows) {
    if (reversedOriginalIds.has(row.paymentId)) {
      originalTeacherByPaymentGroup.set(
        `${row.paymentId}:${row.groupId}`,
        row.teacherAmount !== null ? parseMoney(row.teacherAmount) : null,
      );
    }
  }

  const runningByStudentGroup = new Map<string, { teacher: number; center: number }>();
  const affectedByGroup = new Map<string, MismatchedPaymentSplitGroupPreview>();
  let totalMismatchedReceipts = 0;

  for (const row of openAllocRows) {
    if (reversedOriginalIds.has(row.paymentId)) {
      continue;
    }

    const monthlyPrice = parseMoney(row.monthlyPrice);
    const teacherShare = roundMoney(Math.max(0, parseMoney(row.teacherSharePerStudent)));
    const centerShare = resolveEffectiveCenterShare(
      parseMoney(row.centerSharePerStudent),
      teacherShare,
      monthlyPrice,
    );
    const teacherPercentage = roundMoney(Math.max(0, parseMoney(row.teacherPercentage)));
    const revenueSplitMethod =
      row.revenueSplitMethod ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO;

    const recordMismatch = () => {
      totalMismatchedReceipts += 1;
      const existing = affectedByGroup.get(row.groupId);
      if (existing) {
        existing.affectedReceiptsCount += 1;
      } else {
        affectedByGroup.set(row.groupId, {
          groupId: row.groupId,
          groupCode: row.groupCode,
          groupName: row.groupName,
          primaryTeacherId: row.primaryTeacherId,
          monthlyPrice,
          revenueSplitMethod,
          teacherSharePerStudent: teacherShare,
          centerSharePerStudent: centerShare,
          teacherPercentage,
          affectedReceiptsCount: 1,
          policySummaryLabel: formatPolicySummaryLabel(
            revenueSplitMethod,
            teacherShare,
            centerShare,
            teacherPercentage,
          ),
        });
      }
    };

    if (row.reversesPaymentId) {
      const origTeacher = originalTeacherByPaymentGroup.get(
        `${row.reversesPaymentId}:${row.groupId}`,
      );
      if (
        origTeacher !== undefined &&
        origTeacher !== null &&
        row.teacherAmount !== null &&
        Math.abs(origTeacher + parseMoney(row.teacherAmount)) > 0.009
      ) {
        recordMismatch();
      }
      continue;
    }

    const effectivePolicy: TeacherSettlementPolicy = {
      revenueSplitMethod,
      teacherShare,
      centerShare,
      teacherPercentage,
      partialPaymentSplitPriority: priority,
    };

    const amount = parseMoney(row.allocatedAmount);
    if (revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
      const recordedRate = row.sessionRate !== null ? parseMoney(row.sessionRate) : null;
      if (
        row.teacherAmount !== null ||
        recordedRate === null ||
        Math.abs(recordedRate - teacherShare) > 0.009
      ) {
        recordMismatch();
      }
      continue;
    }

    const key = `${row.studentId}:${row.groupId}`;
    const prev = runningByStudentGroup.get(key) ?? { teacher: 0, center: 0 };
    const expectedTeacher = calculateReceiptTeacherShare(amount, prev, effectivePolicy);
    const expectedCenter = roundMoney(amount - expectedTeacher);
    runningByStudentGroup.set(key, {
      teacher: roundMoney(prev.teacher + expectedTeacher),
      center: roundMoney(prev.center + expectedCenter),
    });

    const recordedTeacher =
      row.teacherAmount !== null ? parseMoney(row.teacherAmount) : null;
    if (
      recordedTeacher === null ||
      row.sessionRate !== null ||
      Math.abs(recordedTeacher - expectedTeacher) > 0.009
    ) {
      recordMismatch();
    }
  }

  const affectedSplitGroups = Array.from(affectedByGroup.values()).sort(
    (a, b) =>
      b.affectedReceiptsCount - a.affectedReceiptsCount ||
      a.groupCode.localeCompare(b.groupCode),
  );

  return {
    mismatchedSplitGroupsCount: affectedSplitGroups.length,
    mismatchedSplitReceiptsCount: totalMismatchedReceipts,
    affectedSplitGroups,
  };
}
