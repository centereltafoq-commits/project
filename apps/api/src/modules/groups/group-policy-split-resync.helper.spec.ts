import { ConflictException } from '@nestjs/common';
import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { describe, expect, it, vi } from 'vitest';
import { resyncOpenMonthPaymentSplitsInTx } from './group-policy-split-resync.helper';

function createMockTx(options: {
  selectQueue: unknown[];
  payoutRows?: unknown[];
}) {
  const selectQueue = [...options.selectQueue];
  const updates: Array<{ set: Record<string, unknown> }> = [];

  const nextSelectResult = () => {
    if (selectQueue.length === 0) return [];
    return selectQueue.shift();
  };

  const makeSelectBuilder = () => {
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    builder.from = chain;
    builder.innerJoin = chain;
    builder.leftJoin = chain;
    builder.where = chain;
    builder.orderBy = chain;
    builder.limit = chain;
    builder.groupBy = chain;
    builder.then = (resolve: (val: unknown) => unknown) =>
      Promise.resolve(nextSelectResult()).then(resolve);
    return builder;
  };

  const tx = {
    execute: vi.fn(async () => ({ rows: [] })),
    select: vi.fn(() => makeSelectBuilder()),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => {
        updates.push({ set: values });
        return {
          where: vi.fn(async () => []),
        };
      },
    })),
  };

  return { tx: tx as any, updates };
}

describe('resyncOpenMonthPaymentSplitsInTx', () => {
  it('recomputes open-month payment allocations from 120/80 to 160/40 and balances reversed pairs to zero', async () => {
    const { tx, updates } = createMockTx({
      selectQueue: [
        [], // closedStudentRecord
        [], // lockedDue
        [{ priority: PartialPaymentSplitPriority.TEACHER_FIRST }], // systemSettings
        [], // openGroupDues
        [
          // Reversed original + rebalanced reversal (must cancel to exact 0)
          {
            id: 'alloc-rev-orig',
            paymentId: 'pay-rev-orig',
            studentId: 'stu-1',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '200.00',
            teacherAmount: '120.00',
            sessionRate: null,
          },
          {
            id: 'alloc-rev-entry',
            paymentId: 'pay-rev-entry',
            studentId: 'stu-1',
            reversesPaymentId: 'pay-rev-orig',
            teacherId: 'tch-1',
            allocatedAmount: '-200.00',
            teacherAmount: '-80.00', // old rebalanced amount
            sessionRate: null,
          },
          // Active full payment (200 EGP -> 160 teacher / 40 center)
          {
            id: 'alloc-active-1',
            paymentId: 'pay-active-1',
            studentId: 'stu-1',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '200.00',
            teacherAmount: '120.00',
            sessionRate: null,
          },
          // Student 2 paid in 2 installments: 100 then 100 under TEACHER_FIRST (100 then 60)
          {
            id: 'alloc-active-2a',
            paymentId: 'pay-active-2a',
            studentId: 'stu-2',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '100.00',
            teacherAmount: '100.00',
            sessionRate: null,
          },
          {
            id: 'alloc-active-2b',
            paymentId: 'pay-active-2b',
            studentId: 'stu-2',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '100.00',
            teacherAmount: '20.00',
            sessionRate: null,
          },
        ],
        [], // teacherPayouts (no payouts yet)
      ],
    });

    const result = await resyncOpenMonthPaymentSplitsInTx(tx, {
      groupId: 'grp-1',
      yearMonth: '2026-12',
      primaryTeacherId: 'tch-1',
      monthlyPrice: 200,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        teacherSharePerStudent: 160,
        centerSharePerStudent: 40,
        teacherPercentage: 0,
      },
    });

    // 1 groupMonthlyPricings update + 3 changed allocations (rev-entry, active-1, active-2b)
    expect(result.updatedAllocationsCount).toBe(3);
    const allocUpdates = updates.slice(1).map((u) => u.set);
    expect(allocUpdates).toEqual([
      { teacherId: 'tch-1', teacherAmount: '-120.00', sessionRate: null },
      { teacherId: 'tch-1', teacherAmount: '160.00', sessionRate: null },
      { teacherId: 'tch-1', teacherAmount: '60.00', sessionRate: null },
    ]);
  });

  it('rejects resync when the month is already closed or locked', async () => {
    const { tx } = createMockTx({
      selectQueue: [
        [{ id: 'closed-rec-1' }], // closedStudentRecord
        [], // lockedDue
      ],
    });

    await expect(
      resyncOpenMonthPaymentSplitsInTx(tx, {
        groupId: 'grp-1',
        yearMonth: '2026-11',
        primaryTeacherId: 'tch-1',
        monthlyPrice: 200,
        policy: {
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: 160,
          centerSharePerStudent: 40,
        },
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects resync when lowering teacher share drops dues below already paid-out teacher payouts', async () => {
    const { tx, updates } = createMockTx({
      selectQueue: [
        [], // closedStudentRecord
        [], // lockedDue
        [{ priority: PartialPaymentSplitPriority.CENTER_FIRST }], // systemSettings
        [
          {
            id: 'due-1',
            teacherId: 'tch-1',
            executedSessionsCount: 4,
            teacherAmount: '160.00',
            settlementPolicy: null,
          },
        ], // openGroupDues
        [
          {
            id: 'alloc-1',
            paymentId: 'pay-1',
            studentId: 'stu-1',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '200.00',
            teacherAmount: '160.00',
            sessionRate: null,
          },
        ], // allocRows
        [{ teacherId: 'tch-1', groupId: 'grp-1', amount: '150.00' }], // teacherPayouts (already paid 150!)
        [{ teacherId: 'tch-1', totalDues: '160.00', isClosed: false }], // teacherMonthlyRecords
        [{ id: 'tch-1', fullName: 'أ/ أحمد' }], // teachers
      ],
    });

    await expect(
      resyncOpenMonthPaymentSplitsInTx(tx, {
        groupId: 'grp-1',
        yearMonth: '2026-12',
        primaryTeacherId: 'tch-1',
        monthlyPrice: 200,
        policy: {
          revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
          teacherSharePerStudent: 100, // drops to 100 < 150 already paid out!
          centerSharePerStudent: 100,
        },
      }),
    ).rejects.toThrow(ConflictException);

    // Ensure no payment_allocations row was mutated (only groupMonthlyPricings ran before guard inside rolled-back tx)
    expect(updates.length).toBe(1);
  });

  it('sets sessionRate and nulls teacherAmount when switching to FIXED_PER_SESSION', async () => {
    const { tx, updates } = createMockTx({
      selectQueue: [
        [], // closedStudentRecord
        [], // lockedDue
        [{ priority: PartialPaymentSplitPriority.CENTER_FIRST }],
        [], // openGroupDues
        [
          {
            id: 'alloc-1',
            paymentId: 'pay-1',
            studentId: 'stu-1',
            reversesPaymentId: null,
            teacherId: 'tch-1',
            allocatedAmount: '200.00',
            teacherAmount: '120.00',
            sessionRate: null,
          },
        ],
        [], // teacherPayouts
      ],
    });

    const result = await resyncOpenMonthPaymentSplitsInTx(tx, {
      groupId: 'grp-1',
      yearMonth: '2026-12',
      primaryTeacherId: 'tch-1',
      monthlyPrice: 200,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
        teacherSharePerStudent: 400,
        centerSharePerStudent: 0,
      },
    });

    expect(result.updatedAllocationsCount).toBe(1);
    expect(updates[1]?.set).toEqual({
      teacherId: 'tch-1',
      teacherAmount: null,
      sessionRate: '400.00',
    });
  });
});
