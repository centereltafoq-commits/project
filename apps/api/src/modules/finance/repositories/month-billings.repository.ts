import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { EnrollmentStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  enrollments,
  groups,
  paymentAllocations,
  payments,
  studentMonthBillings,
  studentMonthlyRecords,
} from '../../../database/schemas';
import { parseMoney } from '../utils/money.util';

export type NewStudentMonthBillingRow = typeof studentMonthBillings.$inferInsert;

@Injectable()
export class MonthBillingsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findGroup(groupId: string) {
    const [row] = await this.db
      .select({
        id: groups.id,
        name: groups.name,
        isActive: groups.isActive,
      })
      .from(groups)
      .where(eq(groups.id, groupId))
      .limit(1);
    return row ?? null;
  }

  async findActiveGroups(groupIds?: string[]) {
    const conditions = [eq(groups.isActive, true)];
    if (groupIds && groupIds.length > 0) {
      conditions.push(inArray(groups.id, groupIds));
    }
    return this.db
      .select({
        id: groups.id,
        name: groups.name,
      })
      .from(groups)
      .where(and(...conditions));
  }

  async findActiveEnrollmentsForGroups(groupIds: string[]) {
    if (groupIds.length === 0) return [];
    return this.db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        groupId: enrollments.groupId,
        startDate: enrollments.startDate,
        endDate: enrollments.endDate,
        agreedMonthlyPrice: enrollments.agreedMonthlyPrice,
        agreedSessionsCount: enrollments.agreedSessionsCount,
        agreedSessionPrice: enrollments.agreedSessionPrice,
        groupMonthlyPrice: groups.monthlyPrice,
        groupMonthlySessionsCount: groups.monthlySessionsCount,
        groupCalculatedSessionPrice: groups.calculatedSessionPrice,
      })
      .from(enrollments)
      .innerJoin(groups, eq(enrollments.groupId, groups.id))
      .where(
        and(
          inArray(enrollments.groupId, groupIds),
          eq(enrollments.status, EnrollmentStatus.ACTIVE),
        ),
      );
  }

  async findExistingBillingsForGroups(groupIds: string[], yearMonth: string) {
    if (groupIds.length === 0) return [];
    return this.db
      .select({
        studentId: studentMonthBillings.studentId,
        groupId: studentMonthBillings.groupId,
      })
      .from(studentMonthBillings)
      .where(
        and(
          inArray(studentMonthBillings.groupId, groupIds),
          eq(studentMonthBillings.yearMonth, yearMonth),
        ),
      );
  }

  async findActiveEnrollmentsForGroup(groupId: string, studentIds?: string[]) {
    const conditions = [
      eq(enrollments.groupId, groupId),
      eq(enrollments.status, EnrollmentStatus.ACTIVE),
    ];
    if (studentIds && studentIds.length > 0) {
      conditions.push(inArray(enrollments.studentId, studentIds));
    }

    return this.db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        groupId: enrollments.groupId,
        startDate: enrollments.startDate,
        endDate: enrollments.endDate,
        agreedMonthlyPrice: enrollments.agreedMonthlyPrice,
        agreedSessionsCount: enrollments.agreedSessionsCount,
        agreedSessionPrice: enrollments.agreedSessionPrice,
        groupMonthlyPrice: groups.monthlyPrice,
        groupMonthlySessionsCount: groups.monthlySessionsCount,
        groupCalculatedSessionPrice: groups.calculatedSessionPrice,
      })
      .from(enrollments)
      .innerJoin(groups, eq(enrollments.groupId, groups.id))
      .where(and(...conditions));
  }

  async findExistingBillings(groupId: string, yearMonth: string, studentId?: string) {
    const conditions = [
      eq(studentMonthBillings.groupId, groupId),
      eq(studentMonthBillings.yearMonth, yearMonth),
    ];
    if (studentId) {
      conditions.push(eq(studentMonthBillings.studentId, studentId));
    }
    return this.db
      .select()
      .from(studentMonthBillings)
      .where(and(...conditions));
  }

  async findPaidByStudentInGroupMonth(groupId: string, yearMonth: string) {
    const [allocRows, recordRows] = await Promise.all([
      this.db
        .select({
          studentId: payments.studentId,
          paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .where(
          and(
            eq(paymentAllocations.groupId, groupId),
            eq(paymentAllocations.yearMonth, yearMonth),
          ),
        )
        .groupBy(payments.studentId),
      this.db
        .select({
          studentId: studentMonthlyRecords.studentId,
          totalPaid: studentMonthlyRecords.totalPaid,
        })
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.groupId, groupId),
            eq(studentMonthlyRecords.yearMonth, yearMonth),
          ),
        ),
    ]);

    const paidMap = new Map<string, number>();
    for (const r of allocRows) {
      paidMap.set(r.studentId, parseMoney(r.paidSum));
    }
    for (const r of recordRows) {
      paidMap.set(r.studentId, Math.max(paidMap.get(r.studentId) ?? 0, parseMoney(r.totalPaid)));
    }
    return paidMap;
  }

  async insertBillings(rows: NewStudentMonthBillingRow[]) {
    if (rows.length === 0) return [];
    const inserted: Array<typeof studentMonthBillings.$inferSelect> = [];
    const CHUNK_SIZE = 500;
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const batch = await this.db
        .insert(studentMonthBillings)
        .values(chunk)
        .onConflictDoNothing({
          target: [
            studentMonthBillings.studentId,
            studentMonthBillings.groupId,
            studentMonthBillings.yearMonth,
          ],
        })
        .returning();
      inserted.push(...batch);
    }
    return inserted;
  }

  async upsertStoppedMonths(rows: NewStudentMonthBillingRow[]) {
    if (rows.length === 0) return [];
    return this.db
      .insert(studentMonthBillings)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          studentMonthBillings.studentId,
          studentMonthBillings.groupId,
          studentMonthBillings.yearMonth,
        ],
        set: {
          amount: '0.00',
          notes: sql`excluded.notes`,
        },
      })
      .returning();
  }

  async deleteBillings(groupId: string, yearMonth: string, studentIds: string[]) {
    if (studentIds.length === 0) return 0;
    const deleted = await this.db
      .delete(studentMonthBillings)
      .where(
        and(
          eq(studentMonthBillings.groupId, groupId),
          eq(studentMonthBillings.yearMonth, yearMonth),
          inArray(studentMonthBillings.studentId, studentIds),
        ),
      )
      .returning({ id: studentMonthBillings.id });
    return deleted.length;
  }
}
