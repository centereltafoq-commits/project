import { ConflictException } from '@nestjs/common';
import { AssistantCalculationMethod } from '@edu-center/shared';
import { and, count, eq, gt, inArray, sql } from 'drizzle-orm';
import {
  assistantDues,
  assistantMonthlyRecords,
  paymentAllocations,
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

  const collectionDues = dues.filter((due) =>
    (due.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT ||
      due.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT) &&
    due.rateValueSnapshot !== null &&
    (due.groupId === null || groupIds.includes(due.groupId)),
  );
  if (collectionDues.length === 0) return;

  const hasPerPaidStudent = collectionDues.some(
    (d) => d.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT,
  );
  const hasCommission = collectionDues.some(
    (d) => d.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
  );

  const paidByGroup = new Map<string, number>();
  let paidAcrossCenter = 0;
  if (hasPerPaidStudent) {
    const paidGroups = await tx.select({
      groupId: studentMonthlyRecords.groupId,
      count: count(),
    }).from(studentMonthlyRecords).where(and(
      eq(studentMonthlyRecords.yearMonth, yearMonth),
      eq(studentMonthlyRecords.isClosed, true),
      gt(studentMonthlyRecords.totalPaid, '0'),
    )).groupBy(studentMonthlyRecords.groupId);
    for (const group of paidGroups) {
      paidByGroup.set(group.groupId, group.count);
      paidAcrossCenter += group.count;
    }
  }

  const grossByGroup = new Map<string, number>();
  if (hasCommission) {
    const grossRows = await tx.select({
      groupId: paymentAllocations.groupId,
      grossSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    }).from(paymentAllocations).where(and(
      eq(paymentAllocations.yearMonth, yearMonth),
      ...(groupIds.length > 0 ? [inArray(paymentAllocations.groupId, [...groupIds])] : []),
    )).groupBy(paymentAllocations.groupId);
    for (const row of grossRows) {
      grossByGroup.set(row.groupId, roundMoney(Math.max(0, parseMoney(row.grossSum))));
    }
  }

  const now = new Date();
  const adjustments = new Map<string, number>();
  const pendingDueUpdates: Array<{
    id: string;
    studentsCount: number;
    amount: string;
    calculationBreakdown: string;
  }> = [];

  for (const due of collectionDues) {
    const rate = parseMoney(due.rateValueSnapshot);
    if (due.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT) {
      const studentsCount =
        due.groupId === null ? paidAcrossCenter : (paidByGroup.get(due.groupId) ?? 0);
      if (studentsCount === due.studentsCount) continue;
      const amount = roundMoney(rate * studentsCount);
      const delta = roundMoney(amount - parseMoney(due.amount));
      const countLabel = due.groupId === null ? 'طالب/اشتراك مسدّد على مستوى السنتر' : 'طالب مسدّد';
      due.calculationBreakdown = `${rate} ج.م × ${studentsCount} ${countLabel}`;
      pendingDueUpdates.push({
        id: due.id,
        studentsCount,
        amount: toMoneyString(amount),
        calculationBreakdown: due.calculationBreakdown,
      });
      adjustments.set(due.assistantId, roundMoney((adjustments.get(due.assistantId) ?? 0) + delta));
    } else if (
      due.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT &&
      due.groupId !== null
    ) {
      const gross = grossByGroup.get(due.groupId) ?? 0;
      const pct = Math.min(100, Math.max(0, rate));
      const amount = roundMoney((gross * pct) / 100);
      const delta = roundMoney(amount - parseMoney(due.amount));
      if (Math.abs(delta) <= 0.009) continue;
      due.calculationBreakdown = `عمولة ${pct}% من إجمالي التحصيل (${gross} ج.م)`;
      pendingDueUpdates.push({
        id: due.id,
        studentsCount: due.studentsCount,
        amount: toMoneyString(amount),
        calculationBreakdown: due.calculationBreakdown,
      });
      adjustments.set(due.assistantId, roundMoney((adjustments.get(due.assistantId) ?? 0) + delta));
    }
  }

  if (adjustments.size === 0) return;

  const monthlyRecords = await tx.select().from(assistantMonthlyRecords).where(and(
    eq(assistantMonthlyRecords.yearMonth, yearMonth),
    eq(assistantMonthlyRecords.isClosed, true),
    inArray(assistantMonthlyRecords.assistantId, [...adjustments.keys()]),
  ));

  // Verify no assistant becomes overpaid BEFORE writing any updates
  for (const record of monthlyRecords) {
    const newTotalDues = roundMoney(parseMoney(record.totalDues) + adjustments.get(record.assistantId)!);
    const totalPaidOut = parseMoney(record.totalPaidOut);
    if (newTotalDues < totalPaidOut - 0.009) {
      throw new ConflictException(
        `لا يمكن عكس التحصيل لأنه تم صرف (${totalPaidOut} ج.م) لأحد المساعدين عن شهر ${yearMonth}، وبعد العكس ستنخفض مستحقاته إلى (${Math.max(0, newTotalDues)} ج.م). يرجى التراجع عن صرفية المساعد أولاً.`,
      );
    }
  }

  for (const upd of pendingDueUpdates) {
    await tx.update(assistantDues).set({
      studentsCount: upd.studentsCount,
      amount: upd.amount,
      calculationBreakdown: upd.calculationBreakdown,
      updatedAt: now,
    }).where(eq(assistantDues.id, upd.id));
  }

  for (const record of monthlyRecords) {
    const totalDues = roundMoney(
      Math.max(0, parseMoney(record.totalDues) + adjustments.get(record.assistantId)!),
    );
    const totalPaidOut = parseMoney(record.totalPaidOut);
    const detailsNote = dues
      .filter((due) => due.assistantId === record.assistantId)
      .map((due) => due.calculationBreakdown?.trim())
      .filter(Boolean)
      .join(' | ');
    await tx.update(assistantMonthlyRecords).set({
      totalDues: toMoneyString(totalDues),
      remainingBalance: toMoneyString(Math.max(0, roundMoney(totalDues - totalPaidOut))),
      detailsNote: detailsNote || null,
      updatedAt: now,
    }).where(eq(assistantMonthlyRecords.id, record.id));
  }
}
