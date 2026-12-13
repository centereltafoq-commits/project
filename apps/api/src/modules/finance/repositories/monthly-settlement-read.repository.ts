import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistantPayouts,
  assistants,
  attendance,
  enrollments,
  financialPolicies,
  groupAssistants,
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  payments,
  sessions,
  studentMonthBillings,
  studentMonthlyRecords,
  systemSettings,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import { PartialPaymentSplitPriority } from '@edu-center/shared';
import { getMonthDateBounds } from '../utils/money.util';
import {
  FinanceTransaction,
  runQueriesInParallel,
  runQueriesSequentially,
} from './finance-month-lock.util';

type Snapshot = Awaited<ReturnType<MonthlySettlementReadRepository['fetchMonthSettlementSnapshot']>>;
export type MonthlySettlementSnapshot = Omit<Snapshot, 'staffPaymentRows' | 'monthGroupPricings'> &
  Partial<Pick<Snapshot, 'staffPaymentRows' | 'monthGroupPricings'>>;

@Injectable()
export class MonthlySettlementReadRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async fetchMonthSettlementSnapshot(yearMonth: string, tx?: FinanceTransaction) {
    const { monthStart, monthEnd } = getMonthDateBounds(yearMonth);
    const executor = tx ?? this.db;

    const snapshotQueries = [
      () => executor.select().from(groups),
      () => executor.select().from(financialPolicies),
      () => executor.select().from(groupAssistants),
      () => executor
        .select()
        .from(enrollments)
        .where(
          and(
            lte(enrollments.startDate, monthEnd),
            or(isNull(enrollments.endDate), gte(enrollments.endDate, monthStart)),
          ),
        ),
      () => executor.select().from(sessions).where(eq(sessions.yearMonth, yearMonth)),
      () => executor.select().from(assistants).where(eq(assistants.status, 'ACTIVE')),
      () => executor
        .select()
        .from(studentMonthlyRecords)
        .where(eq(studentMonthlyRecords.yearMonth, yearMonth)),
      () => executor
        .select()
        .from(studentMonthBillings)
        .where(eq(studentMonthBillings.yearMonth, yearMonth)),
      () => executor.select().from(teacherDues).where(eq(teacherDues.yearMonth, yearMonth)),
      () => executor
        .select()
        .from(teacherMonthlyRecords)
        .where(eq(teacherMonthlyRecords.yearMonth, yearMonth)),
      () => executor.select().from(assistantDues).where(eq(assistantDues.yearMonth, yearMonth)),
      () => executor
        .select()
        .from(assistantMonthlyRecords)
        .where(eq(assistantMonthlyRecords.yearMonth, yearMonth)),
      () => executor
        .select({
          studentId: payments.studentId,
          groupId: paymentAllocations.groupId,
          paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .where(eq(paymentAllocations.yearMonth, yearMonth))
        .groupBy(payments.studentId, paymentAllocations.groupId),
      () => executor
        .select({
          teacherId: teacherPayouts.teacherId,
          paidSum: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)`,
        })
        .from(teacherPayouts)
        .where(eq(teacherPayouts.yearMonth, yearMonth))
        .groupBy(teacherPayouts.teacherId),
      () => executor
        .select({
          assistantId: assistantPayouts.assistantId,
          paidSum: sql<string>`COALESCE(SUM(${assistantPayouts.amount}), 0)`,
        })
        .from(assistantPayouts)
        .where(eq(assistantPayouts.yearMonth, yearMonth))
        .groupBy(assistantPayouts.assistantId),
      () => executor
        .select({
          groupId: paymentAllocations.groupId,
          teacherId: paymentAllocations.teacherId,
          studentId: payments.studentId,
          sessionRate: paymentAllocations.sessionRate,
          gross: sql<string>`SUM(${paymentAllocations.allocatedAmount})`,
          teacherAmount: sql<string>`COALESCE(SUM(${paymentAllocations.teacherAmount}), 0)`,
          unpricedGross: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}) FILTER (
            WHERE ${paymentAllocations.teacherAmount} IS NULL
          ), 0)`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .where(eq(paymentAllocations.yearMonth, yearMonth))
        .groupBy(
          paymentAllocations.groupId, paymentAllocations.teacherId,
          payments.studentId, paymentAllocations.sessionRate,
        )
        .having(
          sql`SUM(${paymentAllocations.allocatedAmount}) <> 0 OR COALESCE(SUM(${paymentAllocations.teacherAmount}), 0) <> 0`,
        ),
      () => executor
        .select({
          partialPaymentSplitPriority: systemSettings.partialPaymentSplitPriority,
        })
        .from(systemSettings)
        .where(eq(systemSettings.id, 'default'))
        .limit(1),
      () => executor
        .select()
        .from(groupMonthlyPricings)
        .where(eq(groupMonthlyPricings.yearMonth, yearMonth)),
    ] as const;
    const [
      allGroups,
      allPolicies,
      allGroupAssistants,
      monthEnrollments,
      monthSessions,
      activeAssistants,
      existingStudentRecords,
      monthExplicitBillings,
      existingTeacherDues,
      existingTeacherRecords,
      existingAssistantDues,
      existingAssistantRecords,
      allocationsAgg,
      teacherPayoutsAgg,
      assistantPayoutsAgg,
      staffPaymentRows,
      settingsRows,
      monthGroupPricings,
    ] = tx
      ? await runQueriesSequentially(snapshotQueries)
      : await runQueriesInParallel(snapshotQueries);

    const existingEnrollmentKeys = new Set(
      monthEnrollments.map((e) => `${e.studentId}:${e.groupId}`),
    );
    const missingExplicitStudentIds = Array.from(
      new Set(
        monthExplicitBillings
          .filter((b) => !existingEnrollmentKeys.has(`${b.studentId}:${b.groupId}`))
          .map((b) => b.studentId),
      ),
    );

    const extraExplicitEnrollments =
      missingExplicitStudentIds.length > 0
        ? await executor
            .select()
            .from(enrollments)
            .where(inArray(enrollments.studentId, missingExplicitStudentIds))
        : [];

    const explicitKeySet = new Set(
      monthExplicitBillings.map((b) => `${b.studentId}:${b.groupId}`),
    );
    const mergedEnrollments = [
      ...monthEnrollments,
      ...extraExplicitEnrollments.filter(
        (e) =>
          explicitKeySet.has(`${e.studentId}:${e.groupId}`) &&
          !existingEnrollmentKeys.has(`${e.studentId}:${e.groupId}`),
      ),
    ];

    const sessionIds = monthSessions.map((s) => s.id);
    const sessionAttendances =
      sessionIds.length > 0
        ? await executor
            .select()
            .from(attendance)
            .where(inArray(attendance.sessionId, sessionIds))
        : [];

    return {
      allGroups,
      allPolicies,
      allGroupAssistants,
      monthEnrollments: mergedEnrollments,
      monthSessions,
      sessionAttendances,
      activeAssistants,
      existingStudentRecords,
      monthExplicitBillings,
      existingTeacherDues,
      existingTeacherRecords,
      existingAssistantDues,
      existingAssistantRecords,
      allocationsAgg,
      teacherPayoutsAgg,
      assistantPayoutsAgg,
      staffPaymentRows,
      monthGroupPricings,
      partialPaymentSplitPriority:
        settingsRows?.[0]?.partialPaymentSplitPriority ??
        PartialPaymentSplitPriority.CENTER_FIRST,
    };
  }
}
