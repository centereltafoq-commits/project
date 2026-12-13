import { describe, expect, it } from 'vitest';
import {
  AssistantCalculationMethod,
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { buildStaffSettlementBatch } from './staff-batch.builder';
import { StudentBatchBuildResult } from './student-batch.builder';

function createEmptyStudentBatch(overrides: Partial<StudentBatchBuildResult> = {}): StudentBatchBuildResult {
  return {
    studentRows: [],
    executedSessionsByGroup: new Map(),
    groupAttendancesCount: new Map(),
    groupRevenueMap: new Map(),
    groupBilledStudentsMap: new Map(),
    groupEnrolledStudentsMap: new Map(),
    groupStudentPaymentsMap: new Map(),
    ...overrides,
  };
}

describe('buildStaffSettlementBatch - edge-case accounting invariants', () => {
  it('preserves teacher & center revenue split for an inactive/cancelled group when collected payments exist', () => {
    const snap: any = {
      allGroups: [
        {
          id: 'grp-cancelled',
          primaryTeacherId: 'tch-1',
          isActive: false,
          monthlyPrice: '300.00',
        },
      ],
      allPolicies: [
        {
          groupId: 'grp-cancelled',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: '260.00',
          centerSharePerStudent: '40.00',
          teacherPercentage: '0.00',
        },
      ],
      allGroupAssistants: [],
      activeAssistants: [],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      groupRevenueMap: new Map([['grp-cancelled', 300]]),
      groupBilledStudentsMap: new Map([['grp-cancelled', 1]]),
      groupEnrolledStudentsMap: new Map(), // 0 active/enrolled students after group cancellation
      groupStudentPaymentsMap: new Map([['grp-cancelled', [300]]]),
    });

    const res = buildStaffSettlementBatch('2026-12', snap, studentBatch);

    expect(res.teacherDueRows).toHaveLength(1);
    expect(res.teacherDueRows[0]).toMatchObject({
      teacherId: 'tch-1',
      groupId: 'grp-cancelled',
      grossGroupRevenue: '300.00',
      teacherAmount: '260.00',
      centerAmount: '40.00',
    });
    expect(res.teacherMonthlyRows).toHaveLength(1);
    expect(res.teacherMonthlyRows[0]).toMatchObject({
      teacherId: 'tch-1',
      totalDues: '260.00',
      totalPaidOut: '0.00',
      remainingBalance: '260.00',
    });
  });

  it('reconciles deactivated/inactive assistants that still have open monthly records or payouts', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [],
      activeAssistants: [], // Assistant was deactivated!
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [
        {
          assistantId: 'ast-inactive',
          yearMonth: '2026-12',
          calculationMethodSnapshot: AssistantCalculationMethod.FIXED_MONTHLY,
          totalDues: '1000.00',
          totalPaidOut: '400.00',
          remainingBalance: '600.00',
          detailsNote: 'راتب قديم',
          isClosed: false,
        },
      ],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [{ assistantId: 'ast-inactive', paidSum: '400.00' }],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const res = buildStaffSettlementBatch('2026-12', snap, createEmptyStudentBatch());

    expect(res.openAssistantIdsToRefreshDues).not.toContain('ast-inactive');
    expect(res.assistantMonthlyRows).toHaveLength(1);
    expect(res.assistantMonthlyRows[0]).toMatchObject({
      assistantId: 'ast-inactive',
      totalDues: '1000.00',
      totalPaidOut: '400.00',
      remainingBalance: '600.00',
    });
  });

  it('calculates PER_PAID_STUDENT dues per linked group and center-wide when unlinked', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [
        {
          assistantId: 'ast-linked',
          groupId: 'grp-1',
          overrideCalculationMethod: null,
          overrideRateValue: null,
        },
      ],
      activeAssistants: [
        {
          id: 'ast-center-wide',
          calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
          rateValue: '5.00',
          customFormulaNote: null,
        },
        {
          id: 'ast-linked',
          calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
          rateValue: '10.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      groupBilledStudentsMap: new Map([
        ['grp-1', 20],
        ['grp-2', 35],
      ]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);

    const centerDue = res.assistantDueRows.find((d) => d.assistantId === 'ast-center-wide');
    expect(centerDue).toMatchObject({
      groupId: null,
      calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
      studentsCount: 55,
      amount: '275.00', // 5 * (20 + 35)
    });
    expect(centerDue?.calculationBreakdown).toContain('55 طالب/اشتراك مسدّد على مستوى السنتر');

    const linkedDue = res.assistantDueRows.find((d) => d.assistantId === 'ast-linked');
    expect(linkedDue).toMatchObject({
      groupId: 'grp-1',
      calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
      studentsCount: 20,
      amount: '200.00', // 10 * 20
    });

    const centerMonthly = res.assistantMonthlyRows.find((r) => r.assistantId === 'ast-center-wide');
    expect(centerMonthly).toMatchObject({
      totalDues: '275.00',
      remainingBalance: '275.00',
    });
  });

  it('calculates FIXED_PER_STUDENT and PER_ATTENDING_STUDENT center-wide when assistant has no linked groups', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [],
      activeAssistants: [
        {
          id: 'ast-active-students',
          calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
          rateValue: '5.00',
          customFormulaNote: null,
        },
        {
          id: 'ast-attending',
          calculationMethod: AssistantCalculationMethod.PER_ATTENDING_STUDENT,
          rateValue: '3.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      groupEnrolledStudentsMap: new Map([
        ['grp-1', 40],
        ['grp-2', 60],
      ]),
      groupAttendancesCount: new Map([
        ['grp-1', 120],
        ['grp-2', 80],
      ]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);

    const activeDue = res.assistantDueRows.find((d) => d.assistantId === 'ast-active-students');
    expect(activeDue).toMatchObject({
      groupId: null,
      calculationMethod: AssistantCalculationMethod.FIXED_PER_STUDENT,
      studentsCount: 100,
      amount: '500.00',
    });
    expect(activeDue?.calculationBreakdown).toContain('100 طالب/اشتراك نشط على مستوى السنتر');

    const attendingDue = res.assistantDueRows.find((d) => d.assistantId === 'ast-attending');
    expect(attendingDue).toMatchObject({
      groupId: null,
      calculationMethod: AssistantCalculationMethod.PER_ATTENDING_STUDENT,
      studentsCount: 200,
      amount: '600.00',
    });
    expect(attendingDue?.calculationBreakdown).toContain('200 حضور طالب فعلي على مستوى السنتر');
  });

  it('keeps DYNAMIC_MONTHLY assistant at 0 until manually set and preserves locked manual monthly salary', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [],
      activeAssistants: [
        {
          id: 'ast-dyn-unset',
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          rateValue: '0.00',
          customFormulaNote: null,
        },
        {
          id: 'ast-dyn-set',
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          rateValue: '0.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [
        {
          assistantId: 'ast-dyn-set',
          groupId: null,
          yearMonth: '2026-11',
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          amount: '1400.00',
          calculationBreakdown: 'راتب شهري محدد (1400 ج.م) — راتب نوفمبر',
          isLocked: true,
        },
      ],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [{ assistantId: 'ast-dyn-set', paidSum: '500.00' }],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const res = buildStaffSettlementBatch('2026-11', snap, createEmptyStudentBatch());

    const unsetRow = res.assistantMonthlyRows.find((r) => r.assistantId === 'ast-dyn-unset');
    expect(unsetRow).toMatchObject({
      totalDues: '0.00',
      remainingBalance: '0.00',
    });

    const setRow = res.assistantMonthlyRows.find((r) => r.assistantId === 'ast-dyn-set');
    expect(setRow).toMatchObject({
      totalDues: '1400.00',
      totalPaidOut: '500.00',
      remainingBalance: '900.00',
    });
    expect(setRow?.detailsNote).toContain('1400 ج.م');
  });

  it('counts 5 EGP per paid group subscription across 5 groups for the same student (and once per group on partial installments)', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [],
      activeAssistants: [
        {
          id: 'ast-shahd',
          calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
          rateValue: '5.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    // Same student enrolled in 5 groups paid all 5 (each group counted once in groupBilledStudentsMap)
    const allFivePaidBatch = createEmptyStudentBatch({
      groupBilledStudentsMap: new Map([
        ['grp-1', 1],
        ['grp-2', 1],
        ['grp-3', 1],
        ['grp-4', 1],
        ['grp-5', 1],
      ]),
    });

    const res5 = buildStaffSettlementBatch('2026-11', snap, allFivePaidBatch);
    expect(res5.assistantMonthlyRows[0]).toMatchObject({
      assistantId: 'ast-shahd',
      totalDues: '25.00', // 5 groups * 5 EGP
    });

    // Only 3 of the 5 groups paid
    const threePaidBatch = createEmptyStudentBatch({
      groupBilledStudentsMap: new Map([
        ['grp-1', 1],
        ['grp-2', 1],
        ['grp-3', 1],
      ]),
    });
    const res3 = buildStaffSettlementBatch('2026-11', snap, threePaidBatch);
    expect(res3.assistantMonthlyRows[0]).toMatchObject({
      assistantId: 'ast-shahd',
      totalDues: '15.00', // 3 groups * 5 EGP
    });
  });

  it('prevents group_assistants dues from double-adding on top of a locked manual global override', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [
        {
          assistantId: 'ast-1',
          groupId: 'grp-1',
          overrideCalculationMethod: AssistantCalculationMethod.FIXED_PER_SESSION,
          overrideRateValue: '100.00',
        },
      ],
      activeAssistants: [
        {
          id: 'ast-1',
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          rateValue: '0.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [
        {
          assistantId: 'ast-1',
          groupId: null,
          yearMonth: '2026-11',
          calculationMethod: AssistantCalculationMethod.DYNAMIC_MONTHLY,
          amount: '1400.00',
          calculationBreakdown: 'راتب شهري محدد (1400 ج.م)',
          isLocked: true,
        },
      ],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      executedSessionsByGroup: new Map([
        ['grp-1', [{ id: 's-1', groupId: 'grp-1', teacherId: 't-1' }] as any],
      ]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    expect(res.assistantDueRows.filter((r) => r.assistantId === 'ast-1')).toHaveLength(0);
    expect(res.assistantMonthlyRows[0]).toMatchObject({
      assistantId: 'ast-1',
      totalDues: '1400.00',
    });
  });

  it('discovers substitute teachers for FIXED_PER_SESSION from executed sessions even when payments belong to primary teacher', () => {
    const snap: any = {
      allGroups: [
        {
          id: 'grp-1',
          primaryTeacherId: 'tch-primary',
          isActive: true,
          monthlyPrice: '500.00',
        },
      ],
      allPolicies: [
        {
          groupId: 'grp-1',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: '200.00',
          centerSharePerStudent: '0.00',
          teacherPercentage: '0.00',
        },
      ],
      allGroupAssistants: [],
      activeAssistants: [],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      staffPaymentRows: [
        {
          groupId: 'grp-1',
          teacherId: 'tch-primary',
          studentId: 'stu-1',
          sessionRate: '200.00',
          gross: '500.00',
          teacherAmount: '0.00',
          unpricedGross: '500.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      executedSessionsByGroup: new Map([
        [
          'grp-1',
          [
            { id: 's-1', groupId: 'grp-1', teacherId: 'tch-primary' },
            { id: 's-2', groupId: 'grp-1', teacherId: 'tch-sub' },
          ] as any,
        ],
      ]),
      groupRevenueMap: new Map([['grp-1', 500]]),
      groupBilledStudentsMap: new Map([['grp-1', 1]]),
      groupStudentPaymentsMap: new Map([['grp-1', [500]]]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    const primaryDue = res.teacherDueRows.find((d) => d.teacherId === 'tch-primary')!;
    const subDue = res.teacherDueRows.find((d) => d.teacherId === 'tch-sub')!;

    expect(primaryDue).toMatchObject({
      executedSessionsCount: 1,
      grossGroupRevenue: '300.00',
      teacherAmount: '200.00',
      centerAmount: '100.00',
    });
    expect(subDue).toMatchObject({
      executedSessionsCount: 1,
      grossGroupRevenue: '200.00',
      teacherAmount: '200.00',
      centerAmount: '0.00',
    });
  });

  it('does not zero out primary teacher in multi-teacher FIXED_PER_SESSION when historical payments belong to a non-primary teacher', () => {
    const snap: any = {
      allGroups: [
        {
          id: 'grp-1',
          primaryTeacherId: 'tch-primary',
          isActive: true,
          monthlyPrice: '400.00',
        },
      ],
      allPolicies: [
        {
          groupId: 'grp-1',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: '200.00',
          centerSharePerStudent: '0.00',
          teacherPercentage: '0.00',
        },
      ],
      allGroupAssistants: [],
      activeAssistants: [],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      staffPaymentRows: [
        {
          groupId: 'grp-1',
          teacherId: 'tch-former',
          studentId: 'stu-1',
          sessionRate: '200.00',
          gross: '400.00',
          teacherAmount: '0.00',
          unpricedGross: '400.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      executedSessionsByGroup: new Map([
        [
          'grp-1',
          [
            { id: 's-1', groupId: 'grp-1', teacherId: 'tch-primary' },
            { id: 's-2', groupId: 'grp-1', teacherId: 'tch-primary' },
          ] as any,
        ],
      ]),
      groupRevenueMap: new Map([['grp-1', 400]]),
      groupBilledStudentsMap: new Map([['grp-1', 1]]),
      groupStudentPaymentsMap: new Map([['grp-1', [400]]]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    const primaryDue = res.teacherDueRows.find((d) => d.teacherId === 'tch-primary')!;
    const formerDue = res.teacherDueRows.find((d) => d.teacherId === 'tch-former')!;

    expect(primaryDue).toMatchObject({
      executedSessionsCount: 2,
      grossGroupRevenue: '400.00',
      teacherAmount: '400.00',
      centerAmount: '0.00',
    });
    expect(formerDue).toMatchObject({
      executedSessionsCount: 0,
      grossGroupRevenue: '0.00',
      teacherAmount: '0.00',
      centerAmount: '0.00',
    });
  });

  it('ignores zero-gross reversed FIXED_PER_SESSION payment rows when determining effectiveSessionRate', () => {
    const snap: any = {
      allGroups: [
        {
          id: 'grp-1',
          primaryTeacherId: 'tch-primary',
          isActive: true,
          monthlyPrice: '500.00',
        },
      ],
      allPolicies: [
        {
          groupId: 'grp-1',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
          teacherSharePerStudent: '200.00',
          centerSharePerStudent: '0.00',
          teacherPercentage: '0.00',
        },
      ],
      allGroupAssistants: [],
      activeAssistants: [],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      staffPaymentRows: [
        {
          groupId: 'grp-1',
          teacherId: 'tch-primary',
          studentId: 'stu-1',
          sessionRate: '500.00',
          gross: '0.00',
          teacherAmount: '0.00',
          unpricedGross: '0.00',
        },
        {
          groupId: 'grp-1',
          teacherId: 'tch-primary',
          studentId: 'stu-1',
          sessionRate: '200.00',
          gross: '1000.00',
          teacherAmount: '0.00',
          unpricedGross: '1000.00',
        },
      ],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      executedSessionsByGroup: new Map([
        [
          'grp-1',
          [
            { id: 's-1', groupId: 'grp-1', teacherId: 'tch-primary' },
            { id: 's-2', groupId: 'grp-1', teacherId: 'tch-primary' },
          ] as any,
        ],
      ]),
      groupRevenueMap: new Map([['grp-1', 1000]]),
      groupBilledStudentsMap: new Map([['grp-1', 1]]),
      groupStudentPaymentsMap: new Map([['grp-1', [1000]]]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    const primaryDue = res.teacherDueRows.find((d) => d.teacherId === 'tch-primary')!;
    expect(primaryDue).toMatchObject({
      executedSessionsCount: 2,
      grossGroupRevenue: '1000.00',
      teacherAmount: '400.00',
      centerAmount: '600.00',
    });
  });

  it('preserves frozenForMonth settlementPolicy on open teacher_dues instead of applying next-month group policy retroactively', () => {
    const snap: any = {
      allGroups: [
        {
          id: 'grp-1',
          primaryTeacherId: 'tch-1',
          isActive: true,
          monthlyPrice: '300.00', // updated for next month
        },
      ],
      allPolicies: [
        {
          groupId: 'grp-1',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: '180.00',
          centerSharePerStudent: '120.00',
          teacherPercentage: '0.00',
        },
      ],
      allGroupAssistants: [],
      activeAssistants: [],
      existingTeacherDues: [
        {
          teacherId: 'tch-1',
          groupId: 'grp-1',
          yearMonth: '2026-11',
          executedSessionsCount: 0,
          studentsCount: 0,
          grossGroupRevenue: '0.00',
          teacherAmount: '0.00',
          centerAmount: '0.00',
          isLocked: false,
          settlementPolicy: {
            revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
            teacherShare: 120,
            centerShare: 80,
            teacherPercentage: 0,
            partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
            frozenForMonth: true,
            frozenMonthlyPrice: 200,
          },
        },
      ],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      groupRevenueMap: new Map([['grp-1', 200]]),
      groupBilledStudentsMap: new Map([['grp-1', 1]]),
      groupStudentPaymentsMap: new Map([['grp-1', [200]]]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    expect(res.teacherDueRows[0]).toMatchObject({
      teacherAmount: '120.00',
      centerAmount: '80.00',
      settlementPolicy: expect.objectContaining({
        teacherShare: 120,
        centerShare: 80,
        frozenForMonth: true,
        frozenMonthlyPrice: 200,
      }),
    });
  });

  it('persists rateValueSnapshot for SESSION_COMMISSION_PERCENT and skips partially locked assistant groups without double counting', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [
        {
          assistantId: 'ast-1',
          groupId: 'grp-locked',
          overrideCalculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
          overrideRateValue: '10.00',
        },
        {
          assistantId: 'ast-1',
          groupId: 'grp-open',
          overrideCalculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
          overrideRateValue: '10.00',
        },
      ],
      activeAssistants: [
        {
          id: 'ast-1',
          calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
          rateValue: '10.00',
          customFormulaNote: null,
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [
        {
          assistantId: 'ast-1',
          groupId: 'grp-locked',
          yearMonth: '2026-11',
          calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
          rateValueSnapshot: '10.00',
          amount: '100.00',
          calculationBreakdown: 'مقفل',
          isLocked: true,
        },
      ],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const studentBatch = createEmptyStudentBatch({
      groupRevenueMap: new Map([
        ['grp-locked', 1000],
        ['grp-open', 500],
      ]),
    });

    const res = buildStaffSettlementBatch('2026-11', snap, studentBatch);
    const astDues = res.assistantDueRows.filter((d) => d.assistantId === 'ast-1');
    // Must NOT regenerate a duplicate row for grp-locked; only grp-open should be emitted
    expect(astDues).toHaveLength(1);
    expect(astDues[0]).toMatchObject({
      groupId: 'grp-open',
      amount: '50.00',
      rateValueSnapshot: '10.00',
    });
    expect(res.assistantMonthlyRows[0]).toMatchObject({
      assistantId: 'ast-1',
      totalDues: '150.00', // 100 locked + 50 open (NOT 250!)
    });
  });

  it('does not fabricate FIXED_MONTHLY dues for an assistant in open months strictly before their createdAt month', () => {
    const snap: any = {
      allGroups: [],
      allPolicies: [],
      allGroupAssistants: [],
      activeAssistants: [
        {
          id: 'ast-new',
          calculationMethod: AssistantCalculationMethod.FIXED_MONTHLY,
          rateValue: '2000.00',
          customFormulaNote: null,
          createdAt: new Date('2026-11-10T10:00:00Z'),
        },
      ],
      existingTeacherDues: [],
      existingTeacherRecords: [],
      existingAssistantDues: [],
      existingAssistantRecords: [],
      teacherPayoutsAgg: [],
      assistantPayoutsAgg: [],
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    };

    const res = buildStaffSettlementBatch('2026-09', snap, createEmptyStudentBatch());
    expect(res.assistantDueRows.filter((d) => d.assistantId === 'ast-new')).toHaveLength(0);
    expect(res.assistantMonthlyRows.filter((r) => r.assistantId === 'ast-new')).toHaveLength(0);
  });
});
