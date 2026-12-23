import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  lte,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import {
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  groups,
  studentMonthlyRecords,
  students,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { StudentRecordsQueryDto } from '../dto/settlement.dto';
import { parseMoney } from '../utils/money.util';
import { attachStudentRecordShares } from './student-record-shares.helper';

/**
 * Builds a student-level aggregate SQL predicate matching the Dashboard's
 * deduplicated unique-student payment buckets (`queryUniqueStudentPaymentStats`).
 */
function buildStudentScopePaymentCondition(
  paymentStatus: StudentBillingPaymentStatus,
  yearMonth?: string,
): SQL {
  const monthFilter = yearMonth
    ? sql`WHERE smr_agg.year_month = ${yearMonth}`
    : sql``;

  let bucketHaving: SQL;
  switch (paymentStatus) {
    case StudentBillingPaymentStatus.PAID:
      bucketHaving = sql`
        COALESCE(SUM(GREATEST(smr_agg.remaining_balance, 0)), 0) <= 0
        AND COALESCE(SUM(smr_agg.total_due), 0) > 0
      `;
      break;
    case StudentBillingPaymentStatus.PARTIAL:
      bucketHaving = sql`
        COALESCE(SUM(GREATEST(smr_agg.remaining_balance, 0)), 0) > 0
        AND COALESCE(SUM(smr_agg.total_paid), 0) > 0
      `;
      break;
    case StudentBillingPaymentStatus.UNPAID:
      bucketHaving = sql`
        COALESCE(SUM(GREATEST(smr_agg.remaining_balance, 0)), 0) > 0
        AND COALESCE(SUM(smr_agg.total_paid), 0) <= 0
      `;
      break;
    case StudentBillingPaymentStatus.ALL_DUE:
    default:
      bucketHaving = sql`
        COALESCE(SUM(GREATEST(smr_agg.remaining_balance, 0)), 0) > 0
      `;
      break;
  }

  return sql`${studentMonthlyRecords.studentId} IN (
    SELECT smr_agg.student_id
    FROM student_monthly_records AS smr_agg
    ${monthFilter}
    GROUP BY smr_agg.student_id
    HAVING (
      COALESCE(SUM(smr_agg.total_due), 0) > 0
      OR COALESCE(SUM(GREATEST(smr_agg.remaining_balance, 0)), 0) > 0
    ) AND (${bucketHaving})
  )`;
}

/**
 * Builds payment-status SQL predicates matching Dashboard payment buckets:
 * - In `SUBSCRIPTION` scope (default): filters individual enrollment rows.
 * - In `STUDENT` scope: filters all rows belonging to students whose combined
 *   monthly totals match the requested bucket (matching the unique-student KPI row).
 */
export function buildPaymentStatusConditions(
  paymentStatus?: StudentBillingPaymentStatus,
  onlyUnpaid?: boolean,
  paymentScope?: StudentBillingPaymentScope,
  yearMonth?: string,
): SQL[] {
  const effectiveStatus =
    paymentStatus ?? (onlyUnpaid ? StudentBillingPaymentStatus.ALL_DUE : undefined);
  if (!effectiveStatus) return [];

  if (paymentScope === StudentBillingPaymentScope.STUDENT) {
    return [buildStudentScopePaymentCondition(effectiveStatus, yearMonth)];
  }

  if (effectiveStatus === StudentBillingPaymentStatus.PAID) {
    return [
      lte(studentMonthlyRecords.remainingBalance, '0.00'),
      or(
        gt(studentMonthlyRecords.totalDue, '0.00'),
        gt(studentMonthlyRecords.totalPaid, '0.00'),
      )!,
    ];
  }

  const conditions: SQL[] = [gt(studentMonthlyRecords.remainingBalance, '0.00')];

  if (effectiveStatus === StudentBillingPaymentStatus.PARTIAL) {
    conditions.push(gt(studentMonthlyRecords.totalPaid, '0.00'));
  } else if (effectiveStatus === StudentBillingPaymentStatus.UNPAID) {
    conditions.push(lte(studentMonthlyRecords.totalPaid, '0.00'));
  }

  return conditions;
}

@Injectable()
export class StudentRecordsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findStudentRecordsPaginated(query: StudentRecordsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(studentMonthlyRecords.yearMonth, query.yearMonth));
    }
    if (query.groupId) {
      conditions.push(eq(studentMonthlyRecords.groupId, query.groupId));
    }
    if (query.studentId) {
      conditions.push(eq(studentMonthlyRecords.studentId, query.studentId));
    }
    conditions.push(
      ...buildPaymentStatusConditions(
        query.paymentStatus,
        query.onlyUnpaid,
        query.paymentScope,
        query.yearMonth,
      ),
    );
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(students.fullName, pattern),
          ilike(students.studentCode, pattern),
          ilike(students.phone, pattern),
          ilike(groups.name, pattern),
          ilike(groups.groupCode, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: studentMonthlyRecords.id,
          studentId: studentMonthlyRecords.studentId,
          studentCode: students.studentCode,
          studentName: students.fullName,
          studentPhone: students.phone,
          guardianPhone: students.guardianPhone,
          groupId: studentMonthlyRecords.groupId,
          groupCode: groups.groupCode,
          groupName: groups.name,
          yearMonth: studentMonthlyRecords.yearMonth,
          totalGroupSessions: studentMonthlyRecords.totalGroupSessions,
          eligibleSessions: studentMonthlyRecords.eligibleSessions,
          presentCount: studentMonthlyRecords.presentCount,
          absentCount: studentMonthlyRecords.absentCount,
          excusedCount: studentMonthlyRecords.excusedCount,
          sessionPriceSnapshot: studentMonthlyRecords.sessionPriceSnapshot,
          totalDue: studentMonthlyRecords.totalDue,
          totalPaid: studentMonthlyRecords.totalPaid,
          remainingBalance: studentMonthlyRecords.remainingBalance,
          isClosed: studentMonthlyRecords.isClosed,
          closedAt: studentMonthlyRecords.closedAt,
          updatedAt: studentMonthlyRecords.updatedAt,
        })
        .from(studentMonthlyRecords)
        .innerJoin(students, eq(students.id, studentMonthlyRecords.studentId))
        .innerJoin(groups, eq(groups.id, studentMonthlyRecords.groupId))
        .where(whereClause)
        .orderBy(
          ...(query.paymentScope === StudentBillingPaymentScope.STUDENT
            ? [asc(students.fullName), desc(studentMonthlyRecords.remainingBalance)]
            : [desc(studentMonthlyRecords.remainingBalance), students.fullName]),
        )
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(studentMonthlyRecords)
        .innerJoin(students, eq(students.id, studentMonthlyRecords.studentId))
        .innerJoin(groups, eq(groups.id, studentMonthlyRecords.groupId))
        .where(whereClause),
    ]);

    const mapped = rows.map((r) => ({
      ...r,
      sessionPriceSnapshot: parseMoney(r.sessionPriceSnapshot),
      totalDue: parseMoney(r.totalDue),
      totalPaid: parseMoney(r.totalPaid),
      remainingBalance: parseMoney(r.remainingBalance),
    }));

    const enriched = await attachStudentRecordShares(this.db, mapped);

    return { rows: enriched, total: Number(total), page, limit };
  }
}
