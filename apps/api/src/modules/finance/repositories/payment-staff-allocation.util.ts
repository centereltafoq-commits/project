import { ConflictException } from '@nestjs/common';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  financialPolicies,
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  payments,
  systemSettings,
  teacherDues,
  teacherMonthlyRecords,
  TeacherSettlementPolicy,
} from '../../../database/schemas';
import { parseMoney, roundMoney, toMoneyString } from '../utils/money.util';
import { FinanceTransaction } from './finance-month-lock.util';

type Allocation = typeof paymentAllocations.$inferInsert;

export function resolveEffectiveCenterShare(
  centerShare: number,
  teacherShare: number,
  monthlyPrice = 0,
): number {
  const cleanCenter = roundMoney(Math.max(0, centerShare));
  if (cleanCenter > 0) return cleanCenter;
  const cleanPrice = roundMoney(Math.max(0, monthlyPrice));
  if (cleanPrice > 0) {
    return roundMoney(Math.max(0, cleanPrice - roundMoney(Math.max(0, teacherShare))));
  }
  return 0;
}

export function calculateCumulativeTeacherShare(
  cumulativeGross: number,
  policy: TeacherSettlementPolicy,
): number {
  const gross = roundMoney(Math.max(0, cumulativeGross));
  if (gross <= 0) return 0;
  if (policy.revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
    const percentage = Math.min(100, Math.max(0, policy.teacherPercentage)) / 100;
    return roundMoney(gross * percentage);
  }
  if (policy.partialPaymentSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST) {
    return Math.min(gross, roundMoney(Math.max(0, policy.teacherShare)));
  }
  const centerFirst = Math.min(gross, roundMoney(Math.max(0, policy.centerShare)));
  return roundMoney(Math.max(0, gross - centerFirst));
}

export function calculateReceiptTeacherShare(
  amount: number,
  previous: { teacher: number; center: number },
  policy: TeacherSettlementPolicy,
): number {
  if (policy.revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
    const percentage = Math.min(100, Math.max(0, policy.teacherPercentage)) / 100;
    const priorGross = roundMoney(previous.teacher + previous.center);
    return roundMoney(roundMoney((priorGross + amount) * percentage) - roundMoney(priorGross * percentage));
  }
  if (policy.partialPaymentSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST) {
    return Math.min(amount, Math.max(0, roundMoney(policy.teacherShare - previous.teacher)));
  }
  const centerShare = Math.min(amount, Math.max(0, roundMoney(policy.centerShare - previous.center)));
  return roundMoney(amount - centerShare);
}

export async function resolveGroupCurrentSettlementPolicy(
  tx: FinanceTransaction,
  groupId: string,
): Promise<{ teacherId: string; policy: TeacherSettlementPolicy }> {
  const [group] = await tx.select({
    teacherId: groups.primaryTeacherId,
    monthlyPrice: groups.monthlyPrice,
    method: financialPolicies.revenueSplitMethod,
    teacherShare: financialPolicies.teacherSharePerStudent,
    centerShare: financialPolicies.centerSharePerStudent,
    teacherPercentage: financialPolicies.teacherPercentage,
  }).from(groups)
    .leftJoin(financialPolicies, eq(financialPolicies.groupId, groups.id))
    .where(eq(groups.id, groupId));
  const [settings] = await tx.select({
    priority: systemSettings.partialPaymentSplitPriority,
  }).from(systemSettings).where(eq(systemSettings.id, 'default'));

  const teacherShare = parseMoney(group!.teacherShare);
  const centerShare = resolveEffectiveCenterShare(
    parseMoney(group!.centerShare),
    teacherShare,
    parseMoney(group!.monthlyPrice),
  );

  return {
    teacherId: group!.teacherId,
    policy: {
      revenueSplitMethod: group!.method ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherShare,
      centerShare,
      teacherPercentage: parseMoney(group!.teacherPercentage),
      partialPaymentSplitPriority: settings?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST,
    },
  };
}

export async function resolveGroupSettlementPolicyForMonth(
  tx: FinanceTransaction,
  groupId: string,
  yearMonth: string,
  closed: boolean,
): Promise<{
  teacherId: string;
  policy: TeacherSettlementPolicy;
  closedDue?: typeof teacherDues.$inferSelect;
}> {
  const { teacherId: defaultTeacherId, policy: currentPolicy } =
    await resolveGroupCurrentSettlementPolicy(tx, groupId);

  if (!closed) {
    const [monthPricing] = await tx
      .select()
      .from(groupMonthlyPricings)
      .where(
        and(
          eq(groupMonthlyPricings.groupId, groupId),
          eq(groupMonthlyPricings.yearMonth, yearMonth),
        ),
      )
      .limit(1);

    if (monthPricing) {
      const teacherShare = parseMoney(monthPricing.teacherSharePerStudent);
      const centerShare = resolveEffectiveCenterShare(
        parseMoney(monthPricing.centerSharePerStudent),
        teacherShare,
        parseMoney(monthPricing.monthlyPrice),
      );
      return {
        teacherId: defaultTeacherId,
        policy: {
          revenueSplitMethod:
            monthPricing.revenueSplitMethod ?? currentPolicy.revenueSplitMethod,
          teacherShare,
          centerShare,
          teacherPercentage: parseMoney(monthPricing.teacherPercentage),
          partialPaymentSplitPriority: currentPolicy.partialPaymentSplitPriority,
        },
      };
    }
  }

  const dueConditions = closed
    ? and(
        eq(teacherDues.groupId, groupId),
        eq(teacherDues.yearMonth, yearMonth),
        eq(teacherDues.isLocked, true),
      )
    : and(
        eq(teacherDues.groupId, groupId),
        eq(teacherDues.yearMonth, yearMonth),
        sql`COALESCE((${teacherDues.settlementPolicy}->>'frozenForMonth')::boolean, false) = true`,
      );

  const [monthDue] = await tx
    .select()
    .from(teacherDues)
    .where(dueConditions)
    .orderBy(
      desc(sql`COALESCE(${teacherDues.settlementPolicy}->>'isPrimaryTeacher' = 'true', false)`),
      desc(teacherDues.grossGroupRevenue),
      desc(teacherDues.updatedAt),
    )
    .limit(1);

  if (closed && monthDue) {
    return {
      teacherId: monthDue.teacherId ?? defaultTeacherId,
      policy: monthDue.settlementPolicy ?? currentPolicy,
      closedDue: monthDue,
    };
  }

  if (!closed && monthDue?.settlementPolicy?.frozenForMonth) {
    return {
      teacherId: defaultTeacherId,
      policy: monthDue.settlementPolicy,
    };
  }

  return { teacherId: defaultTeacherId, policy: currentPolicy };
}

export async function computeRebalancedReversalTeacherShare(
  tx: FinanceTransaction,
  params: {
    studentId: string;
    groupId: string;
    yearMonth: string;
    teacherId: string;
    allocatedAmount: number;
    recordedTeacherAmount: number;
    closed?: boolean;
  },
): Promise<number> {
  const { studentId, groupId, yearMonth, teacherId, allocatedAmount, recordedTeacherAmount, closed = false } = params;
  const { policy } = await resolveGroupSettlementPolicyForMonth(tx, groupId, yearMonth, closed);
  if (policy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
    return recordedTeacherAmount;
  }

  const [currentAgg] = await tx.select({
    gross: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    teacher: sql<string>`COALESCE(SUM(${paymentAllocations.teacherAmount}), 0)`,
  }).from(paymentAllocations)
    .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
    .where(and(
      eq(paymentAllocations.groupId, groupId),
      eq(paymentAllocations.yearMonth, yearMonth),
      eq(payments.studentId, studentId),
      eq(paymentAllocations.teacherId, teacherId),
    ));

  const currentGross = parseMoney(currentAgg?.gross);
  const currentTeacher = parseMoney(currentAgg?.teacher);
  if (currentGross <= 0) {
    return recordedTeacherAmount;
  }

  const afterGross = roundMoney(Math.max(0, currentGross - allocatedAmount));
  const targetTeacherAfter = calculateCumulativeTeacherShare(afterGross, policy);
  const reversedTeacher = roundMoney(
    Math.max(0, Math.min(allocatedAmount, currentTeacher - targetTeacherAfter)),
  );
  return reversedTeacher;
}

export async function postStaffAllocation(
  tx: FinanceTransaction,
  allocation: Allocation,
  studentId: string,
  closed: boolean,
): Promise<void> {
  const { groupId, yearMonth } = allocation;
  const amount = parseMoney(allocation.allocatedAmount);
  const { teacherId, policy, closedDue } = await resolveGroupSettlementPolicyForMonth(
    tx,
    groupId,
    yearMonth,
    closed,
  );
  const isPerSession = policy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION;
  if (isPerSession && !closed) {
    await tx.insert(paymentAllocations).values({
      ...allocation, teacherId, sessionRate: toMoneyString(policy.teacherShare),
    });
    return;
  }

  const [previous] = await tx.select({
    gross: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    teacher: sql<string>`COALESCE(SUM(${paymentAllocations.teacherAmount}), 0)`,
  }).from(paymentAllocations)
    .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
    .where(and(
      eq(paymentAllocations.groupId, groupId),
      eq(paymentAllocations.yearMonth, yearMonth),
      eq(payments.studentId, studentId),
    ));
  const previousTeacher = parseMoney(previous?.teacher);
  const previousGross = parseMoney(previous?.gross);
  const teacherAmount = isPerSession
    ? Math.min(amount, Math.max(0, roundMoney(
      (closedDue?.executedSessionsCount ?? 0) * policy.teacherShare - parseMoney(closedDue?.teacherAmount),
    )))
    : calculateReceiptTeacherShare(amount, {
      teacher: previousTeacher, center: roundMoney(previousGross - previousTeacher),
    }, policy);
  await tx.insert(paymentAllocations).values({
    ...allocation, teacherId, teacherAmount: toMoneyString(teacherAmount), isClosedAdjustment: closed,
  });

  if (closed) {
    await adjustClosedStaffDues(tx, {
      groupId, yearMonth, teacherId,
      amount, teacherAmount,
      studentCountChange: previousGross <= 0 ? 1 : 0,
      policy,
    });
  }
}

interface ClosedStaffAdjustment {
  groupId: string;
  yearMonth: string;
  teacherId: string;
  amount: number;
  teacherAmount: number;
  studentCountChange: number;
  policy?: TeacherSettlementPolicy;
}

export async function adjustClosedStaffDues(tx: FinanceTransaction, input: ClosedStaffAdjustment): Promise<void> {
  const { groupId, yearMonth, teacherId, amount, teacherAmount, studentCountChange, policy } = input;
  const centerAmount = roundMoney(amount - teacherAmount);
  const [due] = await tx.select().from(teacherDues).where(and(
    eq(teacherDues.teacherId, teacherId), eq(teacherDues.groupId, groupId), eq(teacherDues.yearMonth, yearMonth),
  ));
  const [monthly] = await tx.select().from(teacherMonthlyRecords).where(and(
    eq(teacherMonthlyRecords.teacherId, teacherId), eq(teacherMonthlyRecords.yearMonth, yearMonth),
  ));
  const newDues = roundMoney(parseMoney(monthly?.totalDues) + teacherAmount);
  const totalPaidOut = parseMoney(monthly?.totalPaidOut);
  if (newDues < totalPaidOut) {
    throw new ConflictException('لا يمكن عكس التحصيل قبل عكس صرفية المدرس المرتبطة به');
  }

  const now = new Date();
  const dueAmounts = {
    grossGroupRevenue: toMoneyString(parseMoney(due?.grossGroupRevenue) + amount),
    teacherAmount: toMoneyString(parseMoney(due?.teacherAmount) + teacherAmount),
    centerAmount: toMoneyString(parseMoney(due?.centerAmount) + centerAmount),
    studentsCount: Math.max(0, (due?.studentsCount ?? 0) + studentCountChange),
    isLocked: true,
    updatedAt: now,
  };
  if (due) {
    await tx.update(teacherDues).set(dueAmounts).where(eq(teacherDues.id, due.id));
  } else {
    await tx.insert(teacherDues).values({ ...dueAmounts, teacherId, groupId, yearMonth, settlementPolicy: policy });
  }

  const balance = {
    totalDues: toMoneyString(newDues),
    remainingBalance: toMoneyString(newDues - totalPaidOut),
    groupsCount: (monthly?.groupsCount ?? 0) + (due ? 0 : 1),
    isClosed: true,
    updatedAt: now,
  };
  if (monthly) {
    await tx.update(teacherMonthlyRecords).set(balance).where(eq(teacherMonthlyRecords.id, monthly.id));
  } else {
    await tx.insert(teacherMonthlyRecords).values({ ...balance, teacherId, yearMonth });
  }
}
