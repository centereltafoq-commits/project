import { ConflictException } from '@nestjs/common';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  financialPolicies,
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

export async function postStaffAllocation(
  tx: FinanceTransaction,
  allocation: Allocation,
  studentId: string,
  closed: boolean,
): Promise<void> {
  const { groupId, yearMonth } = allocation;
  const amount = parseMoney(allocation.allocatedAmount);
  const [group] = await tx.select({
    teacherId: groups.primaryTeacherId,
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

  const currentPolicy: TeacherSettlementPolicy = {
    revenueSplitMethod: group!.method ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
    teacherShare: parseMoney(group!.teacherShare),
    centerShare: parseMoney(group!.centerShare),
    teacherPercentage: parseMoney(group!.teacherPercentage),
    partialPaymentSplitPriority: settings?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST,
  };
  const [closedDue] = closed
    ? await tx.select().from(teacherDues).where(and(
        eq(teacherDues.groupId, groupId),
        eq(teacherDues.yearMonth, yearMonth),
        eq(teacherDues.isLocked, true),
      )).orderBy(
        desc(sql`COALESCE(${teacherDues.settlementPolicy}->>'isPrimaryTeacher' = 'true', false)`),
        desc(teacherDues.grossGroupRevenue),
        desc(teacherDues.updatedAt),
      ).limit(1)
    : [];
  const policy = closedDue?.settlementPolicy ?? currentPolicy;
  const teacherId = closedDue?.teacherId ?? group!.teacherId;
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
