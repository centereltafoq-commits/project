import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { describe, expect, it, vi } from 'vitest';
import { auditOpenMonthPaymentSplits } from './group-payment-splits-audit.helper';

function createAuditMockDb(params: {
  closedStudentGroups?: Array<{ groupId: string }>;
  lockedDueGroups?: Array<{ groupId: string }>;
  priority?: PartialPaymentSplitPriority;
  allocRows: unknown[];
}) {
  let selectDistinctCall = 0;
  let selectCall = 0;

  return {
    selectDistinct: vi.fn(() => {
      selectDistinctCall += 1;
      const rows =
        selectDistinctCall === 1
          ? (params.closedStudentGroups ?? [])
          : (params.lockedDueGroups ?? []);
      return {
        from: () => ({
          where: async () => rows,
        }),
      };
    }),
    select: vi.fn(() => {
      selectCall += 1;
      if (selectCall === 1) {
        return {
          from: () => ({
            where: () => ({
              limit: async () =>
                params.priority ? [{ priority: params.priority }] : [],
            }),
          }),
        };
      }
      return {
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              leftJoin: () => ({
                where: () => ({
                  orderBy: async () => params.allocRows,
                }),
              }),
            }),
          }),
        }),
      };
    }),
  };
}

describe('auditOpenMonthPaymentSplits', () => {
  it('detects receipts whose teacherAmount differs from the group current policy (e.g. 120/80 vs 130/70)', async () => {
    const db = createAuditMockDb({
      priority: PartialPaymentSplitPriority.TEACHER_FIRST,
      allocRows: [
        // Mismatched receipt: policy is 130/70, stored is 120/80
        {
          id: 'alloc-1',
          paymentId: 'pay-1',
          groupId: 'grp-7106',
          studentId: 'stu-1',
          reversesPaymentId: null,
          allocatedAmount: '200.00',
          teacherAmount: '120.00',
          sessionRate: null,
          groupCode: 'GRP-7106',
          groupName: 'مجموعه رابعه ابتدائى 1 رياضه على',
          primaryTeacherId: 'tch-1',
          monthlyPrice: '200.00',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '130.00',
          centerSharePerStudent: '70.00',
          teacherPercentage: '0.00',
        },
        // Already matching receipt: policy is 130/70, stored is 130/70
        {
          id: 'alloc-2',
          paymentId: 'pay-2',
          groupId: 'grp-7106',
          studentId: 'stu-2',
          reversesPaymentId: null,
          allocatedAmount: '200.00',
          teacherAmount: '130.00',
          sessionRate: null,
          groupCode: 'GRP-7106',
          groupName: 'مجموعه رابعه ابتدائى 1 رياضه على',
          primaryTeacherId: 'tch-1',
          monthlyPrice: '200.00',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '130.00',
          centerSharePerStudent: '70.00',
          teacherPercentage: '0.00',
        },
      ],
    });

    const result = await auditOpenMonthPaymentSplits(db as any, '2026-12');
    expect(result.mismatchedSplitGroupsCount).toBe(1);
    expect(result.mismatchedSplitReceiptsCount).toBe(1);
    expect(result.affectedSplitGroups[0]).toMatchObject({
      groupId: 'grp-7106',
      groupCode: 'GRP-7106',
      affectedReceiptsCount: 1,
      teacherSharePerStudent: 130,
      centerSharePerStudent: 70,
      policySummaryLabel: '130 ج.م مدرس / 70 ج.م سنتر',
    });
  });

  it('skips groups whose month is closed or locked', async () => {
    const db = createAuditMockDb({
      closedStudentGroups: [{ groupId: 'grp-closed' }],
      allocRows: [
        {
          id: 'alloc-closed',
          paymentId: 'pay-closed',
          groupId: 'grp-closed',
          studentId: 'stu-1',
          reversesPaymentId: null,
          allocatedAmount: '200.00',
          teacherAmount: '120.00',
          sessionRate: null,
          groupCode: 'GRP-CLOSED',
          groupName: 'مجموعة مغلقة',
          primaryTeacherId: 'tch-1',
          monthlyPrice: '200.00',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: '130.00',
          centerSharePerStudent: '70.00',
          teacherPercentage: '0.00',
        },
      ],
    });

    const result = await auditOpenMonthPaymentSplits(db as any, '2026-11');
    expect(result.mismatchedSplitGroupsCount).toBe(0);
    expect(result.mismatchedSplitReceiptsCount).toBe(0);
  });

  it('ignores cleanly balanced reversed payment pairs without false positives', async () => {
    const db = createAuditMockDb({
      allocRows: [
        {
          id: 'alloc-orig',
          paymentId: 'pay-orig',
          groupId: 'grp-1',
          studentId: 'stu-1',
          reversesPaymentId: null,
          allocatedAmount: '200.00',
          teacherAmount: '120.00',
          sessionRate: null,
          groupCode: 'GRP-1',
          groupName: 'رياضيات',
          primaryTeacherId: 'tch-1',
          monthlyPrice: '200.00',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: '130.00',
          centerSharePerStudent: '70.00',
          teacherPercentage: '0.00',
        },
        {
          id: 'alloc-rev',
          paymentId: 'pay-rev',
          groupId: 'grp-1',
          studentId: 'stu-1',
          reversesPaymentId: 'pay-orig',
          allocatedAmount: '-200.00',
          teacherAmount: '-120.00',
          sessionRate: null,
          groupCode: 'GRP-1',
          groupName: 'رياضيات',
          primaryTeacherId: 'tch-1',
          monthlyPrice: '200.00',
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: '130.00',
          centerSharePerStudent: '70.00',
          teacherPercentage: '0.00',
        },
      ],
    });

    const result = await auditOpenMonthPaymentSplits(db as any, '2026-12');
    expect(result.mismatchedSplitReceiptsCount).toBe(0);
  });
});
