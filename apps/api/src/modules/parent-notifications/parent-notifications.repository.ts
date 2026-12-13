import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { EnrollmentStatus, SessionStatus, StudentStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  attendance,
  enrollments,
  groups,
  paymentAllocations,
  payments,
  sessions,
  studentMonthlyRecords,
  students,
  systemSettings,
  teachers,
} from '../../database/schemas';
import {
  GatewayStudentMonthAttendanceEntry,
  GatewayStudentMonthGroupBreakdown,
  GatewayStudentMonthPayload,
  GatewayStudentMonthPaymentEntry,
  GatewayStudentSnapshotPayload,
} from './parent-gateway.client';

function resolvePaymentStatus(
  totalDue: number,
  totalPaid: number,
  remaining: number,
): 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT' {
  if (totalDue <= 0.009 && remaining <= 0.009) return 'EXEMPT';
  if (remaining <= 0.009) return 'PAID';
  if (totalPaid > 0.009) return 'PARTIAL';
  return 'UNPAID';
}

@Injectable()
export class ParentNotificationsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getCenterName(): Promise<string> {
    const [row] = await this.db
      .select({ centerName: systemSettings.centerName })
      .from(systemSettings)
      .where(eq(systemSettings.id, 'default'))
      .limit(1);
    return row?.centerName || 'السنتر التعليمي';
  }

  async fetchStudentSnapshots(
    yearMonth: string,
    studentIds?: string[],
  ): Promise<GatewayStudentSnapshotPayload[]> {
    const whereClause =
      studentIds && studentIds.length > 0
        ? inArray(students.id, studentIds)
        : eq(students.status, StudentStatus.ACTIVE);

    const studentRows = await this.db
      .select({
        id: students.id,
        fullName: students.fullName,
        studentCode: students.studentCode,
        gradeLevel: students.gradeLevel,
        guardianPhone: students.guardianPhone,
        phone: students.phone,
        status: students.status,
      })
      .from(students)
      .where(whereClause);

    if (studentRows.length === 0) return [];
    const ids = studentRows.map((s) => s.id);

    // Compute rolling 12-month floor (YYYY-MM) to keep payloads fast & compact
    const [yStr, mStr] = yearMonth.split('-');
    const floorDate = new Date(Number(yStr) || 2026, (Number(mStr) || 1) - 12, 1);
    const minYearMonth = `${floorDate.getFullYear()}-${String(floorDate.getMonth() + 1).padStart(2, '0')}`;

    const [monthlyGroupRows, attendanceRows, paymentRows, enrollmentRows] = await Promise.all([
      this.db
        .select({
          studentId: studentMonthlyRecords.studentId,
          yearMonth: studentMonthlyRecords.yearMonth,
          groupName: groups.name,
          subject: groups.subject,
          teacherName: teachers.fullName,
          presentCount: studentMonthlyRecords.presentCount,
          absentCount: studentMonthlyRecords.absentCount,
          totalSessions: studentMonthlyRecords.eligibleSessions,
          totalDue: studentMonthlyRecords.totalDue,
          totalPaid: studentMonthlyRecords.totalPaid,
          remainingBalance: studentMonthlyRecords.remainingBalance,
        })
        .from(studentMonthlyRecords)
        .innerJoin(groups, eq(studentMonthlyRecords.groupId, groups.id))
        .innerJoin(teachers, eq(groups.primaryTeacherId, teachers.id))
        .where(
          and(
            inArray(studentMonthlyRecords.studentId, ids),
            lte(studentMonthlyRecords.yearMonth, yearMonth),
            sql`${studentMonthlyRecords.yearMonth} >= ${minYearMonth}`,
          ),
        )
        .orderBy(desc(studentMonthlyRecords.yearMonth)),
      this.db
        .select({
          studentId: attendance.studentId,
          yearMonth: sessions.yearMonth,
          sessionDate: sessions.sessionDate,
          startTime: sessions.startTime,
          groupName: groups.name,
          subject: groups.subject,
          teacherName: teachers.fullName,
          status: attendance.status,
          notes: attendance.notes,
        })
        .from(attendance)
        .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
        .innerJoin(groups, eq(sessions.groupId, groups.id))
        .innerJoin(teachers, eq(sessions.teacherId, teachers.id))
        .where(
          and(
            inArray(attendance.studentId, ids),
            ne(sessions.status, SessionStatus.CANCELLED),
            lte(sessions.yearMonth, yearMonth),
            sql`${sessions.yearMonth} >= ${minYearMonth}`,
          ),
        )
        .orderBy(desc(sessions.sessionDate), desc(sessions.startTime)),
      this.db
        .select({
          paymentId: payments.id,
          studentId: payments.studentId,
          yearMonth: payments.yearMonth,
          receiptNumber: payments.receiptNumber,
          paymentDate: payments.paymentDate,
          amount: payments.amount,
          paymentMethod: payments.paymentMethod,
          notes: payments.notes,
          groupName: groups.name,
        })
        .from(payments)
        .leftJoin(paymentAllocations, eq(paymentAllocations.paymentId, payments.id))
        .leftJoin(groups, eq(paymentAllocations.groupId, groups.id))
        .where(
          and(
            inArray(payments.studentId, ids),
            lte(payments.yearMonth, yearMonth),
            sql`${payments.yearMonth} >= ${minYearMonth}`,
            isNull(payments.reversesPaymentId),
            sql`${payments.amount} > 0`,
            sql`NOT EXISTS (SELECT 1 FROM payments rev WHERE rev.reverses_payment_id = ${payments.id})`,
          ),
        )
        .orderBy(desc(payments.paymentDate), desc(payments.createdAt)),
      this.db
        .select({
          studentId: enrollments.studentId,
          groupName: groups.name,
          subject: groups.subject,
          teacherName: teachers.fullName,
        })
        .from(enrollments)
        .innerJoin(groups, eq(enrollments.groupId, groups.id))
        .innerJoin(teachers, eq(groups.primaryTeacherId, teachers.id))
        .where(
          and(
            inArray(enrollments.studentId, ids),
            eq(enrollments.status, EnrollmentStatus.ACTIVE),
          ),
        ),
    ]);

    // Group attendance rows by studentId|yearMonth
    const attendanceByKey = new Map<string, GatewayStudentMonthAttendanceEntry[]>();
    for (const row of attendanceRows) {
      const key = `${row.studentId}|${row.yearMonth}`;
      const list = attendanceByKey.get(key) ?? [];
      list.push({
        sessionDate: String(row.sessionDate),
        startTime: row.startTime || undefined,
        groupName: row.groupName,
        subject: row.subject,
        teacherName: row.teacherName,
        status: row.status,
        notes: row.notes || undefined,
      });
      attendanceByKey.set(key, list);
    }

    // Deduplicate & aggregate payment receipts by paymentId (combining group names if multi-group receipt)
    const paymentsByKey = new Map<string, Map<string, GatewayStudentMonthPaymentEntry & { groupSet: Set<string> }>>();
    for (const row of paymentRows) {
      const key = `${row.studentId}|${row.yearMonth}`;
      let byId = paymentsByKey.get(key);
      if (!byId) {
        byId = new Map();
        paymentsByKey.set(key, byId);
      }
      const existing = byId.get(row.paymentId);
      if (existing) {
        if (row.groupName) existing.groupSet.add(row.groupName);
      } else {
        const groupSet = new Set<string>();
        if (row.groupName) groupSet.add(row.groupName);
        byId.set(row.paymentId, {
          receiptNumber: row.receiptNumber,
          paymentDate: String(row.paymentDate),
          amount: Math.max(0, Number(row.amount ?? 0)),
          paymentMethod: row.paymentMethod,
          notes: row.notes || undefined,
          groupSet,
        });
      }
    }

    // Aggregate monthly group breakdown rows by studentId -> yearMonth
    const monthsMapByStudent = new Map<
      string,
      Map<
        string,
        {
          presentCount: number;
          absentCount: number;
          totalSessions: number;
          totalDue: number;
          totalPaid: number;
          remaining: number;
          groupBreakdown: GatewayStudentMonthGroupBreakdown[];
        }
      >
    >();

    for (const r of monthlyGroupRows) {
      let studentMonths = monthsMapByStudent.get(r.studentId);
      if (!studentMonths) {
        studentMonths = new Map();
        monthsMapByStudent.set(r.studentId, studentMonths);
      }
      let bucket = studentMonths.get(r.yearMonth);
      if (!bucket) {
        bucket = {
          presentCount: 0,
          absentCount: 0,
          totalSessions: 0,
          totalDue: 0,
          totalPaid: 0,
          remaining: 0,
          groupBreakdown: [],
        };
        studentMonths.set(r.yearMonth, bucket);
      }

      const presentCount = Number(r.presentCount ?? 0);
      const absentCount = Number(r.absentCount ?? 0);
      const totalSessions = Number(r.totalSessions ?? 0);
      const totalDue = Math.max(0, Number(r.totalDue ?? 0));
      const totalPaid = Math.max(0, Number(r.totalPaid ?? 0));
      const remaining = Math.max(0, Number(r.remainingBalance ?? 0));

      bucket.presentCount += presentCount;
      bucket.absentCount += absentCount;
      bucket.totalSessions += totalSessions;
      bucket.totalDue += totalDue;
      bucket.totalPaid += totalPaid;
      bucket.remaining += remaining;
      bucket.groupBreakdown.push({
        groupName: r.groupName,
        subject: r.subject,
        teacherName: r.teacherName,
        presentCount,
        absentCount,
        totalSessions,
        totalDue,
        totalPaid,
        remaining,
        paymentStatus: resolvePaymentStatus(totalDue, totalPaid, remaining),
      });
    }

    const groupsByStudent = new Map<
      string,
      Array<{ groupName: string; subject: string; teacherName: string }>
    >();
    for (const enr of enrollmentRows) {
      const list = groupsByStudent.get(enr.studentId) ?? [];
      list.push({
        groupName: enr.groupName,
        subject: enr.subject,
        teacherName: enr.teacherName,
      });
      groupsByStudent.set(enr.studentId, list);
    }

    return studentRows.map((s) => {
      const studentMonths = monthsMapByStudent.get(s.id);
      const history: GatewayStudentMonthPayload[] = [];
      if (studentMonths) {
        const sortedMonths = Array.from(studentMonths.entries()).sort(([a], [b]) =>
          a.localeCompare(b),
        );
        for (const [ym, b] of sortedMonths) {
          const key = `${s.id}|${ym}`;
          const payMap = paymentsByKey.get(key);
          const monthPayments: GatewayStudentMonthPaymentEntry[] = payMap
            ? Array.from(payMap.values()).map(({ groupSet, ...rest }) => ({
                ...rest,
                groupName: groupSet.size > 0 ? Array.from(groupSet).join(' + ') : undefined,
              }))
            : [];
          history.push({
            yearMonth: ym,
            presentCount: b.presentCount,
            absentCount: b.absentCount,
            totalSessions: b.totalSessions,
            totalDue: b.totalDue,
            totalPaid: b.totalPaid,
            remaining: b.remaining,
            paymentStatus: resolvePaymentStatus(b.totalDue, b.totalPaid, b.remaining),
            groupBreakdown: b.groupBreakdown,
            attendanceRecords: attendanceByKey.get(key) ?? [],
            payments: monthPayments,
          });
        }
      }

      const currentMonth =
        history.find((m) => m.yearMonth === yearMonth) ?? history[history.length - 1];
      return {
        centerStudentId: s.id,
        guardianPhone: (s.guardianPhone || s.phone || '').trim(),
        studentName: s.fullName,
        studentCode: s.studentCode,
        gradeLevel: s.gradeLevel,
        status: s.status,
        monthYear: currentMonth?.yearMonth ?? yearMonth,
        monthPresentCount: currentMonth?.presentCount ?? 0,
        monthAbsentCount: currentMonth?.absentCount ?? 0,
        monthTotalSessions: currentMonth?.totalSessions ?? 0,
        monthRemainingBalance: currentMonth?.remaining ?? 0,
        groups: groupsByStudent.get(s.id) ?? [],
        monthsHistory: history,
      };
    });
  }

  async findActiveStudentsInGroup(groupId: string) {
    return this.db
      .select({
        studentId: students.id,
        studentName: students.fullName,
        guardianPhone: students.guardianPhone,
        phone: students.phone,
        groupName: groups.name,
      })
      .from(enrollments)
      .innerJoin(students, eq(enrollments.studentId, students.id))
      .innerJoin(groups, eq(enrollments.groupId, groups.id))
      .where(
        and(
          eq(enrollments.groupId, groupId),
          eq(enrollments.status, EnrollmentStatus.ACTIVE),
          eq(students.status, StudentStatus.ACTIVE),
        ),
      );
  }

  async findStudentsByIds(studentIds: string[]) {
    if (studentIds.length === 0) return [];
    return this.db
      .select({
        id: students.id,
        fullName: students.fullName,
        guardianPhone: students.guardianPhone,
        phone: students.phone,
      })
      .from(students)
      .where(inArray(students.id, studentIds));
  }

  async findOverdueStudentsInMonth(yearMonth: string, groupId?: string) {
    const conditions = [
      eq(studentMonthlyRecords.yearMonth, yearMonth),
      sql`${studentMonthlyRecords.remainingBalance} > 0`,
      eq(students.status, StudentStatus.ACTIVE),
    ];
    if (groupId) {
      conditions.push(eq(studentMonthlyRecords.groupId, groupId));
    }

    return this.db
      .select({
        studentId: students.id,
        studentName: students.fullName,
        guardianPhone: students.guardianPhone,
        phone: students.phone,
        groupId: groups.id,
        groupName: groups.name,
        remainingBalance: studentMonthlyRecords.remainingBalance,
      })
      .from(studentMonthlyRecords)
      .innerJoin(students, eq(studentMonthlyRecords.studentId, students.id))
      .innerJoin(groups, eq(studentMonthlyRecords.groupId, groups.id))
      .where(and(...conditions));
  }
}
