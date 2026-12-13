import {
  AttendanceStatus,
  EnrollmentStatus,
  FullMonthAbsencePolicy,
  SessionStatus,
} from '@edu-center/shared';
import { getAccountingDate, roundMoney } from '../utils/money.util';

export interface StudentBillingEnrollmentInput {
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD
  status?: EnrollmentStatus | string;
  agreedMonthlyPrice: number;
  agreedSessionsCount: number;
  agreedSessionPrice?: number;
}

export interface StudentBillingPolicyInput {
  fullMonthAbsencePolicy: FullMonthAbsencePolicy | string;
  fullAbsenceFixedFee: number;
  chargeExcusedAbsence: boolean;
}

export interface GroupSessionBillingInput {
  id: string;
  sessionDate: string; // YYYY-MM-DD
  status?: SessionStatus | string;
}

export interface StudentAttendanceBillingInput {
  sessionId: string;
  status: AttendanceStatus | string;
}

export interface ExistingStudentMonthlySnapshot {
  isClosed: boolean;
  totalGroupSessions: number;
  eligibleSessions: number;
  presentCount: number;
  absentCount: number;
  excusedCount: number;
  sessionPriceSnapshot: number;
  totalDue: number;
  totalPaid: number;
}

export interface CalculateStudentBillingParams {
  yearMonth?: string;
  enrollment: StudentBillingEnrollmentInput;
  policy: StudentBillingPolicyInput;
  sessions: GroupSessionBillingInput[];
  attendances: StudentAttendanceBillingInput[];
  currentTotalPaid?: number;
  existingRecord?: ExistingStudentMonthlySnapshot | null;
  explicitBillingAmount?: number | null;
  isFinalizing?: boolean;
}

export interface StudentMonthlyBillingResult {
  totalGroupSessions: number;
  eligibleSessions: number;
  presentCount: number;
  absentCount: number;
  excusedCount: number;
  attendedCount: number;
  billableSessionsCount: number;
  sessionPriceSnapshot: number;
  totalDue: number;
  totalPaid: number;
  remainingBalance: number;
  isFullMonthAbsenceApplied: boolean;
  isClosed: boolean;
}

export function calculateStudentMonthlyBilling(
  params: CalculateStudentBillingParams,
): StudentMonthlyBillingResult {
  const {
    yearMonth,
    enrollment,
    policy,
    sessions,
    attendances,
    currentTotalPaid,
    existingRecord,
    explicitBillingAmount,
    isFinalizing = false,
  } = params;

  // Historical Immutability Rule: NEVER overwrite closed month snapshots or totalDue
  if (existingRecord?.isClosed) {
    const lockedSessionPrice = roundMoney(existingRecord.sessionPriceSnapshot);
    const lockedTotalDue = roundMoney(existingRecord.totalDue);
    const totalPaid = roundMoney(currentTotalPaid ?? existingRecord.totalPaid);
    const attendedCount = existingRecord.presentCount;
    const isFullMonthAbsence = attendedCount === 0 && lockedTotalDue > 0;

    return {
      totalGroupSessions: existingRecord.totalGroupSessions,
      eligibleSessions: existingRecord.eligibleSessions,
      presentCount: existingRecord.presentCount,
      absentCount: existingRecord.absentCount,
      excusedCount: existingRecord.excusedCount,
      attendedCount,
      billableSessionsCount:
        attendedCount + (policy.chargeExcusedAbsence ? existingRecord.excusedCount : 0),
      sessionPriceSnapshot: lockedSessionPrice,
      totalDue: lockedTotalDue,
      totalPaid,
      remainingBalance: roundMoney(Math.max(0, lockedTotalDue - totalPaid)),
      isFullMonthAbsenceApplied: isFullMonthAbsence,
      isClosed: true,
    };
  }

  const activeSessions = sessions.filter((s) => s.status !== SessionStatus.CANCELLED);
  const totalGroupSessions = activeSessions.length;

  // Mid-month rule: only sessions on/after enrollment.startDate (and <= endDate if set)
  const eligibleSessionList = activeSessions.filter(
    (s) =>
      s.sessionDate >= enrollment.startDate &&
      (!enrollment.endDate || s.sessionDate <= enrollment.endDate),
  );
  const eligibleSessions = eligibleSessionList.length;

  const attendanceMap = new Map<string, string>();
  for (const record of attendances) {
    attendanceMap.set(record.sessionId, record.status);
  }

  let presentCount = 0;
  let absentCount = 0;
  let excusedCount = 0;

  for (const session of eligibleSessionList) {
    const status = attendanceMap.get(session.id);
    if (status === AttendanceStatus.PRESENT) presentCount += 1;
    else if (status === AttendanceStatus.EXCUSED) excusedCount += 1;
    else if (status === AttendanceStatus.ABSENT) absentCount += 1;
  }

  const hasExplicitOverride =
    explicitBillingAmount !== undefined && explicitBillingAmount !== null;
  const isExplicitlyStopped = hasExplicitOverride && roundMoney(explicitBillingAmount!) <= 0;
  const hasExplicitMonthBilling = hasExplicitOverride && roundMoney(explicitBillingAmount!) > 0;

  const sessionPriceSnapshot = hasExplicitMonthBilling
    ? enrollment.agreedSessionsCount > 0
      ? roundMoney(explicitBillingAmount! / enrollment.agreedSessionsCount)
      : 0
    : enrollment.agreedSessionPrice !== undefined && enrollment.agreedSessionPrice > 0
      ? roundMoney(enrollment.agreedSessionPrice)
      : enrollment.agreedSessionsCount > 0
        ? roundMoney(enrollment.agreedMonthlyPrice / enrollment.agreedSessionsCount)
        : 0;

  // Academic attendance metrics stay independent from financial billing
  const attendedCount = presentCount;

  // Determine the month under evaluation (YYYY-MM)
  const targetYm =
    yearMonth ??
    activeSessions[0]?.sessionDate?.slice(0, 7) ??
    enrollment.startDate.slice(0, 7);

  const startYm = enrollment.startDate.slice(0, 7);
  const endYm = enrollment.endDate ? enrollment.endDate.slice(0, 7) : null;
  const isInMonthWindow = startYm <= targetYm && (!endYm || endYm >= targetYm);

  // If student exited/paused during `targetYm` (or has an exited status without endDate), waive `targetYm` fees.
  // If they exited in a LATER month (endYm > targetYm), earlier months like month 11 remain due.
  const isExitedStatus =
    enrollment.status === EnrollmentStatus.CANCELLED ||
    enrollment.status === EnrollmentStatus.PAUSED;
  const isExitedInTargetMonth = isExitedStatus && (!endYm || endYm <= targetYm);

  const isBillableForMonth = isExplicitlyStopped
    ? false
    : hasExplicitMonthBilling || (isInMonthWindow && !isExitedInTargetMonth);

  const monthlyFee = roundMoney(
    hasExplicitMonthBilling ? explicitBillingAmount! : enrollment.agreedMonthlyPrice,
  );
  const chargeableAttendance = presentCount + (policy.chargeExcusedAbsence ? excusedCount : 0);
  // Keep advance billing until the expected sessions have happened and attendance is complete.
  const expectedSessions = Math.max(1, enrollment.agreedSessionsCount);
  const attendancePeriodEnded = isFinalizing || targetYm < getAccountingDate().slice(0, 7);
  const totalPaid = roundMoney(currentTotalPaid ?? existingRecord?.totalPaid ?? 0);
  const isFullMonthAbsenceApplied =
    isBillableForMonth && !hasExplicitOverride && totalPaid <= 0.009 &&
    eligibleSessions > 0 && (attendancePeriodEnded || eligibleSessions >= expectedSessions) &&
    presentCount + absentCount + excusedCount === eligibleSessions &&
    chargeableAttendance === 0 &&
    policy.fullMonthAbsencePolicy !== FullMonthAbsencePolicy.CHARGE_FULL_SUBSCRIPTION;
  const billableSessionsCount = isBillableForMonth && !isFullMonthAbsenceApplied
    ? Math.max(eligibleSessions, enrollment.agreedSessionsCount)
    : 0;

  let totalDue = isBillableForMonth ? monthlyFee : 0;
  if (isFullMonthAbsenceApplied) {
    totalDue = policy.fullMonthAbsencePolicy === FullMonthAbsencePolicy.CHARGE_FIXED_RESERVATION_FEE
      ? roundMoney(Math.min(monthlyFee, policy.fullAbsenceFixedFee))
      : 0;
  }
  const remainingBalance = roundMoney(Math.max(0, totalDue - totalPaid));

  return {
    totalGroupSessions,
    eligibleSessions,
    presentCount,
    absentCount,
    excusedCount,
    attendedCount,
    billableSessionsCount,
    sessionPriceSnapshot,
    totalDue,
    totalPaid,
    remainingBalance,
    isFullMonthAbsenceApplied,
    isClosed: false,
  };
}
