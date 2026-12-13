import { ConflictException } from '@nestjs/common';
import { and, eq, ExtractTablesWithRelations, sql } from 'drizzle-orm';
import { NodePgTransaction } from 'drizzle-orm/node-postgres';
import * as schema from '../../../database/schemas';
import {
  assistantMonthlyRecords,
  studentMonthlyRecords,
  teacherMonthlyRecords,
} from '../../../database/schemas';

export type FinanceTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export async function runQueriesSequentially<
  T extends readonly (() => Promise<unknown>)[],
>(
  queries: T,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query());
  return results as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

export async function runQueriesInParallel<T extends readonly (() => Promise<unknown>)[]>(
  queries: T,
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  return Promise.all(queries.map((query) => query())) as Promise<{
    [K in keyof T]: Awaited<ReturnType<T[K]>>;
  }>;
}

const FINANCE_RESET_LOCK = 'edu-center:finance:payment-reset';

export async function lockFinancePaymentReset(tx: FinanceTransaction): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${FINANCE_RESET_LOCK}, 0))`);
}

/** Serialize financial mutations for one month, including when no monthly rows exist yet. */
export async function lockFinanceMonths(
  tx: FinanceTransaction,
  yearMonths: readonly string[],
): Promise<void> {
  if (!yearMonths.length) return;
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${FINANCE_RESET_LOCK}, 0))`);
  for (const yearMonth of [...new Set(yearMonths)].sort()) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`edu-center:finance:${yearMonth}`}, 0))`,
    );
  }
}

export async function isFinanceMonthClosed(
  tx: FinanceTransaction,
  yearMonth: string,
): Promise<boolean> {
  const [students, teachers, assistants] = await runQueriesSequentially([
    () => tx
      .select({ isClosed: studentMonthlyRecords.isClosed })
      .from(studentMonthlyRecords)
      .where(eq(studentMonthlyRecords.yearMonth, yearMonth)),
    () => tx
      .select({ isClosed: teacherMonthlyRecords.isClosed })
      .from(teacherMonthlyRecords)
      .where(eq(teacherMonthlyRecords.yearMonth, yearMonth)),
    () => tx
      .select({ isClosed: assistantMonthlyRecords.isClosed })
      .from(assistantMonthlyRecords)
      .where(eq(assistantMonthlyRecords.yearMonth, yearMonth)),
  ]);
  const records = [...students, ...teachers, ...assistants];
  return records.length > 0 && records.every((record) => record.isClosed);
}

/**
 * Returns the timestamp at which the given month was closed (from closed student_monthly_records).
 */
export async function getFinanceMonthClosedAt(
  tx: FinanceTransaction,
  yearMonth: string,
): Promise<Date | null> {
  const [row] = await tx
    .select({ closedAt: sql<Date | string | null>`MAX(${studentMonthlyRecords.closedAt})` })
    .from(studentMonthlyRecords)
    .where(
      and(
        eq(studentMonthlyRecords.yearMonth, yearMonth),
        eq(studentMonthlyRecords.isClosed, true),
      ),
    );
  if (!row?.closedAt) return null;
  const parsed = row.closedAt instanceof Date ? row.closedAt : new Date(row.closedAt);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Prevents backdating any cash movement (payment, payout, expense) into a
 * finalized/closed calendar month, which would silently mutate that closed
 * month's calendarCashFlow and Daily Ledger totals.
 */
export async function assertCalendarDateMonthOpen(
  tx: FinanceTransaction,
  isoDate: string | null | undefined,
  accountingYearMonth?: string,
): Promise<void> {
  if (!isoDate || typeof isoDate !== 'string') return;
  const calendarYm = isoDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(calendarYm)) return;
  if (calendarYm === accountingYearMonth) return;
  if (await isFinanceMonthClosed(tx, calendarYm)) {
    throw new ConflictException(
      `تاريخ الحركة (${isoDate}) يقع داخل شهر مالي مغلق نهائياً (${calendarYm}) ولا يمكن تعديل خزينته.`,
    );
  }
}
