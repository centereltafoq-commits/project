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
});
