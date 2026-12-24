import { Inject, Injectable } from '@nestjs/common';
import { EnrollmentStatus, StudentStatus } from '@edu-center/shared';
import { and, eq, ilike, inArray, or, sql, SQL } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  enrollments,
  payments,
  studentMonthlyRecords,
  students,
} from '../../database/schemas';
import { UnenrolledStudentsScanQueryDto } from './dto/unenrolled-students.dto';

export interface UnenrolledStudentScanItem {
  id: string;
  studentCode: string;
  fullName: string;
  phone: string | null;
  guardianPhone: string | null;
  gradeLevel: string;
  status: string;
  registrationDate: string;
  category: 'NEVER_ENROLLED' | 'FORMER_STUDENT';
  pastEnrollmentsCount: number;
  lastEnrollmentEndDate: string | null;
  paymentsCount: number;
  totalPaidAllTime: number;
  totalRemainingDues: number;
  hasClosedMonthFinancials: boolean;
}

interface UnenrolledStudentRawRow extends Record<string, unknown> {
  id: string;
  student_code: string;
  full_name: string;
  phone: string | null;
  guardian_phone: string | null;
  grade_level: string;
  status: string;
  registration_date: string;
  past_enrollments_count: number;
  last_enrollment_end_date: string | null;
  payments_count: number;
  total_paid_all_time: string;
  total_remaining_dues: string;
  has_closed_month_financials: boolean;
}

@Injectable()
export class StudentsUnenrolledRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async scanUnenrolledStudents(
    query: UnenrolledStudentsScanQueryDto,
  ): Promise<UnenrolledStudentScanItem[]> {
    const includeInactive =
      query.includeInactive === 'true' || query.includeInactive === '1';

    const whereParts: SQL[] = [
      sql`NOT EXISTS (
        SELECT 1
        FROM ${enrollments} e_act
        WHERE e_act.student_id = ${students.id}
          AND e_act.status = ${EnrollmentStatus.ACTIVE}
      )`,
    ];

    if (!includeInactive) {
      whereParts.push(eq(students.status, StudentStatus.ACTIVE));
    }
    if (query.gradeLevel) {
      whereParts.push(eq(students.gradeLevel, query.gradeLevel));
    }
    if (query.search && query.search.trim()) {
      const pattern = `%${query.search.trim()}%`;
      whereParts.push(
        or(
          ilike(students.fullName, pattern),
          ilike(students.studentCode, pattern),
          ilike(students.phone, pattern),
          ilike(students.guardianPhone, pattern),
        )!,
      );
    }

    const whereClause = and(...whereParts);

    const result = await this.db.execute<UnenrolledStudentRawRow>(sql`
      WITH target_students AS (
        SELECT
          ${students.id} AS id,
          ${students.studentCode} AS student_code,
          ${students.fullName} AS full_name,
          ${students.phone} AS phone,
          ${students.guardianPhone} AS guardian_phone,
          ${students.gradeLevel} AS grade_level,
          ${students.status} AS status,
          ${students.registrationDate}::text AS registration_date
        FROM ${students}
        WHERE ${whereClause}
      ),
      enr_agg AS (
        SELECT
          e.student_id,
          COUNT(*)::int AS past_enrollments_count,
          MAX(COALESCE(e.end_date::text, TO_CHAR(e.updated_at, 'YYYY-MM-DD'))) AS last_enrollment_end_date
        FROM ${enrollments} e
        INNER JOIN target_students ts ON ts.id = e.student_id
        GROUP BY e.student_id
      ),
      pay_agg AS (
        SELECT
          p.student_id,
          COUNT(*) FILTER (WHERE p.amount > 0)::int AS payments_count,
          COALESCE(SUM(p.amount), 0)::text AS total_paid_all_time
        FROM ${payments} p
        INNER JOIN target_students ts ON ts.id = p.student_id
        GROUP BY p.student_id
      ),
      smr_agg AS (
        SELECT
          r.student_id,
          COALESCE(SUM(GREATEST(r.remaining_balance, 0)), 0)::text AS total_remaining_dues,
          BOOL_OR(r.is_closed) AS has_closed_month_financials
        FROM ${studentMonthlyRecords} r
        INNER JOIN target_students ts ON ts.id = r.student_id
        GROUP BY r.student_id
      )
      SELECT
        ts.id,
        ts.student_code,
        ts.full_name,
        ts.phone,
        ts.guardian_phone,
        ts.grade_level,
        ts.status,
        ts.registration_date,
        COALESCE(ea.past_enrollments_count, 0)::int AS past_enrollments_count,
        ea.last_enrollment_end_date,
        COALESCE(pa.payments_count, 0)::int AS payments_count,
        COALESCE(pa.total_paid_all_time, '0.00') AS total_paid_all_time,
        COALESCE(sa.total_remaining_dues, '0.00') AS total_remaining_dues,
        COALESCE(sa.has_closed_month_financials, false) AS has_closed_month_financials
      FROM target_students ts
      LEFT JOIN enr_agg ea ON ea.student_id = ts.id
      LEFT JOIN pay_agg pa ON pa.student_id = ts.id
      LEFT JOIN smr_agg sa ON sa.student_id = ts.id
      ORDER BY
        CASE WHEN COALESCE(ea.past_enrollments_count, 0) = 0 THEN 0 ELSE 1 END ASC,
        ts.full_name ASC,
        ts.student_code ASC
    `);

    const toMoney = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

    return (result.rows ?? []).map((row) => {
      const pastCount = Number(row.past_enrollments_count ?? 0);
      return {
        id: row.id,
        studentCode: row.student_code,
        fullName: row.full_name,
        phone: row.phone ?? null,
        guardianPhone: row.guardian_phone ?? null,
        gradeLevel: row.grade_level,
        status: row.status,
        registrationDate: row.registration_date,
        category: pastCount === 0 ? 'NEVER_ENROLLED' : 'FORMER_STUDENT',
        pastEnrollmentsCount: pastCount,
        lastEnrollmentEndDate: row.last_enrollment_end_date ?? null,
        paymentsCount: Number(row.payments_count ?? 0),
        totalPaidAllTime: toMoney(row.total_paid_all_time),
        totalRemainingDues: toMoney(row.total_remaining_dues),
        hasClosedMonthFinancials: Boolean(row.has_closed_month_financials),
      };
    });
  }

  async inspectStudentsForBulkAction(studentIds: string[]): Promise<
    Array<{
      id: string;
      studentCode: string;
      fullName: string;
      status: string;
      activeEnrollmentsCount: number;
      totalRemainingDues: number;
      hasClosedMonthFinancials: boolean;
    }>
  > {
    if (studentIds.length === 0) return [];
    const result = await this.db.execute<{
      id: string;
      student_code: string;
      full_name: string;
      status: string;
      active_enrollments_count: number;
      total_remaining_dues: string;
      has_closed_month_financials: boolean;
    }>(sql`
      SELECT
        ${students.id} AS id,
        ${students.studentCode} AS student_code,
        ${students.fullName} AS full_name,
        ${students.status} AS status,
        COALESCE((
          SELECT COUNT(*)::int
          FROM ${enrollments} e
          WHERE e.student_id = ${students.id} AND e.status = ${EnrollmentStatus.ACTIVE}
        ), 0)::int AS active_enrollments_count,
        COALESCE((
          SELECT SUM(GREATEST(r.remaining_balance, 0))
          FROM ${studentMonthlyRecords} r
          WHERE r.student_id = ${students.id}
        ), 0)::text AS total_remaining_dues,
        COALESCE((
          SELECT BOOL_OR(r.is_closed)
          FROM ${studentMonthlyRecords} r
          WHERE r.student_id = ${students.id}
        ), false) AS has_closed_month_financials
      FROM ${students}
      WHERE ${inArray(students.id, studentIds)}
    `);

    return (result.rows ?? []).map((row) => ({
      id: row.id,
      studentCode: row.student_code,
      fullName: row.full_name,
      status: row.status,
      activeEnrollmentsCount: Number(row.active_enrollments_count ?? 0),
      totalRemainingDues: Math.round(Number(row.total_remaining_dues ?? 0) * 100) / 100,
      hasClosedMonthFinancials: Boolean(row.has_closed_month_financials),
    }));
  }

  async bulkUpdateStatus(studentIds: string[], status: StudentStatus): Promise<number> {
    if (studentIds.length === 0) return 0;
    const updated = await this.db
      .update(students)
      .set({ status, updatedAt: new Date() })
      .where(inArray(students.id, studentIds))
      .returning({ id: students.id });
    return updated.length;
  }
}
