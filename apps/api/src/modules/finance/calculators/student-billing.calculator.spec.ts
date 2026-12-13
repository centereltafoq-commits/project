import { describe, expect, it } from 'vitest';
import {
  AttendanceStatus,
  EnrollmentStatus,
  FullMonthAbsencePolicy,
  SessionStatus,
} from '@edu-center/shared';
import { calculateStudentMonthlyBilling } from './student-billing.calculator';

const TEN_SESSIONS = Array.from({ length: 10 }, (_, idx) => ({
  id: `s-${idx + 1}`,
  sessionDate: `2026-10-${String((idx + 1) * 3).padStart(2, '0')}`,
  status: SessionStatus.COMPLETED,
}));

describe('calculateStudentMonthlyBilling', () => {
  it('bills full monthly fee immediately upon active enrollment even with zero sessions or zero attendance', () => {
    const result = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment: {
        startDate: '2026-11-19',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 100,
        agreedSessionsCount: 4,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
    });

    expect(result.presentCount).toBe(0);
    expect(result.eligibleSessions).toBe(0);
    expect(result.totalDue).toBe(100);
    expect(result.remainingBalance).toBe(100);
  });

  it('decouples monthly fee from attendance/absence status while still tracking academic counts accurately', () => {
    const result = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-10-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 180,
        agreedSessionsCount: 10,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: TEN_SESSIONS,
      attendances: [
        { sessionId: 's-1', status: AttendanceStatus.PRESENT },
        { sessionId: 's-2', status: AttendanceStatus.PRESENT },
        { sessionId: 's-3', status: AttendanceStatus.PRESENT },
        { sessionId: 's-4', status: AttendanceStatus.ABSENT },
        { sessionId: 's-5', status: AttendanceStatus.EXCUSED },
      ],
    });

    expect(result.sessionPriceSnapshot).toBe(18);
    expect(result.presentCount).toBe(3);
    expect(result.absentCount).toBe(1);
    expect(result.excusedCount).toBe(1);
    expect(result.totalDue).toBe(180);
    expect(result.remainingBalance).toBe(180);
  });

  it('removes monthly charge when student exits (CANCELLED or PAUSED) during that same month', () => {
    const cancelledSameMonth = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment: {
        startDate: '2026-11-01',
        endDate: '2026-11-19',
        status: EnrollmentStatus.CANCELLED,
        agreedMonthlyPrice: 100,
        agreedSessionsCount: 4,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.CHARGE_FULL_SUBSCRIPTION,
        fullAbsenceFixedFee: 50,
        chargeExcusedAbsence: false,
      },
      sessions: [{ id: 's-1', sessionDate: '2026-11-05', status: SessionStatus.COMPLETED }],
      attendances: [{ sessionId: 's-1', status: AttendanceStatus.PRESENT }],
    });

    expect(cancelledSameMonth.presentCount).toBe(1);
    expect(cancelledSameMonth.totalDue).toBe(0);
    expect(cancelledSameMonth.remainingBalance).toBe(0);

    const pausedSameMonth = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment: {
        startDate: '2026-11-01',
        endDate: '2026-11-10',
        status: EnrollmentStatus.PAUSED,
        agreedMonthlyPrice: 100,
        agreedSessionsCount: 4,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
    });

    expect(pausedSameMonth.totalDue).toBe(0);
  });

  it('keeps prior month dues intact when student enrolled in month 11 and exited in month 12', () => {
    const enrollment = {
      startDate: '2026-11-01',
      endDate: '2026-12-05',
      status: EnrollmentStatus.CANCELLED,
      agreedMonthlyPrice: 100,
      agreedSessionsCount: 4,
    };
    const policy = {
      fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
      fullAbsenceFixedFee: 0,
      chargeExcusedAbsence: false,
    };

    const month11 = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment,
      policy,
      sessions: [],
      attendances: [],
    });
    expect(month11.totalDue).toBe(100);
    expect(month11.remainingBalance).toBe(100);

    const month12 = calculateStudentMonthlyBilling({
      yearMonth: '2026-12',
      enrollment,
      policy,
      sessions: [],
      attendances: [],
    });
    expect(month12.totalDue).toBe(0);

    const month13 = calculateStudentMonthlyBilling({
      yearMonth: '2027-01',
      enrollment,
      policy,
      sessions: [],
      attendances: [],
    });
    expect(month13.totalDue).toBe(0);
  });

  it('preserves historical immutability when existingRecord.isClosed === true even if group prices rise', () => {
    const result = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-10-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 300,
        agreedSessionsCount: 10,
        agreedSessionPrice: 30,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.CHARGE_FULL_SUBSCRIPTION,
        fullAbsenceFixedFee: 100,
        chargeExcusedAbsence: true,
      },
      sessions: TEN_SESSIONS,
      attendances: TEN_SESSIONS.map((s) => ({
        sessionId: s.id,
        status: AttendanceStatus.PRESENT,
      })),
      currentTotalPaid: 100,
      existingRecord: {
        isClosed: true,
        totalGroupSessions: 10,
        eligibleSessions: 10,
        presentCount: 7,
        absentCount: 3,
        excusedCount: 0,
        sessionPriceSnapshot: 18,
        totalDue: 126,
        totalPaid: 50,
      },
    });

    expect(result.isClosed).toBe(true);
    expect(result.sessionPriceSnapshot).toBe(18);
    expect(result.totalDue).toBe(126);
    expect(result.totalPaid).toBe(100);
    expect(result.remainingBalance).toBe(26);
  });

  it('prevents penny rounding drift on full subscription packages with recurring fractions (e.g. 500 / 3)', () => {
    const threeSessions = [
      { id: 's-1', sessionDate: '2026-10-05', status: SessionStatus.COMPLETED },
      { id: 's-2', sessionDate: '2026-10-12', status: SessionStatus.COMPLETED },
      { id: 's-3', sessionDate: '2026-10-19', status: SessionStatus.COMPLETED },
    ];

    const result = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-10-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 500,
        agreedSessionsCount: 3,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: threeSessions,
      attendances: [
        { sessionId: 's-1', status: AttendanceStatus.PRESENT },
        { sessionId: 's-2', status: AttendanceStatus.PRESENT },
        { sessionId: 's-3', status: AttendanceStatus.PRESENT },
      ],
    });

    expect(result.sessionPriceSnapshot).toBe(166.67);
    expect(result.totalDue).toBe(500);
  });

  it('handles overpayments by flooring remainingBalance at 0 without negative balances', () => {
    const result = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-10-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 100,
        agreedSessionsCount: 2,
        agreedSessionPrice: 50,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [
        { id: 's-1', sessionDate: '2026-10-05', status: SessionStatus.COMPLETED },
      ],
      attendances: [
        { sessionId: 's-1', status: AttendanceStatus.PRESENT },
      ],
      currentTotalPaid: 150,
    });

    expect(result.totalDue).toBe(100);
    expect(result.totalPaid).toBe(150);
    expect(result.remainingBalance).toBe(0);
  });

  it('bills an explicitly activated past month (e.g. Oct) even when enrollment started in Dec without affecting Nov', () => {
    const oct = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-12-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 250,
        agreedSessionsCount: 8,
        agreedSessionPrice: 31.25,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
      explicitBillingAmount: 250,
    });

    const nov = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment: {
        startDate: '2026-12-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 250,
        agreedSessionsCount: 8,
        agreedSessionPrice: 31.25,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
      explicitBillingAmount: null,
    });

    expect(oct.totalDue).toBe(250);
    expect(oct.remainingBalance).toBe(250);
    expect(nov.totalDue).toBe(0);
    expect(nov.remainingBalance).toBe(0);
  });

  it('waives a specifically stopped month (explicitBillingAmount === 0) while keeping active enrollment billed in adjacent months', () => {
    const janStopped = calculateStudentMonthlyBilling({
      yearMonth: '2027-01',
      enrollment: {
        startDate: '2026-12-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 250,
        agreedSessionsCount: 8,
        agreedSessionPrice: 31.25,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
      explicitBillingAmount: 0,
    });

    const febActive = calculateStudentMonthlyBilling({
      yearMonth: '2027-02',
      enrollment: {
        startDate: '2026-12-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 250,
        agreedSessionsCount: 8,
        agreedSessionPrice: 31.25,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [],
      attendances: [],
      explicitBillingAmount: null,
    });

    expect(janStopped.totalDue).toBe(0);
    expect(janStopped.remainingBalance).toBe(0);
    expect(febActive.totalDue).toBe(250);
    expect(febActive.remainingBalance).toBe(250);
  });
});

describe('subscription balance at transfer and after full absence', () => {
  const enrollment = { startDate: '2026-10-01', agreedMonthlyPrice: 200, agreedSessionsCount: 2 };
  const policy = {
    fullMonthAbsencePolicy: FullMonthAbsencePolicy.CHARGE_FIXED_RESERVATION_FEE,
    fullAbsenceFixedFee: 25,
    chargeExcusedAbsence: false,
  };

  it('retains the 130 balance when a transferred enrollment ends at the month boundary', () => {
    const result = calculateStudentMonthlyBilling({
      enrollment: { ...enrollment, endDate: '2026-10-31', status: EnrollmentStatus.COMPLETED },
      yearMonth: '2026-10', policy, sessions: [], attendances: [], currentTotalPaid: 70,
    });
    expect(result.remainingBalance).toBe(130);
  });

  it('charges the reservation fee after every expected session is recorded absent or excused', () => {
    const result = calculateStudentMonthlyBilling({
      enrollment: { ...enrollment, status: EnrollmentStatus.ACTIVE },
      yearMonth: '2026-10', policy, sessions: TEN_SESSIONS.slice(0, 2),
      attendances: [
        { sessionId: 's-1', status: AttendanceStatus.ABSENT },
        { sessionId: 's-2', status: AttendanceStatus.EXCUSED },
      ],
    });
    expect(result.totalDue).toBe(25);
    expect(result.isFullMonthAbsenceApplied).toBe(true);
  });

  it('preserves prior open-month totalDue and historical sessionPriceSnapshot across multiple monthly price increases', () => {
    const enrollmentAfterJanBump = {
      startDate: '2026-11-01',
      status: EnrollmentStatus.ACTIVE,
      agreedMonthlyPrice: 300,
      agreedSessionsCount: 4,
      agreedSessionPrice: 75,
    };
    const stdPolicy = {
      fullMonthAbsencePolicy: FullMonthAbsencePolicy.CHARGE_FULL_SUBSCRIPTION,
      fullAbsenceFixedFee: 0,
      chargeExcusedAbsence: false,
    };

    const novUnpaid = calculateStudentMonthlyBilling({
      yearMonth: '2026-11',
      enrollment: enrollmentAfterJanBump,
      policy: stdPolicy,
      sessions: [],
      attendances: [],
      explicitBillingAmount: 150,
      currentTotalPaid: 0,
    });
    const decPartial = calculateStudentMonthlyBilling({
      yearMonth: '2026-12',
      enrollment: enrollmentAfterJanBump,
      policy: stdPolicy,
      sessions: [],
      attendances: [],
      explicitBillingAmount: 240,
      currentTotalPaid: 100,
    });
    const janNew = calculateStudentMonthlyBilling({
      yearMonth: '2027-01',
      enrollment: enrollmentAfterJanBump,
      policy: stdPolicy,
      sessions: [],
      attendances: [],
      explicitBillingAmount: null,
      currentTotalPaid: 0,
    });

    expect(novUnpaid.totalDue).toBe(150);
    expect(novUnpaid.sessionPriceSnapshot).toBe(37.5);
    expect(novUnpaid.remainingBalance).toBe(150);

    expect(decPartial.totalDue).toBe(240);
    expect(decPartial.sessionPriceSnapshot).toBe(60);
    expect(decPartial.remainingBalance).toBe(140);

    expect(janNew.totalDue).toBe(300);
    expect(janNew.sessionPriceSnapshot).toBe(75);
    expect(janNew.remainingBalance).toBe(300);
  });

  it('does not silently auto-exempt totalDue to 0 after month end when student has already paid', () => {
    const paidAbsent = calculateStudentMonthlyBilling({
      yearMonth: '2026-10',
      enrollment: {
        startDate: '2026-10-01',
        status: EnrollmentStatus.ACTIVE,
        agreedMonthlyPrice: 200,
        agreedSessionsCount: 4,
      },
      policy: {
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
        fullAbsenceFixedFee: 0,
        chargeExcusedAbsence: false,
      },
      sessions: [{ id: 's-1', sessionDate: '2026-10-05', status: SessionStatus.COMPLETED }],
      attendances: [{ sessionId: 's-1', status: AttendanceStatus.ABSENT }],
      currentTotalPaid: 200,
    });

    expect(paidAbsent.isFullMonthAbsenceApplied).toBe(false);
    expect(paidAbsent.totalDue).toBe(200);
    expect(paidAbsent.remainingBalance).toBe(0);
  });
});
