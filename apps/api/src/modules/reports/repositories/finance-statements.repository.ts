import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, or, SQL, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  groups,
  studentMonthlyRecords,
  students,
  teachers,
} from '../../../database/schemas';
import { createPaginatedResult } from '../../../common/utils/pagination.util';
import { ReportQueryDto } from '../dto/report-query.dto';
import { NormalizedReportPagination, ReportSummaryKpi } from '../reports.types';

@Injectable()
export class FinanceStatementsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getStudentStatementReport(
    query: ReportQueryDto,
    yearMonth: string,
    pg: NormalizedReportPagination,
  ) {
    const conds: SQL[] = [eq(studentMonthlyRecords.yearMonth, yearMonth)];
    if (query.groupId) conds.push(eq(studentMonthlyRecords.groupId, query.groupId));
    if (query.studentId) conds.push(eq(studentMonthlyRecords.studentId, query.studentId));
    if (query.teacherId) conds.push(eq(groups.primaryTeacherId, query.teacherId));
    if (query.date) {
      conds.push(sql`(
        EXISTS (
          SELECT 1 FROM attendance a
          INNER JOIN sessions s ON s.id = a.session_id
          WHERE a.student_id = ${studentMonthlyRecords.studentId}
            AND s.group_id = ${studentMonthlyRecords.groupId}
            AND s.session_date = ${query.date}
        )
        OR EXISTS (
          SELECT 1 FROM payment_allocations pa
          INNER JOIN payments p ON p.id = pa.payment_id
          WHERE p.student_id = ${studentMonthlyRecords.studentId}
            AND pa.group_id = ${studentMonthlyRecords.groupId}
            AND p.payment_date = ${query.date}
        )
      )`);
    }
    if (query.search) {
      const p = `%${query.search}%`;
      conds.push(
        or(ilike(students.fullName, p), ilike(students.studentCode, p), ilike(groups.name, p))!,
      );
    }
    const whereClause = and(...conds);

    const [rows, [kpi]] = await Promise.all([
      this.db
        .select({
          id: studentMonthlyRecords.id,
          studentCode: students.studentCode,
          studentName: students.fullName,
          groupName: groups.name,
          yearMonth: studentMonthlyRecords.yearMonth,
          presentCount: studentMonthlyRecords.presentCount,
          absentCount: studentMonthlyRecords.absentCount,
          totalDue: studentMonthlyRecords.totalDue,
          totalPaid: studentMonthlyRecords.totalPaid,
          remainingBalance: studentMonthlyRecords.remainingBalance,
          isClosed: studentMonthlyRecords.isClosed,
        })
        .from(studentMonthlyRecords)
        .innerJoin(students, eq(studentMonthlyRecords.studentId, students.id))
        .innerJoin(groups, eq(studentMonthlyRecords.groupId, groups.id))
        .where(whereClause)
        .orderBy(asc(students.studentCode), asc(groups.name))
        .limit(pg.limit)
        .offset(pg.offset),
      this.db
        .select({
          totalCount: sql<number>`COUNT(*)::int`,
          dueSum: sql<string>`COALESCE(SUM(${studentMonthlyRecords.totalDue}), 0)::text`,
          paidSum: sql<string>`COALESCE(SUM(${studentMonthlyRecords.totalPaid}), 0)::text`,
          remSum: sql<string>`COALESCE(SUM(${studentMonthlyRecords.remainingBalance}), 0)::text`,
        })
        .from(studentMonthlyRecords)
        .innerJoin(students, eq(studentMonthlyRecords.studentId, students.id))
        .innerJoin(groups, eq(studentMonthlyRecords.groupId, groups.id))
        .where(whereClause),
    ]);

    const mapped = rows.map((r) => ({
      ...r,
      totalDue: Number(r.totalDue),
      totalPaid: Number(r.totalPaid),
      remainingBalance: Number(r.remainingBalance),
    }));

    const summary: ReportSummaryKpi[] = [
      { key: 'due', label: 'إجمالي المستحق', value: Number(kpi?.dueSum ?? 0), format: 'currency', tone: 'primary' },
      { key: 'paid', label: 'إجمالي المدفوع', value: Number(kpi?.paidSum ?? 0), format: 'currency', tone: 'success' },
      { key: 'rem', label: 'إجمالي المتبقي', value: Number(kpi?.remSum ?? 0), format: 'currency', tone: 'danger' },
      { key: 'count', label: 'عدد حسابات الطلاب', value: Number(kpi?.totalCount ?? 0), tone: 'purple' },
    ];
    return { ...createPaginatedResult(mapped, Number(kpi?.totalCount ?? 0), pg.page, pg.limit), summary };
  }

  async getGroupsRevenueReport(
    query: ReportQueryDto,
    yearMonth: string,
    pg: NormalizedReportPagination,
  ) {
    const conds: SQL[] = [];
    if (query.groupId) conds.push(eq(groups.id, query.groupId));
    if (query.teacherId) conds.push(eq(groups.primaryTeacherId, query.teacherId));
    if (query.date) {
      conds.push(sql`(
        EXISTS (SELECT 1 FROM sessions s WHERE s.group_id = ${groups.id} AND s.session_date = ${query.date})
        OR EXISTS (
          SELECT 1 FROM payment_allocations pa
          INNER JOIN payments p ON p.id = pa.payment_id
          WHERE pa.group_id = ${groups.id} AND p.payment_date = ${query.date}
        )
      )`);
    }
    if (query.search) {
      const p = `%${query.search}%`;
      conds.push(
        or(ilike(groups.groupCode, p), ilike(groups.name, p), ilike(teachers.fullName, p))!,
      );
    }
    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const groupStudentsExpr = query.date
      ? sql<number>`(
          SELECT COUNT(*)::int FROM (
            SELECT p.student_id
            FROM payment_allocations pa
            INNER JOIN payments p ON p.id = pa.payment_id
            WHERE pa.group_id = ${groups.id} AND p.payment_date = ${query.date}
            GROUP BY p.student_id
            HAVING COALESCE(SUM(pa.allocated_amount), 0) > 0
          ) paid_students
        )`
      : sql<number>`(
          SELECT COUNT(*)::int FROM student_monthly_records smr
          WHERE smr.group_id = ${groups.id} AND smr.year_month = ${yearMonth} AND smr.total_paid > 0
        )`;
    const groupGrossExpr = query.date
      ? sql`(
          SELECT COALESCE(SUM(pa.allocated_amount), 0)
          FROM payment_allocations pa
          INNER JOIN payments p ON p.id = pa.payment_id
          WHERE pa.group_id = ${groups.id} AND p.payment_date = ${query.date}
        )`
      : sql`COALESCE((
          SELECT SUM(td.gross_group_revenue) FROM teacher_dues td
          WHERE td.group_id = ${groups.id} AND td.year_month = ${yearMonth}
        ), (
          SELECT COALESCE(SUM(smr.total_paid), 0) FROM student_monthly_records smr
          WHERE smr.group_id = ${groups.id} AND smr.year_month = ${yearMonth}
        ))`;
    const groupTeacherShareExpr = query.date
      ? sql`(
          SELECT COALESCE(SUM(pa.teacher_amount), 0)
          FROM payment_allocations pa
          INNER JOIN payments p ON p.id = pa.payment_id
          WHERE pa.group_id = ${groups.id} AND p.payment_date = ${query.date} AND pa.teacher_amount IS NOT NULL
        )`
      : sql`COALESCE((
          SELECT SUM(td.teacher_amount) FROM teacher_dues td
          WHERE td.group_id = ${groups.id} AND td.year_month = ${yearMonth}
        ), 0)`;
    const groupCenterShareExpr = query.date
      ? sql`(
          SELECT COALESCE(SUM(pa.allocated_amount - pa.teacher_amount), 0)
          FROM payment_allocations pa
          INNER JOIN payments p ON p.id = pa.payment_id
          WHERE pa.group_id = ${groups.id} AND p.payment_date = ${query.date} AND pa.teacher_amount IS NOT NULL
        )`
      : sql`COALESCE((
          SELECT SUM(td.center_amount) FROM teacher_dues td
          WHERE td.group_id = ${groups.id} AND td.year_month = ${yearMonth}
        ), 0)`;

    const [rows, [kpi]] = await Promise.all([
      this.db
        .select({
          id: groups.id,
          groupCode: groups.groupCode,
          groupName: groups.name,
          subject: groups.subject,
          gradeLevel: groups.gradeLevel,
          teacherName: teachers.fullName,
          studentsCount: groupStudentsExpr,
          grossRevenue: sql<string>`(${groupGrossExpr})::text`,
          teacherShare: sql<string>`(${groupTeacherShareExpr})::text`,
          centerShare: sql<string>`(${groupCenterShareExpr})::text`,
        })
        .from(groups)
        .innerJoin(teachers, eq(groups.primaryTeacherId, teachers.id))
        .where(whereClause)
        .orderBy(asc(groups.groupCode))
        .limit(pg.limit)
        .offset(pg.offset),
      this.db
        .select({
          totalCount: sql<number>`COUNT(*)::int`,
          grossSum: sql<string>`COALESCE(SUM(${groupGrossExpr}), 0)::text`,
          teacherSum: sql<string>`COALESCE(SUM(${groupTeacherShareExpr}), 0)::text`,
          centerSum: sql<string>`COALESCE(SUM(${groupCenterShareExpr}), 0)::text`,
        })
        .from(groups)
        .innerJoin(teachers, eq(groups.primaryTeacherId, teachers.id))
        .where(whereClause),
    ]);

    const mapped = rows.map((r) => ({
      ...r,
      grossRevenue: Number(r.grossRevenue),
      teacherShare: Number(r.teacherShare),
      centerShare: Number(r.centerShare),
    }));

    const summary: ReportSummaryKpi[] = [
      { key: 'groups', label: 'عدد المجموعات', value: Number(kpi?.totalCount ?? 0), tone: 'purple' },
      { key: 'gross', label: 'إجمالي المحصّل الفعلي', value: Number(kpi?.grossSum ?? 0), format: 'currency', tone: 'primary' },
      { key: 'teacher', label: 'إجمالي نصيب المدرسين', value: Number(kpi?.teacherSum ?? 0), format: 'currency', tone: 'warning' },
      { key: 'center', label: 'إجمالي نصيب السنتر', value: Number(kpi?.centerSum ?? 0), format: 'currency', tone: 'success' },
    ];
    return { ...createPaginatedResult(mapped, Number(kpi?.totalCount ?? 0), pg.page, pg.limit), summary };
  }
}
