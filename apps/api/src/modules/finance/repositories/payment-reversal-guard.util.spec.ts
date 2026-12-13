import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  AssistantCalculationMethod,
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistantPayouts,
  assistants,
  groups,
  paymentAllocations,
  systemSettings,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import {
  assertPaymentReversalDoesNotOverpayTeachers,
  checkPaymentReversalAssistantPayoutConflict,
  checkPaymentReversalTeacherPayoutConflict,
} from './payment-reversal-guard.util';

function createMockExecutor(byTable: Map<unknown, unknown[]>) {
  return {
    select: () => ({
      from: (table: unknown) => {
        const rows = byTable.get(table) ?? [];
        const chain: any = {
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          groupBy: async () => rows,
          limit: async () => rows,
          then: (resolve: (value: unknown) => unknown, reject: (reason?: unknown) => unknown) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      },
    }),
  };
}

describe('payment-reversal-guard.util', () => {
  const baseGroup = {
    id: 'grp-1',
    name: 'كيمياء 3ث',
    primaryTeacherId: 'tch-1',
    monthlyPrice: '150.00',
    teacherName: 'أ. أحمد علي',
    revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
    teacherSharePerStudent: '30.00',
    centerSharePerStudent: '120.00',
    teacherPercentage: '0.00',
  };

  it('allows reversal immediately when affected teachers have no payouts in that month', async () => {
    const byTable = new Map<unknown, unknown[]>([
      [groups, [baseGroup]],
      [teacherPayouts, []],
    ]);

    const conflict = await checkPaymentReversalTeacherPayoutConflict({
      executor: createMockExecutor(byTable) as any,
      paymentId: 'pay-1',
      yearMonth: '2026-12',
      allocations: [{ groupId: 'grp-1', allocatedAmount: '150.00' }],
    });

    expect(conflict).toBeNull();
  });

  it('allows reversal when post-reversal teacher dues still cover existing payouts', async () => {
    // Before reversal: 3 students paid 150 each -> teacher due = 90. Teacher paid out = 50.
    // Reversing 1 student leaves 2 students paying 150 each -> teacher due = 60 >= 50 -> SAFE.
    const byTable = new Map<unknown, unknown[]>([
      [groups, [baseGroup]],
      [teacherPayouts, [{ teacherId: 'tch-1', groupId: 'grp-1', amount: '50.00' }]],
      [systemSettings, [{ partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST }]],
      [
        teacherDues,
        [
          {
            teacherId: 'tch-1',
            groupId: 'grp-1',
            executedSessionsCount: 4,
            teacherAmount: '90.00',
            isLocked: false,
          },
        ],
      ],
      [
        teacherMonthlyRecords,
        [{ teacherId: 'tch-1', totalDues: '90.00', totalPaidOut: '50.00', isClosed: false }],
      ],
      [
        paymentAllocations,
        [
          { groupId: 'grp-1', studentId: 'stu-2', paidSum: '150.00' },
          { groupId: 'grp-1', studentId: 'stu-3', paidSum: '150.00' },
        ],
      ],
    ]);

    await expect(
      assertPaymentReversalDoesNotOverpayTeachers({
        executor: createMockExecutor(byTable) as any,
        paymentId: 'pay-1',
        yearMonth: '2026-12',
        allocations: [{ groupId: 'grp-1', allocatedAmount: '150.00' }],
      }),
    ).resolves.toBeUndefined();
  });

  it('blocks reversal when group-specific teacher payout exceeds projected post-reversal group dues', async () => {
    // Before reversal: 2 students paid 150 each -> teacher due = 60. Teacher paid out = 60 on grp-1.
    // Reversing 1 student leaves 1 student -> teacher due = 30 < 60 -> BLOCKED!
    const byTable = new Map<unknown, unknown[]>([
      [groups, [baseGroup]],
      [teacherPayouts, [{ teacherId: 'tch-1', groupId: 'grp-1', amount: '60.00' }]],
      [systemSettings, [{ partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST }]],
      [
        teacherDues,
        [
          {
            teacherId: 'tch-1',
            groupId: 'grp-1',
            executedSessionsCount: 4,
            teacherAmount: '60.00',
            isLocked: false,
          },
        ],
      ],
      [
        teacherMonthlyRecords,
        [{ teacherId: 'tch-1', totalDues: '60.00', totalPaidOut: '60.00', isClosed: false }],
      ],
      [paymentAllocations, [{ groupId: 'grp-1', studentId: 'stu-2', paidSum: '150.00' }]],
    ]);

    await expect(
      assertPaymentReversalDoesNotOverpayTeachers({
        executor: createMockExecutor(byTable) as any,
        paymentId: 'pay-1',
        yearMonth: '2026-12',
        allocations: [{ groupId: 'grp-1', allocatedAmount: '150.00' }],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks reversal when a general (groupId=null) teacher payout exceeds projected monthly teacher dues', async () => {
    // Teacher had totalDues = 60 across groups and received a general payout of 50 (groupId: null).
    // Reversing drops grp-1 teacherAmount from 30 -> 0, so projected totalDues = 30 < 50 -> BLOCKED!
    const byTable = new Map<unknown, unknown[]>([
      [groups, [baseGroup]],
      [teacherPayouts, [{ teacherId: 'tch-1', groupId: null, amount: '50.00' }]],
      [systemSettings, [{ partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST }]],
      [
        teacherDues,
        [
          {
            teacherId: 'tch-1',
            groupId: 'grp-1',
            executedSessionsCount: 4,
            teacherAmount: '30.00',
            isLocked: false,
          },
        ],
      ],
      [
        teacherMonthlyRecords,
        [{ teacherId: 'tch-1', totalDues: '60.00', totalPaidOut: '50.00', isClosed: false }],
      ],
      [paymentAllocations, []],
    ]);

    const conflict = await checkPaymentReversalTeacherPayoutConflict({
      executor: createMockExecutor(byTable) as any,
      paymentId: 'pay-1',
      yearMonth: '2026-12',
      allocations: [{ groupId: 'grp-1', allocatedAmount: '150.00' }],
    });

    expect(conflict).toContain('تم صرف (50 ج.م)');
    expect(conflict).toContain('أ. أحمد علي');
    expect(conflict).toContain('30 ج.م');
  });

  it('blocks payment reversal when an assistant with SESSION_COMMISSION_PERCENT or PER_PAID_STUDENT was already paid above projected dues', async () => {
    const byTable = new Map<unknown, unknown[]>([
      [
        assistantDues,
        [
          {
            assistantId: 'ast-1',
            groupId: 'grp-1',
            calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
            rateValueSnapshot: '10.00',
            amount: '30.00',
            studentsCount: 2,
            isLocked: false,
          },
        ],
      ],
      [assistants, [{ id: 'ast-1', fullName: 'شهد المساعدة', rateValue: '10.00' }]],
      [assistantPayouts, [{ assistantId: 'ast-1', amount: '25.00' }]],
      [
        assistantMonthlyRecords,
        [{ assistantId: 'ast-1', totalDues: '30.00', totalPaidOut: '25.00', isClosed: false }],
      ],
      [paymentAllocations, [{ groupId: 'grp-1', studentId: 'stu-2', paidSum: '150.00' }]],
    ]);

    // After reversing 150 EGP, grp-1 gross drops from 300 -> 150, commission drops from 30 -> 15 < 25 already paid!
    const conflict = await checkPaymentReversalAssistantPayoutConflict({
      executor: createMockExecutor(byTable) as any,
      paymentId: 'pay-1',
      yearMonth: '2026-12',
      allocations: [{ groupId: 'grp-1', allocatedAmount: '150.00' }],
    });

    expect(conflict).toContain('شهد المساعدة');
    expect(conflict).toContain('25');
  });
});
