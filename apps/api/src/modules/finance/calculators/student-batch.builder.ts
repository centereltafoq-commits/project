import {
  AttendanceStatus,
  EnrollmentStatus,
  FullMonthAbsencePolicy,
  SessionStatus,
} from '@edu-center/shared';
import { calculateStudentMonthlyBilling } from './student-billing.calculator';
import { MonthlySettlementSnapshot } from '../repositories/monthly-settlement-read.repository';
import { NewStudentMonthlyRow } from '../repositories/monthly-settlement-write.repository';
import { parseMoney, roundMoney, toMoneyString } from '../utils/money.util';

export interface StudentBatchBuildResult {
  studentRows: NewStudentMonthlyRow[];
  executedSessionsByGroup: Map<string, MonthlySettlementSnapshot['monthSessions']>;
  groupAttendancesCount: Map<string, number>;
  groupRevenueMap: Map<string, number>;
  groupBilledStudentsMap: Map<string, number>;
  groupEnrolledStudentsMap: Map<string, number>;
}

export function buildStudentSettlementBatch(
  yearMonth: string,
  snap: MonthlySettlementSnapshot,
): StudentBatchBuildResult {
  const policyByGroup = new Map(snap.allPolicies.map((p) => [p.groupId, p]));
  const groupById = new Map(snap.allGroups.map((g) => [g.id, g]));
  const sessionIdsWithAttendance = new Set(
    snap.sessionAttendances.map((a) => a.sessionId),
  );
  const sessionById = new Map(snap.monthSessions.map((s) => [s.id, s]));

  const executedSessionsByGroup = new Map<
    string,
    MonthlySettlementSnapshot['monthSessions']
  >();
  for (const s of snap.monthSessions) {
    if (s.status === SessionStatus.CANCELLED) continue;
    if (s.status === SessionStatus.COMPLETED || sessionIdsWithAttendance.has(s.id)) {
      const list = executedSessionsByGroup.get(s.groupId) ?? [];
      list.push(s);
      executedSessionsByGroup.set(s.groupId, list);
    }
  }

  const attendancesByStudent = new Map<
    string,
    MonthlySettlementSnapshot['sessionAttendances']
  >();
  const groupAttendancesCount = new Map<string, number>();
  for (const att of snap.sessionAttendances) {
    const list = attendancesByStudent.get(att.studentId) ?? [];
    list.push(att);
    attendancesByStudent.set(att.studentId, list);

    if (att.status === AttendanceStatus.PRESENT) {
      const sess = sessionById.get(att.sessionId);
      if (sess && sess.status !== SessionStatus.CANCELLED) {
        groupAttendancesCount.set(
          sess.groupId,
          (groupAttendancesCount.get(sess.groupId) ?? 0) + 1,
        );
      }
    }
  }

  const paidByStudentGroup = new Map(
    snap.allocationsAgg.map((a) => [`${a.studentId}:${a.groupId}`, parseMoney(a.paidSum)]),
  );
  const existingStudentMap = new Map(
    snap.existingStudentRecords.map((r) => [`${r.studentId}:${r.groupId}`, r]),
  );
  const explicitBillingMap = new Map(
    (snap.monthExplicitBillings ?? []).map((b) => [
      `${b.studentId}:${b.groupId}`,
      parseMoney(b.amount),
    ]),
  );

  const uniqueEnrollments = new Map<
    string,
    MonthlySettlementSnapshot['monthEnrollments'][number]
  >();
  for (const enr of snap.monthEnrollments) {
    const key = `${enr.studentId}:${enr.groupId}`;
    const prev = uniqueEnrollments.get(key);
    // Prefer active/completed enrollment over a cancelled/paused one for the same student & group
    if (
      !prev ||
      prev.status === EnrollmentStatus.CANCELLED ||
      prev.status === EnrollmentStatus.PAUSED
    ) {
      uniqueEnrollments.set(key, enr);
    }
  }

  const studentRows: NewStudentMonthlyRow[] = [];
  const groupRevenueMap = new Map<string, number>();
  const groupBilledStudentsMap = new Map<string, number>();
  const groupEnrolledStudentsMap = new Map<string, number>();

  for (const [key, enr] of uniqueEnrollments) {
    const existing = existingStudentMap.get(key);
    const policy = policyByGroup.get(enr.groupId);
    const group = groupById.get(enr.groupId);
    const currentPaid = Math.max(
      paidByStudentGroup.get(key) ?? 0,
      existing ? parseMoney(existing.totalPaid) : 0,
    );

    const effectiveMonthlyPrice =
      group && parseMoney(group.monthlyPrice) > 0
        ? parseMoney(group.monthlyPrice)
        : parseMoney(enr.agreedMonthlyPrice);
    const effectiveSessionsCount =
      group && group.monthlySessionsCount > 0
        ? group.monthlySessionsCount
        : enr.agreedSessionsCount;
    const effectiveSessionPrice =
      group && parseMoney(group.calculatedSessionPrice) > 0
        ? parseMoney(group.calculatedSessionPrice)
        : parseMoney(enr.agreedSessionPrice);

    const calc = calculateStudentMonthlyBilling({
      yearMonth,
      enrollment: {
        startDate: enr.startDate,
        endDate: enr.endDate,
        status: enr.status,
        agreedMonthlyPrice: effectiveMonthlyPrice,
        agreedSessionsCount: effectiveSessionsCount,
        agreedSessionPrice: effectiveSessionPrice,
      },
      policy: {
        fullMonthAbsencePolicy:
          policy?.fullMonthAbsencePolicy ?? FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: parseMoney(policy?.fullAbsenceFixedFee),
        chargeExcusedAbsence: policy?.chargeExcusedAbsence ?? false,
      },
      sessions: executedSessionsByGroup.get(enr.groupId) ?? [],
      attendances: attendancesByStudent.get(enr.studentId) ?? [],
      currentTotalPaid: currentPaid,
      explicitBillingAmount: explicitBillingMap.get(key) ?? null,
      existingRecord: existing
        ? {
            isClosed: existing.isClosed,
            totalGroupSessions: existing.totalGroupSessions,
            eligibleSessions: existing.eligibleSessions,
            presentCount: existing.presentCount,
            absentCount: existing.absentCount,
            excusedCount: existing.excusedCount,
            sessionPriceSnapshot: parseMoney(existing.sessionPriceSnapshot),
            totalDue: parseMoney(existing.totalDue),
            totalPaid: parseMoney(existing.totalPaid),
          }
        : null,
    });

    const isExitedForMonth =
      (enr.status === EnrollmentStatus.CANCELLED || enr.status === EnrollmentStatus.PAUSED) &&
      !calc.isClosed &&
      calc.totalDue <= 0;

    if (isExitedForMonth) {
      // Exited/paused in this month: monthly charge is removed; clear any existing open due row
      // Still include any actual collected payments in group revenue so cash is accounted for
      if (calc.totalPaid > 0) {
        groupRevenueMap.set(
          enr.groupId,
          roundMoney((groupRevenueMap.get(enr.groupId) ?? 0) + calc.totalPaid),
        );
        groupBilledStudentsMap.set(
          enr.groupId,
          (groupBilledStudentsMap.get(enr.groupId) ?? 0) + 1,
        );
      }
      if (existing || currentPaid > 0) {
        studentRows.push({
          studentId: enr.studentId,
          groupId: enr.groupId,
          yearMonth,
          totalGroupSessions: calc.totalGroupSessions,
          eligibleSessions: calc.eligibleSessions,
          presentCount: calc.presentCount,
          absentCount: calc.absentCount,
          excusedCount: calc.excusedCount,
          makeupAttendedCount: 0,
          sessionPriceSnapshot: toMoneyString(calc.sessionPriceSnapshot),
          extraMakeupFees: '0.00',
          totalDue: '0.00',
          totalPaid: toMoneyString(calc.totalPaid),
          remainingBalance: '0.00',
          isClosed: false,
        });
      }
      continue;
    }

    if (
      (enr.status !== EnrollmentStatus.CANCELLED && enr.status !== EnrollmentStatus.PAUSED) ||
      calc.attendedCount > 0 ||
      calc.totalDue > 0
    ) {
      groupEnrolledStudentsMap.set(
        enr.groupId,
        (groupEnrolledStudentsMap.get(enr.groupId) ?? 0) + 1,
      );
    }

    // Teacher & center revenue split is based strictly on ACTUAL COLLECTED payments (totalPaid)
    if (calc.totalPaid > 0) {
      groupRevenueMap.set(
        enr.groupId,
        roundMoney((groupRevenueMap.get(enr.groupId) ?? 0) + calc.totalPaid),
      );
      groupBilledStudentsMap.set(
        enr.groupId,
        (groupBilledStudentsMap.get(enr.groupId) ?? 0) + 1,
      );
    }

    if (!calc.isClosed) {
      studentRows.push({
        studentId: enr.studentId,
        groupId: enr.groupId,
        yearMonth,
        totalGroupSessions: calc.totalGroupSessions,
        eligibleSessions: calc.eligibleSessions,
        presentCount: calc.presentCount,
        absentCount: calc.absentCount,
        excusedCount: calc.excusedCount,
        makeupAttendedCount: 0,
        sessionPriceSnapshot: toMoneyString(calc.sessionPriceSnapshot),
        extraMakeupFees: '0.00',
        totalDue: toMoneyString(calc.totalDue),
        totalPaid: toMoneyString(calc.totalPaid),
        remainingBalance: toMoneyString(calc.remainingBalance),
        isClosed: false,
      });
    }
  }

  for (const existing of snap.existingStudentRecords) {
    const key = `${existing.studentId}:${existing.groupId}`;
    if (existing.isClosed || uniqueEnrollments.has(key)) continue;

    const currentPaid = Math.max(
      paidByStudentGroup.get(key) ?? 0,
      parseMoney(existing.totalPaid),
    );
    if (currentPaid > 0) {
      groupRevenueMap.set(
        existing.groupId,
        roundMoney((groupRevenueMap.get(existing.groupId) ?? 0) + currentPaid),
      );
      groupBilledStudentsMap.set(
        existing.groupId,
        (groupBilledStudentsMap.get(existing.groupId) ?? 0) + 1,
      );
    }
    studentRows.push({
      studentId: existing.studentId,
      groupId: existing.groupId,
      yearMonth,
      totalGroupSessions: 0,
      eligibleSessions: 0,
      presentCount: 0,
      absentCount: 0,
      excusedCount: 0,
      makeupAttendedCount: 0,
      sessionPriceSnapshot: '0.00',
      extraMakeupFees: '0.00',
      totalDue: '0.00',
      totalPaid: toMoneyString(currentPaid),
      remainingBalance: '0.00',
      isClosed: false,
    });
  }

  return {
    studentRows,
    executedSessionsByGroup,
    groupAttendancesCount,
    groupRevenueMap,
    groupBilledStudentsMap,
    groupEnrolledStudentsMap,
  };
}
