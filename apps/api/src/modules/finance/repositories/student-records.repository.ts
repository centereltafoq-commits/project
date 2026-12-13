import { Inject, Injectable } from '@nestjs/common';
import {
  and,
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
import { StudentBillingPaymentStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  groups,
  studentMonthlyRecords,
  students,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { StudentRecordsQueryDto } from '../dto/settlement.dto';
import { parseMoney } from '../utils/money.util';

/**
 * Builds subscription-row SQL predicates matching Dashboard payment buckets:
 * - PARTIAL: paid part of the subscription (`total_paid > 0`) with positive remaining balance.
 * - UNPAID: zero paid (`total_paid <= 0`) with positive remaining balance.
 * - ALL_DUE: any positive remaining balance (`PARTIAL ∪ UNPAID`).
 * - PAID: settled (`remaining_balance <= 0`) with billed or paid activity.
 */
function buildPaymentStatusConditions(
  paymentStatus?: StudentBillingPaymentStatus,
  onlyUnpaid?: boolean,
): SQL[] {
  const effectiveStatus =
    paymentStatus ?? (onlyUnpaid ? StudentBillingPaymentStatus.ALL_DUE : undefined);
  if (!effectiveStatus) return [];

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
      ...buildPaymentStatusConditions(query.paymentStatus, query.onlyUnpaid),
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
        .orderBy(desc(studentMonthlyRecords.remainingBalance), students.fullName)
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

    return { rows: mapped, total: Number(total), page, limit };
  }
}
