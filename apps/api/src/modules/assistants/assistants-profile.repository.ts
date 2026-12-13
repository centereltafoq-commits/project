import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistantPayouts,
  attendance,
  enrollments,
  groupAssistants,
  groups,
  paymentAllocations,
  payments,
  sessions,
  studentMonthlyRecords,
  teachers,
} from '../../database/schemas';

@Injectable()
export class AssistantsProfileRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async fetchProfileBundle(assistantId: string, yearMonth: string) {
    const activeStudentsSq = sql<number>`(
      SELECT COUNT(*)::int
      FROM ${enrollments} e
      WHERE e.group_id = ${groups.id} AND e.status = 'ACTIVE'
    )`.as('active_students_count');

    const [linkedGroups, allStoredDues, allStoredMonthlyRecords, payouts] = await Promise.all([
      this.db
        .select({
          linkId: groupAssistants.id,
          groupId: groups.id,
          groupCode: groups.groupCode,
          groupName: groups.name,
          subject: groups.subject,
          gradeLevel: groups.gradeLevel,
          teacherName: teachers.fullName,
          monthlySessionsCount: groups.monthlySessionsCount,
          monthlyPrice: groups.monthlyPrice,
          calculatedSessionPrice: groups.calculatedSessionPrice,
          isActive: groups.isActive,
          overrideCalculationMethod: groupAssistants.overrideCalculationMethod,
          overrideRateValue: groupAssistants.overrideRateValue,
          activeStudentsCount: activeStudentsSq,
        })
        .from(groupAssistants)
        .innerJoin(groups, eq(groupAssistants.groupId, groups.id))
        .innerJoin(teachers, eq(groups.primaryTeacherId, teachers.id))
        .where(eq(groupAssistants.assistantId, assistantId)),

      this.db
        .select({
          id: assistantDues.id,
          yearMonth: assistantDues.yearMonth,
          groupId: assistantDues.groupId,
          groupName: groups.name,
          calculationMethod: assistantDues.calculationMethod,
          sessionsCount: assistantDues.sessionsCount,
          studentsCount: assistantDues.studentsCount,
          amount: assistantDues.amount,
          calculationBreakdown: assistantDues.calculationBreakdown,
          isLocked: assistantDues.isLocked,
        })
        .from(assistantDues)
        .leftJoin(groups, eq(assistantDues.groupId, groups.id))
        .where(eq(assistantDues.assistantId, assistantId)),

      this.db
        .select()
        .from(assistantMonthlyRecords)
        .where(eq(assistantMonthlyRecords.assistantId, assistantId)),

      this.db
        .select()
        .from(assistantPayouts)
        .where(eq(assistantPayouts.assistantId, assistantId))
        .orderBy(desc(assistantPayouts.payoutDate), desc(assistantPayouts.createdAt)),
    ]);

    const groupIds = linkedGroups.map((g) => g.groupId);
    const [
      allSessionCounts,
      allAttendanceCounts,
      allGroupCollectedRevenue,
      allGroupPaidStudents,
      allGroupEnrolledStudents,
      allCenterPaidStudents,
      allCenterEnrolledStudents,
      allCenterAttendances,
    ] =
      groupIds.length > 0
        ? await Promise.all([
            (() => {
              const isExecutedSessionSql = sql`${sessions.status} != 'CANCELLED' AND (${sessions.status} = 'COMPLETED' OR EXISTS (SELECT 1 FROM ${attendance} a WHERE a.session_id = ${sessions.id}))`;
              return this.db
                .select({
                  groupId: sessions.groupId,
                  yearMonth: sessions.yearMonth,
                  executedCount: sql<number>`COUNT(*) FILTER (WHERE ${isExecutedSessionSql})::int`,
                  executedMinutes: sql<number>`COALESCE(SUM(
                    EXTRACT(EPOCH FROM (${sessions.endTime}::time - ${sessions.startTime}::time)) / 60
                  ) FILTER (WHERE ${isExecutedSessionSql}), 0)::float`,
                })
                .from(sessions)
                .where(inArray(sessions.groupId, groupIds))
                .groupBy(sessions.groupId, sessions.yearMonth);
            })(),
            this.db
              .select({
                groupId: sessions.groupId,
                yearMonth: sessions.yearMonth,
                presentEntries: sql<number>`COUNT(*) FILTER (WHERE ${attendance.status} = 'PRESENT')::int`,
              })
              .from(attendance)
              .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
              .where(and(inArray(sessions.groupId, groupIds), ne(sessions.status, 'CANCELLED')))
              .groupBy(sessions.groupId, sessions.yearMonth),
            this.db
              .select({
                groupId: paymentAllocations.groupId,
                yearMonth: paymentAllocations.yearMonth,
                collectedSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
              })
              .from(paymentAllocations)
              .where(inArray(paymentAllocations.groupId, groupIds))
              .groupBy(paymentAllocations.groupId, paymentAllocations.yearMonth),
            (() => {
              const paidPerStudentGroupSq = this.db
                .select({
                  groupId: paymentAllocations.groupId,
                  yearMonth: paymentAllocations.yearMonth,
                  studentId: payments.studentId,
                })
                .from(paymentAllocations)
                .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
                .where(inArray(paymentAllocations.groupId, groupIds))
                .groupBy(
                  paymentAllocations.groupId,
                  paymentAllocations.yearMonth,
                  payments.studentId,
                )
                .having(sql`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0) > 0`)
                .as('paid_per_student_group');

              return this.db
                .select({
                  groupId: paidPerStudentGroupSq.groupId,
                  yearMonth: paidPerStudentGroupSq.yearMonth,
                  paidStudentsCount: sql<number>`COUNT(*)::int`,
                })
                .from(paidPerStudentGroupSq)
                .groupBy(paidPerStudentGroupSq.groupId, paidPerStudentGroupSq.yearMonth);
            })(),
            this.db
              .select({
                groupId: studentMonthlyRecords.groupId,
                yearMonth: studentMonthlyRecords.yearMonth,
                enrolledStudentsCount: sql<number>`COUNT(*) FILTER (WHERE ${studentMonthlyRecords.totalDue} > 0 OR ${studentMonthlyRecords.totalPaid} > 0 OR ${studentMonthlyRecords.presentCount} > 0)::int`,
              })
              .from(studentMonthlyRecords)
              .where(inArray(studentMonthlyRecords.groupId, groupIds))
              .groupBy(studentMonthlyRecords.groupId, studentMonthlyRecords.yearMonth),
            Promise.resolve([] as Array<{ yearMonth: string; paidStudentsCount: number }>),
            Promise.resolve([] as Array<{ yearMonth: string; enrolledStudentsCount: number }>),
            Promise.resolve([] as Array<{ yearMonth: string; presentEntries: number }>),
          ])
        : await Promise.all([
            Promise.resolve([] as Array<{ groupId: string; yearMonth: string; executedCount: number; executedMinutes: number }>),
            Promise.resolve([] as Array<{ groupId: string; yearMonth: string; presentEntries: number }>),
            Promise.resolve([] as Array<{ groupId: string; yearMonth: string; collectedSum: string }>),
            Promise.resolve([] as Array<{ groupId: string; yearMonth: string; paidStudentsCount: number }>),
            Promise.resolve([] as Array<{ groupId: string; yearMonth: string; enrolledStudentsCount: number }>),
            (() => {
              const centerPaidSq = this.db
                .select({
                  groupId: paymentAllocations.groupId,
                  yearMonth: paymentAllocations.yearMonth,
                  studentId: payments.studentId,
                })
                .from(paymentAllocations)
                .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
                .groupBy(
                  paymentAllocations.groupId,
                  paymentAllocations.yearMonth,
                  payments.studentId,
                )
                .having(sql`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0) > 0`)
                .as('center_paid_student_group');

              return this.db
                .select({
                  yearMonth: centerPaidSq.yearMonth,
                  paidStudentsCount: sql<number>`COUNT(*)::int`,
                })
                .from(centerPaidSq)
                .groupBy(centerPaidSq.yearMonth);
            })(),
            this.db
              .select({
                yearMonth: studentMonthlyRecords.yearMonth,
                enrolledStudentsCount: sql<number>`COUNT(*) FILTER (WHERE ${studentMonthlyRecords.totalDue} > 0 OR ${studentMonthlyRecords.totalPaid} > 0 OR ${studentMonthlyRecords.presentCount} > 0)::int`,
              })
              .from(studentMonthlyRecords)
              .groupBy(studentMonthlyRecords.yearMonth),
            this.db
              .select({
                yearMonth: sessions.yearMonth,
                presentEntries: sql<number>`COUNT(*) FILTER (WHERE ${attendance.status} = 'PRESENT' AND ${sessions.status} != 'CANCELLED')::int`,
              })
              .from(attendance)
              .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
              .groupBy(sessions.yearMonth),
          ]);

    const storedDues = allStoredDues.filter((d) => d.yearMonth === yearMonth);
    const storedMonthlyRecord =
      allStoredMonthlyRecords.find((r) => r.yearMonth === yearMonth) ?? null;
    const sessionCounts = allSessionCounts.filter((s) => s.yearMonth === yearMonth);
    const attendanceCounts = allAttendanceCounts.filter((a) => a.yearMonth === yearMonth);
    const groupCollectedRevenue = allGroupCollectedRevenue.filter(
      (r) => r.yearMonth === yearMonth,
    );
    const groupPaidStudents = allGroupPaidStudents.filter((r) => r.yearMonth === yearMonth);
    const groupEnrolledStudents = allGroupEnrolledStudents.filter((r) => r.yearMonth === yearMonth);
    const centerPaidStudentsCount =
      allCenterPaidStudents.find((r) => r.yearMonth === yearMonth)?.paidStudentsCount ?? 0;
    const centerEnrolledStudentsCount =
      allCenterEnrolledStudents.find((r) => r.yearMonth === yearMonth)?.enrolledStudentsCount ?? 0;
    const centerAttendancesCount =
      allCenterAttendances.find((r) => r.yearMonth === yearMonth)?.presentEntries ?? 0;

    return {
      linkedGroups,
      storedDues,
      storedMonthlyRecord,
      payouts,
      sessionCounts,
      attendanceCounts,
      groupCollectedRevenue,
      groupPaidStudents,
      groupEnrolledStudents,
      centerPaidStudentsCount,
      centerEnrolledStudentsCount,
      centerAttendancesCount,
      allStoredDues,
      allStoredMonthlyRecords,
      allSessionCounts,
      allAttendanceCounts,
      allGroupCollectedRevenue,
      allGroupPaidStudents,
      allGroupEnrolledStudents,
      allCenterPaidStudents,
      allCenterEnrolledStudents,
      allCenterAttendances,
    };
  }
}
