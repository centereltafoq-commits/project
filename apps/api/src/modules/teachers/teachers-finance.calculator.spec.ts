import { describe, expect, it } from 'vitest';
import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
  SessionStatus,
} from '@edu-center/shared';
import {
  buildTeacherMonthSessions,
  buildTeacherMonthsOverview,
  classifyTeacherPayoutStatus,
  computeTeacherMonthlySummary,
} from './teachers-finance.calculator';

describe('computeTeacherMonthlySummary', () => {
  it('returns 0 dues when a group has 0 completed sessions in the month', () => {
    const bundle: any = {
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.SCHEDULED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Math Prep 3',
          isActive: true,
          activeStudentsCount: 20,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: 300,
          centerSharePerStudent: 100,
          teacherPercentage: 0,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);

    expect(result.groups).toHaveLength(1);
    const grp = result.groups[0];
    expect(grp.executedSessionsCount).toBe(0);
    // Zero sessions completed must yield 0 teacher dues, NOT 20 * 300 = 6000!
    expect(grp.teacherShare).toBe(0);
    expect(grp.centerShare).toBe(0);
    expect(grp.grossRevenue).toBe(0);
    expect(result.totals.totalDues).toBe(0);
    expect(result.totals.remainingBalance).toBe(0);
  });

  it('calculates teacher share when sessions are executed and attendances exist', () => {
    const bundle: any = {
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [{ id: 'p-1', yearMonth: '2026-11', amount: '1500.00' }],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
        { id: 's-2', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [{ groupId: 'grp-1', presentEntries: 30 }],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Physics Sec 1',
          isActive: true,
          activeStudentsCount: 15,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherSharePerStudent: 0,
          centerSharePerStudent: 0,
          teacherPercentage: 70,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    const grp = result.groups[0];
    expect(grp.executedSessionsCount).toBe(2);
    // 30 attendances * 100 = 3000 gross; 70% of 3000 = 2100 to teacher, 900 to center
    expect(grp.grossRevenue).toBe(3000);
    expect(grp.teacherShare).toBe(2100);
    expect(grp.centerShare).toBe(900);
    // Payout of 1500 was paid -> remainingBalance = 2100 - 1500 = 600
    expect(result.totals.totalDues).toBe(2100);
    expect(result.totals.totalPayouts).toBe(1500);
    expect(result.totals.remainingBalance).toBe(600);
  });

  it('uses frozen storedDues when present (closed/recalculated month)', () => {
    const bundle: any = {
      storedDues: [
        {
          groupId: 'grp-1',
          groupName: 'Locked Chemistry',
          executedSessionsCount: 4,
          studentsCount: 18,
          grossGroupRevenue: '3600.00',
          teacherAmount: '2500.00',
          centerAmount: '1100.00',
          isLocked: true,
        },
      ],
      storedMonthlyRecord: {
        totalDues: '2500.00',
        totalPaidOut: '2500.00',
        remainingBalance: '0.00',
        isClosed: true,
      },
      payouts: [{ id: 'p-1', yearMonth: '2026-10', amount: '2500.00' }],
      monthSessions: [],
      monthAttendanceCounts: [],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Locked Chemistry',
          isActive: true,
          activeStudentsCount: 25,
          monthlySessionsCount: 4,
          monthlyPrice: 500,
          calculatedSessionPrice: 125,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherSharePerStudent: 0,
          centerSharePerStudent: 0,
          teacherPercentage: 50,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-10', bundle);
    const grp = result.groups[0];
    expect(grp.isLocked).toBe(true);
    expect(grp.teacherShare).toBe(2500);
    expect(grp.centerShare).toBe(1100);
    expect(result.totals.isClosed).toBe(true);
    expect(result.totals.remainingBalance).toBe(0);
  });

  it('clamps remaining balance to 0 when payouts exceed dues (advance payments)', () => {
    const bundle: any = {
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [{ id: 'p-1', yearMonth: '2026-11', amount: '3000.00' }],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [{ groupId: 'grp-1', presentEntries: 10 }],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'History',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 200,
          calculatedSessionPrice: 50,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherPercentage: 50,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    // 10 attendances * 50 = 500 gross; 50% = 250 dues
    expect(result.totals.totalDues).toBe(250);
    expect(result.totals.totalPayouts).toBe(3000);
    // 250 - 3000 = -2750 -> clamped to 0
    expect(result.totals.remainingBalance).toBe(0);
  });

  it('uses live recalculated dues for open months even when an older unlocked storedMonthlyRecord exists', () => {
    const bundle: any = {
      storedDues: [
        {
          groupId: 'grp-1',
          groupName: 'Open Math',
          executedSessionsCount: 1,
          studentsCount: 10,
          grossGroupRevenue: '1000.00',
          teacherAmount: '700.00',
          centerAmount: '300.00',
          isLocked: false,
        },
      ],
      storedMonthlyRecord: {
        totalDues: '700.00',
        totalPaidOut: '200.00',
        remainingBalance: '500.00',
        isClosed: false,
      },
      payouts: [{ id: 'p-1', yearMonth: '2026-11', amount: '200.00' }],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
        { id: 's-2', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [{ groupId: 'grp-1', presentEntries: 20 }],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Open Math',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherPercentage: 70,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    // 20 attendances * 100 = 2000 gross -> 70% = 1400 live dues (not stale 700)
    expect(result.totals.totalDues).toBe(1400);
    expect(result.totals.totalPayouts).toBe(200);
    expect(result.totals.remainingBalance).toBe(1200);
  });

  it('tracks paidOut and remainingBalance accurately per group', () => {
    const bundle: any = {
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [
        { id: 'p-1', yearMonth: '2026-11', groupId: 'grp-1', amount: '600.00' },
        { id: 'p-2', yearMonth: '2026-11', groupId: 'grp-1', amount: '400.00' },
        { id: 'p-3', yearMonth: '2026-11', groupId: 'grp-2', amount: '1500.00' },
        { id: 'p-4', yearMonth: '2026-10', groupId: 'grp-1', amount: '999.00' },
      ],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
        { id: 's-2', groupId: 'grp-2', status: SessionStatus.COMPLETED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [
        { groupId: 'grp-1', presentEntries: 20 },
        { groupId: 'grp-2', presentEntries: 10 },
      ],
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Math A',
          isActive: true,
          activeStudentsCount: 20,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherPercentage: 70,
        },
        {
          id: 'grp-2',
          name: 'Math B',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherPercentage: 70,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    const grp1 = result.groups.find((g) => g.groupId === 'grp-1')!;
    const grp2 = result.groups.find((g) => g.groupId === 'grp-2')!;

    // grp-1: 20 * 100 = 2000 gross -> 70% = 1400 teacherShare; paidOut = 600 + 400 = 1000 -> remaining = 400
    expect(grp1.teacherShare).toBe(1400);
    expect(grp1.paidOut).toBe(1000);
    expect(grp1.remainingBalance).toBe(400);

    // grp-2: 10 * 100 = 1000 gross -> 70% = 700 teacherShare; paidOut = 1500 -> remaining clamped to 0
    expect(grp2.teacherShare).toBe(700);
    expect(grp2.paidOut).toBe(1500);
    expect(grp2.remainingBalance).toBe(0);
  });

  it('uses actual collected payments + partialPaymentSplitPriority when allGroupStudentPayments is supplied and caps group remaining by general payouts', () => {
    // Subscription 150 (Center 120, Teacher 30). Student paid 100 with CENTER_FIRST -> Center 100, Teacher 0.
    // Second student paid 150 -> Center 120, Teacher 30. Total collected = 250 -> Center 220, Teacher 30.
    // General teacher payout (groupId = null) = 20 -> remaining balance capped to 10.
    const bundle: any = {
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [{ id: 'p-gen', yearMonth: '2026-12', groupId: null, amount: '20.00' }],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.SCHEDULED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [{ groupId: 'grp-1', presentEntries: 15 }],
      allAttendanceCountsBySession: [
        { sessionId: 's-1', groupId: 'grp-1', yearMonth: '2026-12', presentEntries: 15 },
      ],
      allGroupStudentPayments: [
        { groupId: 'grp-1', yearMonth: '2026-12', studentId: 'stu-1', paidSum: '100.00' },
        { groupId: 'grp-1', yearMonth: '2026-12', studentId: 'stu-2', paidSum: '150.00' },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Chemistry 3Sec',
          isActive: true,
          activeStudentsCount: 15,
          monthlySessionsCount: 4,
          monthlyPrice: 150,
          calculatedSessionPrice: 37.5,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 30,
          centerSharePerStudent: 120,
          teacherPercentage: 0,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-12', bundle);
    const grp = result.groups[0]!;
    expect(grp.executedSessionsCount).toBe(1);
    expect(grp.studentsCount).toBe(2);
    expect(grp.grossRevenue).toBe(250);
    expect(grp.centerShare).toBe(220);
    expect(grp.teacherShare).toBe(30);
    expect(grp.remainingBalance).toBe(10);
    expect(result.totals.totalDues).toBe(30);
    expect(result.totals.totalPayouts).toBe(20);
    expect(result.totals.remainingBalance).toBe(10);
  });

  it('excludes primary teacher revenue from co-teachers and honors payment_allocations.teacher_amount', () => {
    // Teacher 't-samar' is primary on grp-samar (1530 gross, 1400 recorded teacherAmount)
    // and co-teacher on grp-ali (primary = 't-ali', 1200 gross, 960 teacherAmount for 't-ali').
    // 't-samar' must see ONLY 1400.00 (0.00 on grp-ali).
    const bundle: any = {
      teacherId: 't-samar',
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [],
      monthAttendanceCounts: [],
      allAttendanceCountsBySession: [],
      allGroupStudentPayments: [
        {
          groupId: 'grp-samar',
          yearMonth: '2026-11',
          teacherId: 't-samar',
          studentId: 'stu-1',
          sessionRate: null,
          paidSum: '1530.00',
          teacherAmountSum: '1400.00',
          unpricedGross: '0.00',
        },
        {
          groupId: 'grp-ali',
          yearMonth: '2026-11',
          teacherId: 't-ali',
          studentId: 'stu-2',
          sessionRate: null,
          paidSum: '1200.00',
          teacherAmountSum: '960.00',
          unpricedGross: '0.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-samar',
          name: 'رياضة سمر',
          primaryTeacherId: 't-samar',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 160,
          calculatedSessionPrice: 40,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 140,
          centerSharePerStudent: 20,
          teacherPercentage: 0,
        },
        {
          id: 'grp-ali',
          name: 'رياضة علي',
          primaryTeacherId: 't-ali',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 120,
          calculatedSessionPrice: 30,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 96,
          centerSharePerStudent: 24,
          teacherPercentage: 0,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    const samarGrp = result.groups.find((g) => g.groupId === 'grp-samar')!;
    const aliGrp = result.groups.find((g) => g.groupId === 'grp-ali')!;

    expect(samarGrp.grossRevenue).toBe(1530);
    expect(samarGrp.teacherShare).toBe(1400);
    expect(samarGrp.centerShare).toBe(130);

    expect(aliGrp.grossRevenue).toBe(0);
    expect(aliGrp.teacherShare).toBe(0);
    expect(aliGrp.centerShare).toBe(0);
    expect(result.totals.totalDues).toBe(1400);
  });

  it('attributes FIXED_PER_SESSION sessions strictly by session.teacherId for primary vs substitute co-teacher', () => {
    const bundle: any = {
      teacherId: 't-sub',
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-primary' },
        { id: 's-2', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-sub' },
      ],
      monthAttendanceCounts: [],
      allAttendanceCountsBySession: [],
      allGroupStudentPayments: [
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
          teacherId: 't-primary',
          studentId: 'stu-1',
          sessionRate: '200.00',
          paidSum: '500.00',
          teacherAmountSum: '0.00',
          unpricedGross: '500.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'فيزياء 3ث',
          primaryTeacherId: 't-primary',
          isActive: true,
          activeStudentsCount: 5,
          monthlySessionsCount: 4,
          monthlyPrice: 500,
          calculatedSessionPrice: 125,
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: 200,
          centerSharePerStudent: 0,
          teacherPercentage: 0,
        },
      ],
    };

    const subResult = computeTeacherMonthlySummary('2026-11', bundle);
    expect(subResult.groups[0]).toMatchObject({
      executedSessionsCount: 1,
      grossRevenue: 200,
      teacherShare: 200,
      centerShare: 0,
    });

    const primaryResult = computeTeacherMonthlySummary('2026-11', {
      ...bundle,
      teacherId: 't-primary',
    });
    expect(primaryResult.groups[0]).toMatchObject({
      executedSessionsCount: 1,
      grossRevenue: 300,
      teacherShare: 200,
      centerShare: 100,
    });
  });

  it('deducts earlier substitute shares sequentially from FIXED_PER_SESSION remainingPool when multiple substitutes exist', () => {
    const bundle: any = {
      teacherId: 't-sub-2',
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-primary' },
        { id: 's-2', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-sub-1' },
        { id: 's-3', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-sub-2' },
      ],
      monthAttendanceCounts: [],
      allAttendanceCountsBySession: [],
      allGroupStudentPayments: [
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
          teacherId: 't-primary',
          studentId: 'stu-1',
          sessionRate: '200.00',
          paidSum: '500.00',
          teacherAmountSum: '0.00',
          unpricedGross: '500.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'فيزياء 3ث',
          primaryTeacherId: 't-primary',
          isActive: true,
          activeStudentsCount: 5,
          monthlySessionsCount: 4,
          monthlyPrice: 500,
          calculatedSessionPrice: 125,
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: 200,
          centerSharePerStudent: 0,
          teacherPercentage: 0,
        },
      ],
    };

    const sub1Result = computeTeacherMonthlySummary('2026-11', {
      ...bundle,
      teacherId: 't-sub-1',
    });
    expect(sub1Result.groups[0]).toMatchObject({
      executedSessionsCount: 1,
      teacherShare: 200,
    });

    const sub2Result = computeTeacherMonthlySummary('2026-11', bundle);
    // Pool is 500: primary took 200, sub-1 took 200, leaving only 100 for sub-2!
    expect(sub2Result.groups[0]).toMatchObject({
      executedSessionsCount: 1,
      grossRevenue: 100,
      teacherShare: 100,
      centerShare: 0,
    });
  });

  it('falls back to teacherSharePerStudent when FIXED_PER_SESSION teacherRows lack sessionRate', () => {
    const bundle: any = {
      teacherId: 't-sub',
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-sub' },
      ],
      monthAttendanceCounts: [],
      allAttendanceCountsBySession: [],
      allGroupStudentPayments: [
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
          teacherId: 't-sub',
          studentId: 'stu-1',
          sessionRate: null,
          paidSum: '300.00',
          teacherAmountSum: '0.00',
          unpricedGross: '300.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'كيمياء',
          primaryTeacherId: 't-primary',
          isActive: true,
          activeStudentsCount: 5,
          monthlySessionsCount: 4,
          monthlyPrice: 300,
          calculatedSessionPrice: 75,
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: 150,
          centerSharePerStudent: 0,
          teacherPercentage: 0,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    expect(result.groups[0]).toMatchObject({
      executedSessionsCount: 1,
      grossRevenue: 300,
      teacherShare: 150,
      centerShare: 150,
    });
  });

  it('ignores zero-gross reversed FIXED_PER_SESSION rows for sessionRate and preserves settlementPolicy splitMethod on unlinked storedDues', () => {
    const bundle: any = {
      teacherId: 't-1',
      storedDues: [
        {
          groupId: 'grp-archived',
          groupName: 'مجموعة مؤرشفة',
          executedSessionsCount: 4,
          studentsCount: 5,
          grossGroupRevenue: '1000.00',
          teacherAmount: '700.00',
          centerAmount: '300.00',
          isLocked: true,
          settlementPolicy: {
            revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
            teacherShare: 0,
            centerShare: 0,
            teacherPercentage: 70,
            partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
          },
        },
      ],
      storedMonthlyRecord: null,
      payouts: [],
      monthSessions: [
        { id: 's-1', groupId: 'grp-1', status: SessionStatus.COMPLETED, teacherId: 't-1' },
      ],
      monthAttendanceCounts: [],
      allAttendanceCountsBySession: [],
      allGroupStudentPayments: [
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
          teacherId: 't-1',
          studentId: 'stu-1',
          sessionRate: '500.00',
          paidSum: '0.00',
          teacherAmountSum: '0.00',
          unpricedGross: '0.00',
        },
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
          teacherId: 't-1',
          studentId: 'stu-1',
          sessionRate: '200.00',
          paidSum: '600.00',
          teacherAmountSum: '0.00',
          unpricedGross: '600.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'فيزياء',
          primaryTeacherId: 't-1',
          isActive: true,
          activeStudentsCount: 1,
          monthlySessionsCount: 4,
          monthlyPrice: 600,
          calculatedSessionPrice: 150,
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: 200,
          centerSharePerStudent: 0,
          teacherPercentage: 0,
        },
      ],
    };

    const result = computeTeacherMonthlySummary('2026-11', bundle);
    const activeGrp = result.groups.find((g) => g.groupId === 'grp-1')!;
    const archivedGrp = result.groups.find((g) => g.groupId === 'grp-archived')!;

    expect(activeGrp.teacherShare).toBe(200);
    expect(archivedGrp.revenueSplitMethod).toBe(GroupRevenueSplitMethod.CUSTOM_PERCENTAGE);
  });
});

describe('classifyTeacherPayoutStatus & buildTeacherMonthsOverview', () => {
  it('classifies PAID, PARTIAL, UNPAID, and NO_DUES accurately', () => {
    expect(classifyTeacherPayoutStatus(0, 0, 0)).toBe('NO_DUES');
    expect(classifyTeacherPayoutStatus(2000, 2000, 0)).toBe('PAID');
    expect(classifyTeacherPayoutStatus(2000, 800, 1200)).toBe('PARTIAL');
    expect(classifyTeacherPayoutStatus(2000, 0, 2000)).toBe('UNPAID');
  });

  it('builds descending monthsOverview with accurate payoutStatus and session counts across months', () => {
    const bundle: any = {
      assignedGroups: [
        {
          id: 'grp-1',
          name: 'Algebra 1',
          isActive: true,
          activeStudentsCount: 10,
          monthlySessionsCount: 4,
          monthlyPrice: 400,
          calculatedSessionPrice: 100,
          revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
          teacherPercentage: 70,
        },
      ],
      availability: [],
      storedDues: [],
      storedMonthlyRecord: null,
      payouts: [
        { id: 'p-1', yearMonth: '2026-09', amount: '1400.00' },
        { id: 'p-2', yearMonth: '2026-10', amount: '500.00' },
      ],
      monthSessions: [],
      monthAttendanceCounts: [],
      allStoredDues: [],
      allStoredMonthlyRecords: [],
      allGroupSessions: [
        {
          id: 's-sep-1',
          groupId: 'grp-1',
          groupName: 'Algebra 1',
          yearMonth: '2026-09',
          sessionDate: '2026-09-10',
          startTime: '16:00',
          endTime: '18:00',
          topic: 'Intro',
          status: SessionStatus.COMPLETED,
          teacherId: 't-1',
        },
        {
          id: 's-oct-1',
          groupId: 'grp-1',
          groupName: 'Algebra 1',
          yearMonth: '2026-10',
          sessionDate: '2026-10-12',
          startTime: '16:00',
          endTime: '18:00',
          topic: 'Linear Equations',
          status: SessionStatus.COMPLETED,
          teacherId: 't-1',
        },
        {
          id: 's-nov-1',
          groupId: 'grp-1',
          groupName: 'Algebra 1',
          yearMonth: '2026-11',
          sessionDate: '2026-11-05',
          startTime: '16:00',
          endTime: '18:00',
          topic: 'Quadratics',
          status: SessionStatus.COMPLETED,
          teacherId: 't-1',
        },
      ],
      allAttendanceCountsBySession: [
        { sessionId: 's-sep-1', groupId: 'grp-1', yearMonth: '2026-09', presentEntries: 20 },
        { sessionId: 's-oct-1', groupId: 'grp-1', yearMonth: '2026-10', presentEntries: 20 },
        { sessionId: 's-nov-1', groupId: 'grp-1', yearMonth: '2026-11', presentEntries: 20 },
      ],
    };

    const overview = buildTeacherMonthsOverview({
      requestedYearMonth: '2026-11',
      currentYearMonth: '2026-11',
      contractDate: '2026-08-01',
      bundle,
    });

    expect(overview.map((m) => m.yearMonth)).toEqual([
      '2026-11',
      '2026-10',
      '2026-09',
      '2026-08',
    ]);

    const nov = overview.find((m) => m.yearMonth === '2026-11')!;
    expect(nov.payoutStatus).toBe('UNPAID');
    expect(nov.executedSessionsCount).toBe(1);
    expect(nov.totalDues).toBe(1400);
    expect(nov.remainingBalance).toBe(1400);

    const oct = overview.find((m) => m.yearMonth === '2026-10')!;
    expect(oct.payoutStatus).toBe('PARTIAL');
    expect(oct.totalDues).toBe(1400);
    expect(oct.totalPayouts).toBe(500);
    expect(oct.remainingBalance).toBe(900);

    const sep = overview.find((m) => m.yearMonth === '2026-09')!;
    expect(sep.payoutStatus).toBe('PAID');
    expect(sep.totalDues).toBe(1400);
    expect(sep.totalPayouts).toBe(1400);
    expect(sep.remainingBalance).toBe(0);

    const aug = overview.find((m) => m.yearMonth === '2026-08')!;
    expect(aug.payoutStatus).toBe('NO_DUES');
    expect(aug.executedSessionsCount).toBe(0);
    expect(aug.totalDues).toBe(0);

    const novSessions = buildTeacherMonthSessions('2026-11', bundle);
    expect(novSessions).toHaveLength(1);
    expect(novSessions[0]?.topic).toBe('Quadratics');
    expect(novSessions[0]?.presentCount).toBe(20);
  });
});


