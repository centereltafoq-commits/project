import { ConflictException } from '@nestjs/common';
import {
  AssistantCalculationMethod,
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DrizzleDatabase } from '../../../database/database.module';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistantPayouts,
  assistants,
  financialPolicies,
  groups,
  paymentAllocations,
  payments,
  systemSettings,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
  teachers,
} from '../../../database/schemas';
import { calculateGroupRevenueSplit } from '../calculators/revenue-split.calculator';
import { parseMoney, roundMoney } from '../utils/money.util';
import { FinanceTransaction } from './finance-month-lock.util';

export interface ReversalAllocationSlice {
  groupId: string;
  allocatedAmount: string | number;
  teacherId?: string | null;
  teacherAmount?: string | number | null;
}

export interface PaymentReversalGuardParams {
  executor: DrizzleDatabase | FinanceTransaction;
  paymentId: string;
  yearMonth: string;
  allocations: ReversalAllocationSlice[];
}

/**
 * Checks whether reversing a student payment would drop any affected teacher's
 * monthly or per-group dues below what has ALREADY been paid out to that teacher
 * in the same `yearMonth`.
 *
 * Returns an Arabic explanation string if blocked, or `null` if safe to reverse.
 */
export async function checkPaymentReversalTeacherPayoutConflict(
  params: PaymentReversalGuardParams,
): Promise<string | null> {
  const { executor, paymentId, yearMonth, allocations } = params;

  if (allocations.length && allocations.every((allocation) => allocation.teacherId)) {
    return checkRecordedShareConflict(executor, yearMonth, allocations);
  }

  const affectedGroupIds = Array.from(
    new Set(
      allocations
        .filter((a) => parseMoney(a.allocatedAmount) > 0.009)
        .map((a) => a.groupId),
    ),
  );
  if (affectedGroupIds.length === 0) {
    return null;
  }

  const groupRows = await executor
    .select({
      id: groups.id,
      name: groups.name,
      primaryTeacherId: groups.primaryTeacherId,
      monthlyPrice: groups.monthlyPrice,
      teacherName: teachers.fullName,
      revenueSplitMethod: financialPolicies.revenueSplitMethod,
      teacherSharePerStudent: financialPolicies.teacherSharePerStudent,
      centerSharePerStudent: financialPolicies.centerSharePerStudent,
      teacherPercentage: financialPolicies.teacherPercentage,
    })
    .from(groups)
    .innerJoin(teachers, eq(teachers.id, groups.primaryTeacherId))
    .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
    .where(inArray(groups.id, affectedGroupIds));

  if (groupRows.length === 0) {
    return null;
  }

  const affectedTeacherIds = Array.from(
    new Set(groupRows.map((g) => g.primaryTeacherId)),
  );

  const payoutRows = await executor
    .select({
      teacherId: teacherPayouts.teacherId,
      groupId: teacherPayouts.groupId,
      amount: teacherPayouts.amount,
    })
    .from(teacherPayouts)
    .where(
      and(
        inArray(teacherPayouts.teacherId, affectedTeacherIds),
        eq(teacherPayouts.yearMonth, yearMonth),
      ),
    );

  if (payoutRows.length === 0) {
    return null;
  }

  const teacherPaidOutMap = new Map<string, number>();
  const groupPaidOutMap = new Map<string, number>();
  for (const p of payoutRows) {
    const amt = parseMoney(p.amount);
    teacherPaidOutMap.set(
      p.teacherId,
      roundMoney((teacherPaidOutMap.get(p.teacherId) ?? 0) + amt),
    );
    if (p.groupId) {
      const key = `${p.teacherId}:${p.groupId}`;
      groupPaidOutMap.set(key, roundMoney((groupPaidOutMap.get(key) ?? 0) + amt));
    }
  }

  const teachersWithPayouts = new Set(
    Array.from(teacherPaidOutMap.entries())
      .filter(([, total]) => total > 0.009)
      .map(([teacherId]) => teacherId),
  );
  if (teachersWithPayouts.size === 0) {
    return null;
  }

  const paidGroups = groupRows.filter((g) => teachersWithPayouts.has(g.primaryTeacherId));
  const paidGroupIds = paidGroups.map((g) => g.id);
  const paidTeacherIds = Array.from(teachersWithPayouts);

  const [settingsRow] = await executor
    .select({
      partialPaymentSplitPriority: systemSettings.partialPaymentSplitPriority,
    })
    .from(systemSettings)
    .limit(1);

  const priority =
    settingsRow?.partialPaymentSplitPriority ?? PartialPaymentSplitPriority.CENTER_FIRST;

  const existingDuesRows = await executor
    .select({
      teacherId: teacherDues.teacherId,
      groupId: teacherDues.groupId,
      executedSessionsCount: teacherDues.executedSessionsCount,
      teacherAmount: teacherDues.teacherAmount,
      isLocked: teacherDues.isLocked,
    })
    .from(teacherDues)
    .where(
      and(
        inArray(teacherDues.groupId, paidGroupIds),
        eq(teacherDues.yearMonth, yearMonth),
      ),
    );

  const existingMonthlyRows = await executor
    .select({
      teacherId: teacherMonthlyRecords.teacherId,
      totalDues: teacherMonthlyRecords.totalDues,
      totalPaidOut: teacherMonthlyRecords.totalPaidOut,
      isClosed: teacherMonthlyRecords.isClosed,
    })
    .from(teacherMonthlyRecords)
    .where(
      and(
        inArray(teacherMonthlyRecords.teacherId, paidTeacherIds),
        eq(teacherMonthlyRecords.yearMonth, yearMonth),
      ),
    );

  const postReversalAllocRows = await executor
    .select({
      groupId: paymentAllocations.groupId,
      studentId: payments.studentId,
      paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        inArray(paymentAllocations.groupId, paidGroupIds),
        eq(paymentAllocations.yearMonth, yearMonth),
        ne(payments.id, paymentId),
      ),
    )
    .groupBy(paymentAllocations.groupId, payments.studentId);

  const dueByTeacherGroup = new Map(
    existingDuesRows.map((d) => [`${d.teacherId}:${d.groupId}`, d]),
  );
  const monthlyByTeacher = new Map(existingMonthlyRows.map((r) => [r.teacherId, r]));
  const postPaidByGroup = new Map<string, number[]>();
  for (const row of postReversalAllocRows) {
    const amt = parseMoney(row.paidSum);
    if (amt <= 0) continue;
    const list = postPaidByGroup.get(row.groupId) ?? [];
    list.push(amt);
    postPaidByGroup.set(row.groupId, list);
  }

  const teacherDeltaMap = new Map<string, number>();
  const teacherNameMap = new Map<string, string>();

  for (const grp of paidGroups) {
    teacherNameMap.set(grp.primaryTeacherId, grp.teacherName);
    const existingDue = dueByTeacherGroup.get(`${grp.primaryTeacherId}:${grp.id}`);
    if (!existingDue || existingDue.isLocked) continue;

    const studentPaidAmounts = postPaidByGroup.get(grp.id) ?? [];
    const postGross = roundMoney(studentPaidAmounts.reduce((sum, v) => sum + v, 0));

    const projectedSplit = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod:
          grp.revenueSplitMethod ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: parseMoney(grp.monthlyPrice),
        teacherSharePerStudent: parseMoney(grp.teacherSharePerStudent),
        centerSharePerStudent: parseMoney(grp.centerSharePerStudent),
        teacherPercentage: parseMoney(grp.teacherPercentage),
      },
      grossGroupRevenue: postGross,
      billedStudentsCount: studentPaidAmounts.length,
      executedSessionsCount: existingDue.executedSessionsCount,
      partialPaymentSplitPriority: priority,
      studentPaidAmounts,
    });

    const currentTeacherDue = parseMoney(existingDue.teacherAmount);
    const projectedTeacherDue = projectedSplit.teacherAmount;
    const groupPaidOut = groupPaidOutMap.get(`${grp.primaryTeacherId}:${grp.id}`) ?? 0;

    if (groupPaidOut > 0.009 && projectedTeacherDue < groupPaidOut - 0.009) {
      return `لا يمكن التراجع عن هذا التحصيل لأنه تم صرف (${groupPaidOut} ج.م) للمدرس (${grp.teacherName}) على مجموعة (${grp.name}) في شهر ${yearMonth}، وبعد التراجع ستنخفض مستحقات المدرس على المجموعة إلى (${projectedTeacherDue} ج.م). يرجى التراجع عن صرفية المدرس أولاً.`;
    }

    const delta = roundMoney(projectedTeacherDue - currentTeacherDue);
    teacherDeltaMap.set(
      grp.primaryTeacherId,
      roundMoney((teacherDeltaMap.get(grp.primaryTeacherId) ?? 0) + delta),
    );
  }

  for (const teacherId of paidTeacherIds) {
    const monthly = monthlyByTeacher.get(teacherId);
    if (monthly?.isClosed) continue;
    const teacherPaidOut = teacherPaidOutMap.get(teacherId) ?? 0;
    if (teacherPaidOut <= 0.009) continue;

    const currentTotalDues = parseMoney(monthly?.totalDues);
    const delta = teacherDeltaMap.get(teacherId) ?? 0;
    const projectedTotalDues = roundMoney(Math.max(0, currentTotalDues + delta));

    if (projectedTotalDues < teacherPaidOut - 0.009) {
      const teacherName = teacherNameMap.get(teacherId) ?? 'المدرس';
      return `لا يمكن التراجع عن هذا التحصيل لأنه تم صرف (${teacherPaidOut} ج.م) للمدرس (${teacherName}) عن شهر ${yearMonth}، وبعد التراجع ستنخفض إجمالي مستحقاته إلى (${projectedTotalDues} ج.م). يرجى التراجع عن صرفية المدرس أولاً.`;
    }
  }

  return null;
}

async function checkRecordedShareConflict(
  executor: DrizzleDatabase | FinanceTransaction,
  yearMonth: string,
  allocations: ReversalAllocationSlice[],
): Promise<string | null> {
  const teacherIds = [...new Set(allocations.map((allocation) => allocation.teacherId!))];
  const payouts = await executor.select({
    teacherId: teacherPayouts.teacherId,
    groupId: teacherPayouts.groupId,
    amount: sql<string>`SUM(${teacherPayouts.amount})`,
  }).from(teacherPayouts).where(and(
    eq(teacherPayouts.yearMonth, yearMonth), inArray(teacherPayouts.teacherId, teacherIds),
  )).groupBy(teacherPayouts.teacherId, teacherPayouts.groupId);
  if (!payouts.length) return null;

  const dues = await executor.select().from(teacherDues).where(and(
    eq(teacherDues.yearMonth, yearMonth), inArray(teacherDues.teacherId, teacherIds),
  ));
  for (const teacherId of teacherIds) {
    const teacherPayoutRows = payouts.filter((payout) => payout.teacherId === teacherId);
    const totalPaidOut = roundMoney(teacherPayoutRows.reduce((sum, payout) => sum + parseMoney(payout.amount), 0));
    if (totalPaidOut <= 0) continue;

    let projectedDues = 0;
    for (const due of dues.filter((entry) => entry.teacherId === teacherId)) {
      const reversed = allocations.filter((allocation) => allocation.teacherId === teacherId &&
        allocation.groupId === due.groupId);
      const reversedGross = reversed.reduce((sum, row) => sum + parseMoney(row.allocatedAmount), 0);
      const reversedShare = reversed.reduce((sum, row) => sum + parseMoney(row.teacherAmount), 0);
      const newShare = roundMoney(Math.max(0, Math.min(
        parseMoney(due.teacherAmount) - reversedShare, parseMoney(due.grossGroupRevenue) - reversedGross,
      )));
      const groupPaid = parseMoney(teacherPayoutRows.find((row) => row.groupId === due.groupId)?.amount);
      if (groupPaid > 0.009 && groupPaid > newShare + 0.009 && reversed.length) {
        return 'لا يمكن عكس التحصيل لأن مصروف المدرس على المجموعة يتجاوز النصيب بعد العكس';
      }
      projectedDues = roundMoney(projectedDues + newShare);
    }
    if (totalPaidOut > 0.009 && totalPaidOut > projectedDues + 0.009) {
      return 'لا يمكن عكس التحصيل لأن إجمالي المصروف للمدرس يتجاوز المستحق بعد العكس';
    }
  }
  return null;
}

export async function checkPaymentReversalAssistantPayoutConflict(
  params: PaymentReversalGuardParams,
): Promise<string | null> {
  const { executor, paymentId, yearMonth, allocations } = params;
  const affectedGroupIds = Array.from(
    new Set(
      allocations
        .filter((a) => parseMoney(a.allocatedAmount) > 0.009)
        .map((a) => a.groupId),
    ),
  );
  if (affectedGroupIds.length === 0) return null;

  const duesRows = await executor
    .select({
      assistantId: assistantDues.assistantId,
      groupId: assistantDues.groupId,
      calculationMethod: assistantDues.calculationMethod,
      rateValueSnapshot: assistantDues.rateValueSnapshot,
      amount: assistantDues.amount,
      studentsCount: assistantDues.studentsCount,
      isLocked: assistantDues.isLocked,
    })
    .from(assistantDues)
    .where(
      and(
        eq(assistantDues.yearMonth, yearMonth),
        inArray(assistantDues.calculationMethod, [
          AssistantCalculationMethod.PER_PAID_STUDENT,
          AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
        ]),
      ),
    );

  const relevantDues = duesRows.filter(
    (d) =>
      !d.isLocked &&
      (d.groupId === null || affectedGroupIds.includes(d.groupId)),
  );
  if (relevantDues.length === 0) return null;

  const assistantIds = Array.from(new Set(relevantDues.map((d) => d.assistantId)));
  const payoutRows = await executor
    .select({
      assistantId: assistantPayouts.assistantId,
      amount: assistantPayouts.amount,
    })
    .from(assistantPayouts)
    .where(
      and(
        inArray(assistantPayouts.assistantId, assistantIds),
        eq(assistantPayouts.yearMonth, yearMonth),
      ),
    );

  const paidOutByAssistant = new Map<string, number>();
  for (const row of payoutRows) {
    paidOutByAssistant.set(
      row.assistantId,
      roundMoney((paidOutByAssistant.get(row.assistantId) ?? 0) + parseMoney(row.amount)),
    );
  }
  const paidAssistantIds = Array.from(paidOutByAssistant.entries())
    .filter(([, total]) => total > 0.009)
    .map(([id]) => id);
  if (paidAssistantIds.length === 0) return null;

  const assistantRows = await executor
    .select({
      id: assistants.id,
      fullName: assistants.fullName,
      rateValue: assistants.rateValue,
    })
    .from(assistants)
    .where(inArray(assistants.id, paidAssistantIds));
  const assistantById = new Map(assistantRows.map((a) => [a.id, a]));

  const monthlyRows = await executor
    .select({
      assistantId: assistantMonthlyRecords.assistantId,
      totalDues: assistantMonthlyRecords.totalDues,
      totalPaidOut: assistantMonthlyRecords.totalPaidOut,
      isClosed: assistantMonthlyRecords.isClosed,
    })
    .from(assistantMonthlyRecords)
    .where(
      and(
        inArray(assistantMonthlyRecords.assistantId, paidAssistantIds),
        eq(assistantMonthlyRecords.yearMonth, yearMonth),
      ),
    );
  const monthlyByAssistant = new Map(monthlyRows.map((r) => [r.assistantId, r]));

  const hasCenterWide = relevantDues.some(
    (d) => paidAssistantIds.includes(d.assistantId) && d.groupId === null,
  );
  const postAllocRows = await executor
    .select({
      groupId: paymentAllocations.groupId,
      studentId: payments.studentId,
      paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        eq(paymentAllocations.yearMonth, yearMonth),
        ne(payments.id, paymentId),
        ...(hasCenterWide ? [] : [inArray(paymentAllocations.groupId, affectedGroupIds)]),
      ),
    )
    .groupBy(paymentAllocations.groupId, payments.studentId);

  const postPaidCountByGroup = new Map<string, number>();
  const postGrossByGroup = new Map<string, number>();
  let postPaidCenterCount = 0;
  for (const row of postAllocRows) {
    const paid = parseMoney(row.paidSum);
    if (paid <= 0.009) continue;
    postPaidCenterCount += 1;
    postPaidCountByGroup.set(row.groupId, (postPaidCountByGroup.get(row.groupId) ?? 0) + 1);
    postGrossByGroup.set(row.groupId, roundMoney((postGrossByGroup.get(row.groupId) ?? 0) + paid));
  }

  const deltaByAssistant = new Map<string, number>();
  for (const due of relevantDues) {
    if (!paidAssistantIds.includes(due.assistantId)) continue;
    const asst = assistantById.get(due.assistantId);
    const rate =
      due.rateValueSnapshot !== null && due.rateValueSnapshot !== undefined
        ? parseMoney(due.rateValueSnapshot)
        : parseMoney(asst?.rateValue);
    let projectedDue = parseMoney(due.amount);
    if (due.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT) {
      const count =
        due.groupId === null ? postPaidCenterCount : (postPaidCountByGroup.get(due.groupId) ?? 0);
      projectedDue = roundMoney(rate * count);
    } else if (due.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT) {
      const gross = due.groupId ? (postGrossByGroup.get(due.groupId) ?? 0) : 0;
      const pct = Math.min(100, Math.max(0, rate));
      projectedDue = roundMoney((gross * pct) / 100);
    }
    const delta = roundMoney(projectedDue - parseMoney(due.amount));
    deltaByAssistant.set(
      due.assistantId,
      roundMoney((deltaByAssistant.get(due.assistantId) ?? 0) + delta),
    );
  }

  for (const assistantId of paidAssistantIds) {
    const monthly = monthlyByAssistant.get(assistantId);
    if (monthly?.isClosed) continue;
    const paidOut = paidOutByAssistant.get(assistantId) ?? 0;
    const currentDues = parseMoney(monthly?.totalDues);
    const delta = deltaByAssistant.get(assistantId) ?? 0;
    const projectedDues = roundMoney(Math.max(0, currentDues + delta));
    if (projectedDues < paidOut - 0.009) {
      const name = assistantById.get(assistantId)?.fullName ?? 'المساعد';
      return `لا يمكن التراجع عن هذا التحصيل لأنه تم صرف (${paidOut} ج.م) للمساعد (${name}) عن شهر ${yearMonth}، وبعد التراجع ستنخفض مستحقاته إلى (${projectedDues} ج.م). يرجى التراجع عن صرفية المساعد أولاً.`;
    }
  }
  return null;
}

export async function assertPaymentReversalDoesNotOverpayTeachers(
  params: PaymentReversalGuardParams,
): Promise<void> {
  const teacherConflict = await checkPaymentReversalTeacherPayoutConflict(params);
  if (teacherConflict) {
    throw new ConflictException(teacherConflict);
  }
  const assistantConflict = await checkPaymentReversalAssistantPayoutConflict(params);
  if (assistantConflict) {
    throw new ConflictException(assistantConflict);
  }
}
