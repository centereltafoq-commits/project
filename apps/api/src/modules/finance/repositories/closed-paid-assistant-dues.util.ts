import { AssistantCalculationMethod } from '@edu-center/shared';
import { and, count, eq, gt, inArray } from 'drizzle-orm';
import {
  assistantDues,
  assistantMonthlyRecords,
  studentMonthlyRecords,
} from '../../../database/schemas';
import { parseMoney, roundMoney, toMoneyString } from '../utils/money.util';
import type { FinanceTransaction } from './finance-month-lock.util';

export async function reconcileClosedPaidAssistantDues(
  tx: FinanceTransaction,
  yearMonth: string,
  groupIds: readonly string[],
): Promise<void> {
  const dues = await tx.select().from(assistantDues).where(and(
    eq(assistantDues.yearMonth, yearMonth),
    eq(assistantDues.isLocked, true),
  )).orderBy(assistantDues.groupId, assistantDues.id);

  const paidDues = dues.filter((due) =>
    due.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT &&
    due.rateValueSnapshot !== null &&
    (due.groupId === null || groupIds.includes(due.groupId)),
  );
  if (paidDues.length === 0) return;

  const paidGroups = await tx.select({
    groupId: studentMonthlyRecords.groupId,
    count: count(),
  }).from(studentMonthlyRecords).where(and(
    eq(studentMonthlyRecords.yearMonth, yearMonth),
    eq(studentMonthlyRecords.isClosed, true),
    gt(studentMonthlyRecords.totalPaid, '0'),
  )).groupBy(studentMonthlyRecords.groupId);
  const paidByGroup = new Map(paidGroups.map((group) => [group.groupId, group.count]));
  const paidAcrossCenter = paidGroups.reduce((total, group) => total + group.count, 0);
  const now = new Date();
  const adjustments = new Map<string, number>();

  for (const due of paidDues) {
    const studentsCount = due.groupId === null ? paidAcrossCenter : (paidByGroup.get(due.groupId) ?? 0);
    if (studentsCount === due.studentsCount) continue;
    const rate = parseMoney(due.rateValueSnapshot);
    const amount = roundMoney(rate * studentsCount);
    const delta = roundMoney(amount - parseMoney(due.amount));
    const countLabel = due.groupId === null ? 'طالب/اشتراك مسدّد على مستوى السنتر' : 'طالب مسدّد';
    due.calculationBreakdown = `${rate} ج.م × ${studentsCount} ${countLabel}`;
    await tx.update(assistantDues).set({
      studentsCount,
      amount: toMoneyString(amount),
      calculationBreakdown: due.calculationBreakdown,
      updatedAt: now,
    }).where(eq(assistantDues.id, due.id));
    adjustments.set(due.assistantId, roundMoney((adjustments.get(due.assistantId) ?? 0) + delta));
  }

  if (adjustments.size === 0) return;
  const monthlyRecords = await tx.select().from(assistantMonthlyRecords).where(and(
    eq(assistantMonthlyRecords.yearMonth, yearMonth),
    eq(assistantMonthlyRecords.isClosed, true),
    inArray(assistantMonthlyRecords.assistantId, [...adjustments.keys()]),
  ));
  for (const record of monthlyRecords) {
    const totalDues = roundMoney(parseMoney(record.totalDues) + adjustments.get(record.assistantId)!);
    const totalPaidOut = parseMoney(record.totalPaidOut);
    const detailsNote = dues
      .filter((due) => due.assistantId === record.assistantId)
      .map((due) => due.calculationBreakdown?.trim())
      .filter(Boolean)
      .join(' | ');
    await tx.update(assistantMonthlyRecords).set({
      totalDues: toMoneyString(totalDues),
      remainingBalance: toMoneyString(Math.max(0, totalDues - totalPaidOut)),
      detailsNote: detailsNote || null,
      updatedAt: now,
    }).where(eq(assistantMonthlyRecords.id, record.id));
  }
}
