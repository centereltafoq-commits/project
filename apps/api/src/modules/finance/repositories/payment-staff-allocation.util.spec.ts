import { describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import {
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  systemSettings,
  teacherDues,
} from '../../../database/schemas';
import {
  calculateCumulativeTeacherShare,
  computeRebalancedReversalTeacherShare,
  postStaffAllocation,
  resolveEffectiveCenterShare,
} from './payment-staff-allocation.util';

function createMockTx(byTable: Map<unknown, unknown[]>, inserted?: unknown[]) {
  return {
    select: () => ({
      from: (table: unknown) => {
        const rows = byTable.get(table) ?? [];
        const chain: any = {
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      },
    }),
    insert: () => ({
      values: vi.fn(async (val: unknown) => {
        inserted?.push(val);
      }),
    }),
  };
}

describe('payment-staff-allocation.util', () => {
  it('derives effective centerShare from monthlyPrice - teacherShare when centerShare is 0', () => {
    expect(resolveEffectiveCenterShare(0, 100, 150)).toBe(50);
    expect(resolveEffectiveCenterShare(40, 100, 150)).toBe(40);
    expect(resolveEffectiveCenterShare(0, 150, 150)).toBe(0);
    expect(resolveEffectiveCenterShare(0, 100, 0)).toBe(0);
  });

  it('rebalances reversal teacher share under TEACHER_FIRST so remaining newer partial receipt does not trap teacherAmount at 0', async () => {
    // Student paid Receipt 1 = 100 (teacherAmount = 100) and Receipt 2 = 50 (teacherAmount = 0).
    // Now reversing Receipt 1 (100): remaining gross is 50 -> under TEACHER_FIRST (teacherShare=100),
    // targetTeacherAfter(50) = 50, so reversed teacher share = 100 - 50 = 50 (NOT 100!).
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          groups,
          [
            {
              teacherId: 'tch-1',
              monthlyPrice: '150.00',
              method: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
              teacherShare: '100.00',
              centerShare: '50.00',
              teacherPercentage: '0.00',
            },
          ],
        ],
        [systemSettings, [{ priority: PartialPaymentSplitPriority.TEACHER_FIRST }]],
        [paymentAllocations, [{ gross: '150.00', teacher: '100.00' }]],
      ]),
    );

    const reversedTeacher = await computeRebalancedReversalTeacherShare(tx as any, {
      studentId: 'stu-1',
      groupId: 'grp-1',
      yearMonth: '2026-12',
      teacherId: 'tch-1',
      allocatedAmount: 100,
      recordedTeacherAmount: 100,
    });

    expect(reversedTeacher).toBe(50);
  });

  it('rebalances reversal teacher share under CENTER_FIRST (with omitted centerShare fallback) when older center-covering receipt is reversed', async () => {
    // Group monthlyPrice = 150, teacherShare = 100, centerShare = 0 (derived 50).
    // Student paid Receipt 1 = 50 (teacher = 0) and Receipt 2 = 50 (teacher = 50).
    // Reversing Receipt 1 (50): remaining gross = 50 -> under CENTER_FIRST (center=50),
    // targetTeacherAfter(50) = 0, so reversed teacher share = 50 - 0 = 50!
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          groups,
          [
            {
              teacherId: 'tch-1',
              monthlyPrice: '150.00',
              method: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
              teacherShare: '100.00',
              centerShare: '0.00',
              teacherPercentage: '0.00',
            },
          ],
        ],
        [systemSettings, [{ priority: PartialPaymentSplitPriority.CENTER_FIRST }]],
        [paymentAllocations, [{ gross: '100.00', teacher: '50.00' }]],
      ]),
    );

    const reversedTeacher = await computeRebalancedReversalTeacherShare(tx as any, {
      studentId: 'stu-1',
      groupId: 'grp-1',
      yearMonth: '2026-12',
      teacherId: 'tch-1',
      allocatedAmount: 50,
      recordedTeacherAmount: 0,
    });

    expect(reversedTeacher).toBe(50);
    expect(
      calculateCumulativeTeacherShare(50, {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        teacherShare: 100,
        centerShare: 50,
        teacherPercentage: 0,
        partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      }),
    ).toBe(0);
  });

  it('uses frozenForMonth settlementPolicy on open month payments instead of next-month updated financial_policies', async () => {
    const inserted: any[] = [];
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          groups,
          [
            {
              teacherId: 'tch-1',
              monthlyPrice: '300.00', // updated for next month
              method: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
              teacherShare: '180.00',
              centerShare: '120.00',
              teacherPercentage: '0.00',
            },
          ],
        ],
        [systemSettings, [{ priority: PartialPaymentSplitPriority.CENTER_FIRST }]],
        [
          teacherDues,
          [
            {
              teacherId: 'tch-1',
              groupId: 'grp-1',
              yearMonth: '2026-11',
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
        ],
        [paymentAllocations, [{ gross: '0.00', teacher: '0.00' }]],
      ]),
      inserted,
    );

    await postStaffAllocation(
      tx as any,
      {
        paymentId: 'pay-1',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        allocatedAmount: '200.00',
      },
      'stu-1',
      false,
    );

    // Under frozen policy (center=80, teacher=120), 200 EGP must give 120 to teacher (not 80 under new center=120!)
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      teacherAmount: '120.00',
    });
  });

  it('uses group_monthly_pricings policy on open month payments over default group policy', async () => {
    const inserted: any[] = [];
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          groups,
          [
            {
              teacherId: 'tch-1',
              monthlyPrice: '200.00',
              method: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
              teacherShare: '150.00',
              centerShare: '50.00',
              teacherPercentage: '0.00',
            },
          ],
        ],
        [systemSettings, [{ priority: PartialPaymentSplitPriority.CENTER_FIRST }]],
        [
          groupMonthlyPricings,
          [
            {
              groupId: 'grp-1',
              yearMonth: '2026-03',
              monthlyPrice: '300.00',
              monthlySessionsCount: 6,
              calculatedSessionPrice: '50.00',
              revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
              teacherSharePerStudent: '210.00',
              centerSharePerStudent: '90.00',
              teacherPercentage: '0.00',
            },
          ],
        ],
        [teacherDues, []],
        [paymentAllocations, [{ gross: '0.00', teacher: '0.00' }]],
      ]),
      inserted,
    );

    await postStaffAllocation(
      tx as any,
      {
        paymentId: 'pay-mar-1',
        groupId: 'grp-1',
        yearMonth: '2026-03',
        allocatedAmount: '300.00',
      },
      'stu-1',
      false,
    );

    // Under March custom pricing (center=90, teacher=210), 300 EGP gives 210 to teacher (not 250 under default center=50!)
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      teacherAmount: '210.00',
    });
  });
});
