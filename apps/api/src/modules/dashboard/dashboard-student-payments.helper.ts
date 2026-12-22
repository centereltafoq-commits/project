import { sql } from 'drizzle-orm';
import { DrizzleDatabase } from '../../database/database.module';
import { studentMonthlyRecords } from '../../database/schemas';
import { DashboardUniqueStudentPaymentStats } from './dashboard.types';

interface UniqueStudentPaymentRow extends Record<string, unknown> {
  fully_paid_students_count: number;
  fully_paid_students_collected_amount: string;
  partial_paid_students_count: number;
  partial_paid_students_remaining_amount: string;
  unpaid_students_count: number;
  unpaid_students_remaining_amount: string;
  owing_students_count: number;
  owing_students_remaining_amount: string;
  total_billed_students_count: number;
}

export async function queryUniqueStudentPaymentStats(
  db: DrizzleDatabase,
  yearMonth: string,
): Promise<DashboardUniqueStudentPaymentStats> {
  const result = await db.execute<UniqueStudentPaymentRow>(sql`
    WITH per_student AS (
      SELECT
        ${studentMonthlyRecords.studentId} AS student_id,
        COALESCE(SUM(${studentMonthlyRecords.totalDue}), 0) AS total_due,
        COALESCE(SUM(${studentMonthlyRecords.totalPaid}), 0) AS total_paid,
        COALESCE(SUM(GREATEST(${studentMonthlyRecords.remainingBalance}, 0)), 0) AS total_remaining
      FROM ${studentMonthlyRecords}
      WHERE ${studentMonthlyRecords.yearMonth} = ${yearMonth}
      GROUP BY ${studentMonthlyRecords.studentId}
      HAVING COALESCE(SUM(${studentMonthlyRecords.totalDue}), 0) > 0
        OR COALESCE(SUM(GREATEST(${studentMonthlyRecords.remainingBalance}, 0)), 0) > 0
    )
    SELECT
      COUNT(*) FILTER (WHERE total_remaining <= 0 AND total_due > 0)::int AS fully_paid_students_count,
      COALESCE(SUM(CASE WHEN total_remaining <= 0 AND total_due > 0 THEN total_paid ELSE 0 END), 0)::text AS fully_paid_students_collected_amount,
      COUNT(*) FILTER (WHERE total_remaining > 0 AND total_paid > 0)::int AS partial_paid_students_count,
      COALESCE(SUM(CASE WHEN total_remaining > 0 AND total_paid > 0 THEN total_remaining ELSE 0 END), 0)::text AS partial_paid_students_remaining_amount,
      COUNT(*) FILTER (WHERE total_remaining > 0 AND total_paid <= 0)::int AS unpaid_students_count,
      COALESCE(SUM(CASE WHEN total_remaining > 0 AND total_paid <= 0 THEN total_remaining ELSE 0 END), 0)::text AS unpaid_students_remaining_amount,
      COUNT(*) FILTER (WHERE total_remaining > 0)::int AS owing_students_count,
      COALESCE(SUM(CASE WHEN total_remaining > 0 THEN total_remaining ELSE 0 END), 0)::text AS owing_students_remaining_amount,
      COUNT(*)::int AS total_billed_students_count
    FROM per_student
  `);

  const row = result.rows?.[0];
  const toMoney = (value: unknown) => Number(Number(value ?? 0).toFixed(2));
  const fullyPaidStudentsCount = Number(row?.fully_paid_students_count ?? 0);
  const partialStudentsCount = Number(row?.partial_paid_students_count ?? 0);
  const unpaidStudentsCount = Number(row?.unpaid_students_count ?? 0);
  const owingStudentsCount = Number(
    row?.owing_students_count ?? partialStudentsCount + unpaidStudentsCount,
  );
  const totalBilledStudentsCount = Number(
    row?.total_billed_students_count ??
      fullyPaidStudentsCount + partialStudentsCount + unpaidStudentsCount,
  );

  return {
    fullyPaidStudentsCount,
    fullyPaidStudentsCollectedAmount: toMoney(row?.fully_paid_students_collected_amount),
    partialStudentsCount,
    partialStudentsRemainingAmount: toMoney(row?.partial_paid_students_remaining_amount),
    unpaidStudentsCount,
    unpaidStudentsRemainingAmount: toMoney(row?.unpaid_students_remaining_amount),
    owingStudentsCount,
    owingStudentsRemainingAmount: toMoney(row?.owing_students_remaining_amount),
    totalBilledStudentsCount,
  };
}
