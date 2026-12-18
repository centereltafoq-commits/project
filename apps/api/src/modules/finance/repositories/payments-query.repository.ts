import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  SQL,
  sql,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  groups,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  students,
  users,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { PaymentsQueryDto } from '../dto/payments-payouts.dto';
import { parseMoney, roundMoney } from '../utils/money.util';

@Injectable()
export class PaymentsQueryRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async countStudentMonthlyRecords(studentId: string, yearMonth: string): Promise<number> {
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(studentMonthlyRecords)
      .where(
        and(
          eq(studentMonthlyRecords.studentId, studentId),
          eq(studentMonthlyRecords.yearMonth, yearMonth),
        ),
      );
    return Number(total);
  }

  async findPaginated(query: PaymentsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(payments.yearMonth, query.yearMonth));
    }
    if (query.date) conditions.push(eq(payments.paymentDate, query.date));
    if (query.paymentMethod) {
      conditions.push(eq(payments.paymentMethod, query.paymentMethod));
    }
    if (query.studentId) conditions.push(eq(payments.studentId, query.studentId));
    if (!query.includeReversals) {
      conditions.push(isNull(payments.reversesPaymentId));
      conditions.push(
        sql`NOT EXISTS (SELECT 1 FROM payments AS rev WHERE rev.reverses_payment_id = ${payments.id})`,
      );
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(payments.receiptNumber, pattern),
          ilike(students.fullName, pattern),
          ilike(students.studentCode, pattern),
          ilike(students.phone, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: payments.id,
          receiptNumber: payments.receiptNumber,
          studentId: payments.studentId,
          studentCode: students.studentCode,
          studentName: students.fullName,
          studentPhone: students.phone,
          guardianPhone: students.guardianPhone,
          yearMonth: payments.yearMonth,
          amount: payments.amount,
          paymentDate: payments.paymentDate,
          paymentMethod: payments.paymentMethod,
          receivedByUserId: payments.receivedByUserId,
          receivedByName: users.fullName,
          notes: payments.notes,
          createdAt: payments.createdAt,
          isReversed: sql<boolean>`EXISTS (SELECT 1 FROM payments AS reversal WHERE reversal.reverses_payment_id = ${payments.id})`,
          isClosedAdjustment: sql<boolean>`EXISTS (SELECT 1 FROM payment_allocations AS allocation WHERE allocation.payment_id = ${payments.id} AND allocation.is_closed_adjustment)`,
        })
        .from(payments)
        .innerJoin(students, eq(students.id, payments.studentId))
        .leftJoin(users, eq(users.id, payments.receivedByUserId))
        .where(whereClause)
        .orderBy(desc(payments.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(payments)
        .innerJoin(students, eq(students.id, payments.studentId))
        .where(whereClause),
    ]);

    const paymentIds = rows.map((r) => r.id);
    const allocRows =
      paymentIds.length > 0
        ? await this.db
            .select({
              id: paymentAllocations.id,
              paymentId: paymentAllocations.paymentId,
              groupId: paymentAllocations.groupId,
              groupName: groups.name,
              groupCode: groups.groupCode,
              allocatedAmount: paymentAllocations.allocatedAmount,
              teacherAmount: paymentAllocations.teacherAmount,
              sessionRate: paymentAllocations.sessionRate,
            })
            .from(paymentAllocations)
            .innerJoin(groups, eq(groups.id, paymentAllocations.groupId))
            .where(inArray(paymentAllocations.paymentId, paymentIds))
        : [];

    const mapped = rows.map((r) => {
      const rowAllocs = allocRows.filter((a) => a.paymentId === r.id);
      const paymentAmount = parseMoney(r.amount);
      const isPerSessionSplit = rowAllocs.some(
        (a) => a.teacherAmount === null && a.sessionRate !== null,
      );
      const hasRecordedTeacherShare =
        rowAllocs.length > 0 && rowAllocs.every((a) => a.teacherAmount !== null);
      const teacherAmount = hasRecordedTeacherShare
        ? roundMoney(rowAllocs.reduce((sum, a) => sum + parseMoney(a.teacherAmount), 0))
        : null;
      const centerAmount =
        teacherAmount !== null ? roundMoney(paymentAmount - teacherAmount) : null;

      return {
        ...r,
        amount: paymentAmount,
        teacherAmount,
        centerAmount,
        isPerSessionSplit,
        allocations: rowAllocs.map((a) => ({
          id: a.id,
          groupId: a.groupId,
          groupName: a.groupName,
          groupCode: a.groupCode,
          allocatedAmount: parseMoney(a.allocatedAmount),
        })),
      };
    });

    return { rows: mapped, total: Number(total), page, limit };
  }
}
