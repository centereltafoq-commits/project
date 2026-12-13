import { describe, expect, it } from 'vitest';
import { AssistantCalculationMethod } from '@edu-center/shared';
import {
  buildAssistantMonthsOverview,
  computeAssistantMonthlyBreakdown,
} from './assistants-months-overview.builder';

describe('buildAssistantMonthsOverview', () => {
  it('computes monthly payout statuses across multiple months and skips dues before creation', () => {
    const overview = buildAssistantMonthsOverview({
      requestedYearMonth: '2026-06',
      currentYearMonth: '2026-06',
      assistant: {
        calculationMethod: AssistantCalculationMethod.FIXED_PER_SESSION,
        rateValue: '100',
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
      },
      bundle: {
        linkedGroups: [
          {
            linkId: 'link-1',
            groupId: 'grp-1',
            groupCode: 'G-1',
            groupName: 'فيزياء 1',
            subject: 'فيزياء',
            gradeLevel: 'الأول الثانوي',
            teacherName: 'أ. علي',
            monthlySessionsCount: 8,
            monthlyPrice: '300',
            calculatedSessionPrice: '37.50',
            isActive: true,
            overrideCalculationMethod: null,
            overrideRateValue: null,
            activeStudentsCount: 20,
          },
        ],
        storedDues: [],
        storedMonthlyRecord: null,
        payouts: [
          {
            id: 'pay-1',
            assistantId: 'ast-1',
            referenceNumber: 'PAY-1',
            yearMonth: '2026-03',
            amount: '400.00',
            payoutDate: '2026-03-28',
            paymentMethod: 'CASH',
            notes: null,
            createdBy: 'usr-1',
            createdAt: new Date(),
          },
          {
            id: 'pay-2',
            assistantId: 'ast-1',
            referenceNumber: 'PAY-2',
            yearMonth: '2026-04',
            amount: '150.00',
            payoutDate: '2026-04-28',
            paymentMethod: 'CASH',
            notes: null,
            createdBy: 'usr-1',
            createdAt: new Date(),
          },
        ],
        sessionCounts: [],
        attendanceCounts: [],
        allStoredDues: [],
        allStoredMonthlyRecords: [],
        allSessionCounts: [
          { groupId: 'grp-1', yearMonth: '2026-03', executedCount: 4, executedMinutes: 480 },
          { groupId: 'grp-1', yearMonth: '2026-04', executedCount: 3, executedMinutes: 360 },
          { groupId: 'grp-1', yearMonth: '2026-05', executedCount: 2, executedMinutes: 240 },
        ],
        allAttendanceCounts: [],
      } as never,
    });

    const byMonth = new Map(overview.map((m) => [m.yearMonth, m]));
    expect(byMonth.get('2026-03')).toMatchObject({
      payoutStatus: 'PAID',
      totalDues: 400,
      totalPayouts: 400,
      remainingBalance: 0,
      executedSessionsCount: 4,
    });
    expect(byMonth.get('2026-04')).toMatchObject({
      payoutStatus: 'PARTIAL',
      totalDues: 300,
      totalPayouts: 150,
      remainingBalance: 150,
      executedSessionsCount: 3,
    });
    expect(byMonth.get('2026-05')).toMatchObject({
      payoutStatus: 'UNPAID',
      totalDues: 200,
      totalPayouts: 0,
      remainingBalance: 200,
      executedSessionsCount: 2,
    });
    expect(byMonth.get('2026-06')).toMatchObject({
      payoutStatus: 'NO_DUES',
      totalDues: 0,
      totalPayouts: 0,
      remainingBalance: 0,
      executedSessionsCount: 0,
    });
  });

  it('computes SESSION_COMMISSION_PERCENT from actual collected group revenue rather than attendance when provided', () => {
    const overview = buildAssistantMonthsOverview({
      requestedYearMonth: '2026-12',
      currentYearMonth: '2026-12',
      assistant: {
        calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
        rateValue: '10',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      bundle: {
        linkedGroups: [
          {
            linkId: 'link-1',
            groupId: 'grp-1',
            groupCode: 'G-1',
            groupName: 'كيمياء 3ث',
            subject: 'كيمياء',
            gradeLevel: 'الثالث الثانوي',
            teacherName: 'أ. محمود',
            monthlySessionsCount: 4,
            monthlyPrice: '300',
            calculatedSessionPrice: '75.00',
            isActive: true,
            overrideCalculationMethod: null,
            overrideRateValue: null,
            activeStudentsCount: 20,
          },
        ],
        storedDues: [],
        storedMonthlyRecord: null,
        payouts: [],
        sessionCounts: [{ groupId: 'grp-1', executedCount: 2, executedMinutes: 240 }],
        attendanceCounts: [{ groupId: 'grp-1', presentEntries: 40 }],
        groupCollectedRevenue: [{ groupId: 'grp-1', collectedSum: '1500.00' }],
        allStoredDues: [],
        allStoredMonthlyRecords: [],
        allSessionCounts: [{ groupId: 'grp-1', yearMonth: '2026-12', executedCount: 2, executedMinutes: 240 }],
        allAttendanceCounts: [{ groupId: 'grp-1', yearMonth: '2026-12', presentEntries: 40 }],
        allGroupCollectedRevenue: [{ groupId: 'grp-1', yearMonth: '2026-12', collectedSum: '1500.00' }],
      } as never,
    });

    const dec = overview.find((m) => m.yearMonth === '2026-12')!;
    // 10% of actual collected 1500 = 150 (NOT 10% of 40 attendances * 75 = 300!)
    expect(dec.totalDues).toBe(150);
    expect(dec.remainingBalance).toBe(150);
  });

  it('computes PER_PAID_STUDENT accurately both center-wide (unlinked) and per linked group', () => {
    const centerWide = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
        rateValue: '5',
      },
      linkedGroups: [],
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [],
      attendanceCounts: [],
      centerPaidStudentsCount: 120,
    });

    expect(centerWide.baseGlobalDue).toBe(600); // 5 * 120
    expect(centerWide.baseGlobalBreakdown).toContain('120 طالب/اشتراك مسدّد على مستوى السنتر');
    expect(centerWide.totalDues).toBe(600);

    const centerWideActive = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
        rateValue: '5',
      },
      linkedGroups: [],
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [],
      attendanceCounts: [],
      centerEnrolledStudentsCount: 200,
    });

    expect(centerWideActive.baseGlobalDue).toBe(1000); // 5 * 200
    expect(centerWideActive.baseGlobalBreakdown).toContain('200 طالب/اشتراك نشط على مستوى السنتر');

    const linked = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
        rateValue: '10',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'رياضيات 2ث',
          subject: 'رياضيات',
          gradeLevel: 'الثاني الثانوي',
          teacherName: 'أ. حسن',
          monthlySessionsCount: 4,
          monthlyPrice: '200',
          calculatedSessionPrice: '50.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 30,
        },
      ],
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [],
      attendanceCounts: [],
      groupPaidStudents: [{ groupId: 'grp-1', paidStudentsCount: 18 }],
    });

    expect(linked.groupDues[0]).toMatchObject({
      groupId: 'grp-1',
      studentsCount: 18,
      amount: 180,
    });
    expect(linked.totalDues).toBe(180);
  });

  it('recomputes stale stored dues for FIXED_PER_STUDENT and PER_ATTENDING_STUDENT when student or attendance counts change', () => {
    const fixedPerStudent = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
        rateValue: '10',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'كيمياء',
          subject: 'كيمياء',
          gradeLevel: '3ث',
          teacherName: 'أ. علي',
          monthlySessionsCount: 4,
          monthlyPrice: '200',
          calculatedSessionPrice: '50.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 25,
        },
      ],
      storedDues: [
        {
          id: 'ad-1',
          yearMonth: '2026-11',
          groupId: 'grp-1',
          groupName: 'كيمياء',
          calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
          sessionsCount: 2,
          studentsCount: 20, // Stale count!
          amount: '200.00',
          calculationBreakdown: null,
          isLocked: false,
        },
      ],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [{ groupId: 'grp-1', executedCount: 2, executedMinutes: 240 }],
      attendanceCounts: [{ groupId: 'grp-1', presentEntries: 40 }],
    });

    expect(fixedPerStudent.groupDues[0]).toMatchObject({
      studentsCount: 25,
      amount: 250,
    });

    const perAttending = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.PER_ATTENDING_STUDENT,
        rateValue: '5',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'كيمياء',
          subject: 'كيمياء',
          gradeLevel: '3ث',
          teacherName: 'أ. علي',
          monthlySessionsCount: 4,
          monthlyPrice: '200',
          calculatedSessionPrice: '50.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 25,
        },
      ],
      storedDues: [
        {
          id: 'ad-2',
          yearMonth: '2026-11',
          groupId: 'grp-1',
          groupName: 'كيمياء',
          calculationMethod: AssistantCalculationMethod.PER_ATTENDING_STUDENT,
          sessionsCount: 2,
          studentsCount: 30, // Stale attendance count!
          amount: '150.00',
          calculationBreakdown: null,
          isLocked: false,
        },
      ],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [{ groupId: 'grp-1', executedCount: 2, executedMinutes: 240 }],
      attendanceCounts: [{ groupId: 'grp-1', presentEntries: 42 }],
    });

    expect(perAttending.groupDues[0]).toMatchObject({
      studentsCount: 42,
      amount: 210,
    });
  });

  it('does not double-add linked group dues on top of a locked manual global override', () => {
    const breakdown = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-11',
      assistant: {
        calculationMethod: AssistantCalculationMethod.FIXED_PER_SESSION,
        rateValue: '50',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'رياضيات',
          subject: 'رياضيات',
          gradeLevel: '3ث',
          teacherName: 'أ. حسن',
          monthlySessionsCount: 4,
          monthlyPrice: '200',
          calculatedSessionPrice: '50.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 20,
        },
      ],
      storedDues: [
        {
          id: 'ad-global',
          yearMonth: '2026-11',
          groupId: null,
          groupName: null,
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          sessionsCount: 0,
          studentsCount: 0,
          amount: '1500.00',
          calculationBreakdown: 'راتب شهري محدد (1500 ج.م)',
          isLocked: true,
        },
      ],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [{ groupId: 'grp-1', executedCount: 4, executedMinutes: 480 }],
      attendanceCounts: [],
    });

    expect(breakdown.groupDues).toHaveLength(0);
    expect(breakdown.baseGlobalDue).toBe(1500);
    expect(breakdown.totalDues).toBe(1500);
  });

  it('recomputes stale stored dues for SESSION_COMMISSION_PERCENT when groupCollectedRevenue changes without session count changing', () => {
    const breakdown = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-12',
      assistant: {
        calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
        rateValue: '10',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'فيزياء 3ث',
          subject: 'فيزياء',
          gradeLevel: '3ث',
          teacherName: 'أ. علي',
          monthlySessionsCount: 4,
          monthlyPrice: '300',
          calculatedSessionPrice: '75.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 20,
        },
      ],
      storedDues: [
        {
          id: 'ad-comm',
          yearMonth: '2026-12',
          groupId: 'grp-1',
          groupName: 'فيزياء 3ث',
          calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
          sessionsCount: 2,
          studentsCount: 0,
          amount: '30.00', // Stale 10% of 300!
          calculationBreakdown: null,
          isLocked: false,
        },
      ],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [{ groupId: 'grp-1', executedCount: 2, executedMinutes: 240 }],
      attendanceCounts: [],
      groupCollectedRevenue: [{ groupId: 'grp-1', collectedSum: '900.00' }],
    });

    expect(breakdown.groupDues[0]).toMatchObject({
      amount: 90,
    });
    expect(breakdown.totalDues).toBe(90);
  });

  it('uses per-month historical groupEnrolledStudents for FIXED_PER_STUDENT instead of live today activeStudentsCount', () => {
    const breakdown = computeAssistantMonthlyBreakdown({
      yearMonth: '2026-09',
      assistant: {
        calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
        rateValue: '10',
      },
      linkedGroups: [
        {
          linkId: 'link-1',
          groupId: 'grp-1',
          groupCode: 'G-1',
          groupName: 'فيزياء 3ث',
          subject: 'فيزياء',
          gradeLevel: '3ث',
          teacherName: 'أ. علي',
          monthlySessionsCount: 4,
          monthlyPrice: '200',
          calculatedSessionPrice: '50.00',
          isActive: true,
          overrideCalculationMethod: null,
          overrideRateValue: null,
          activeStudentsCount: 35, // Today's live count!
        },
      ],
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      sessionCounts: [],
      attendanceCounts: [],
      groupEnrolledStudents: [{ groupId: 'grp-1', enrolledStudentsCount: 12 }], // Sept historical count!
    } as any);

    expect(breakdown.groupDues[0]).toMatchObject({
      studentsCount: 12,
      amount: 120,
    });
    expect(breakdown.totalDues).toBe(120);
  });
});
