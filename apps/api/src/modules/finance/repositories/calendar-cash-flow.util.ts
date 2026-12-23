import { and, gte, lte, sql } from 'drizzle-orm';
import { DrizzleDatabase } from '../../../database/database.module';
import {
  assistantPayouts,
  centerRevenues,
  expenses,
  payments,
  teacherPayouts,
} from '../../../database/schemas';
import { getMonthDateBounds, parseMoney, roundMoney } from '../utils/money.util';
import { FinanceTransaction, runQueriesInParallel, runQueriesSequentially } from './finance-month-lock.util';

export async function fetchCalendarCashFlow(
  executor: DrizzleDatabase | FinanceTransaction,
  yearMonth: string,
  sequential = false,
) {
  const { monthStart, monthEnd } = getMonthDateBounds(yearMonth);
  const queries = [
    () => executor
      .select({ totalCollected: sql<string>`COALESCE(SUM(${payments.amount}), 0)` })
      .from(payments)
      .where(and(gte(payments.paymentDate, monthStart), lte(payments.paymentDate, monthEnd))),
    () => executor
      .select({ totalPaidOut: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)` })
      .from(teacherPayouts)
      .where(and(gte(teacherPayouts.payoutDate, monthStart), lte(teacherPayouts.payoutDate, monthEnd))),
    () => executor
      .select({ totalPaidOut: sql<string>`COALESCE(SUM(${assistantPayouts.amount}), 0)` })
      .from(assistantPayouts)
      .where(and(gte(assistantPayouts.payoutDate, monthStart), lte(assistantPayouts.payoutDate, monthEnd))),
    () => executor
      .select({ totalExpenses: sql<string>`COALESCE(SUM(${expenses.amount}), 0)` })
      .from(expenses)
      .where(and(gte(expenses.expenseDate, monthStart), lte(expenses.expenseDate, monthEnd))),
    () => executor
      .select({ totalOtherRevenues: sql<string>`COALESCE(SUM(${centerRevenues.amount}), 0)` })
      .from(centerRevenues)
      .where(
        and(gte(centerRevenues.revenueDate, monthStart), lte(centerRevenues.revenueDate, monthEnd)),
      ),
  ] as const;
  const [[paymentsRow], [teachersRow], [assistantsRow], [expensesRow], [otherRevenuesRow]] =
    sequential
      ? await runQueriesSequentially(queries)
      : await runQueriesInParallel(queries);
  const studentCollected = parseMoney(paymentsRow?.totalCollected);
  const otherCollected = parseMoney(otherRevenuesRow?.totalOtherRevenues);
  const collected = roundMoney(studentCollected + otherCollected);
  const netCashFlow = roundMoney(
    collected - parseMoney(teachersRow?.totalPaidOut) -
    parseMoney(assistantsRow?.totalPaidOut) - parseMoney(expensesRow?.totalExpenses),
  );
  return { collected, netCashFlow };
}
