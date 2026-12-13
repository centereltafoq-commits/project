import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AssistantCalculationMethod } from '@edu-center/shared';
import {
  assistantDues,
  assistantMonthlyRecords,
  paymentAllocations,
  studentMonthlyRecords,
} from '../../../database/schemas';
import { reconcileClosedPaidAssistantDues } from './closed-paid-assistant-dues.util';

function createMockTx(byTable: Map<unknown, unknown[]>) {
  const updated: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  return {
    updated,
    select: () => ({
      from: (table: unknown) => {
        const rows = byTable.get(table) ?? [];
        const chain: any = {
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          groupBy: () => chain,
          limit: () => chain,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          updated.push({ table, values });
        }),
      }),
    }),
  };
}

describe('reconcileClosedPaidAssistantDues', () => {
  it('updates closed-month SESSION_COMMISSION_PERCENT assistant dues when late payments arrive', async () => {
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          assistantDues,
          [
            {
              id: 'ad-1',
              assistantId: 'ast-1',
              groupId: 'grp-1',
              yearMonth: '2026-10',
              calculationMethod: AssistantCalculationMethod.SESSION_COMMISSION_PERCENT,
              rateValueSnapshot: '10.00',
              studentsCount: 1,
              amount: '50.00',
              calculationBreakdown: '10% من 500',
              isLocked: true,
            },
          ],
        ],
        [studentMonthlyRecords, [{ groupId: 'grp-1', count: 2 }]],
        [paymentAllocations, [{ groupId: 'grp-1', grossSum: '800.00' }]],
        [
          assistantMonthlyRecords,
          [
            {
              id: 'amr-1',
              assistantId: 'ast-1',
              yearMonth: '2026-10',
              totalDues: '50.00',
              totalPaidOut: '0.00',
              remainingBalance: '50.00',
              isClosed: true,
            },
          ],
        ],
      ]),
    );

    await reconcileClosedPaidAssistantDues(tx as any, '2026-10', ['grp-1']);

    const dueUpdate = tx.updated.find((u) => u.table === assistantDues);
    const monthlyUpdate = tx.updated.find((u) => u.table === assistantMonthlyRecords);
    expect(dueUpdate?.values).toMatchObject({ amount: '80.00' });
    expect(monthlyUpdate?.values).toMatchObject({
      totalDues: '80.00',
      remainingBalance: '80.00',
    });
  });

  it('throws ConflictException when a closed-month payment reversal would drop assistant dues below totalPaidOut', async () => {
    const tx = createMockTx(
      new Map<unknown, unknown[]>([
        [
          assistantDues,
          [
            {
              id: 'ad-1',
              assistantId: 'ast-1',
              groupId: 'grp-1',
              yearMonth: '2026-10',
              calculationMethod: AssistantCalculationMethod.PER_PAID_STUDENT,
              rateValueSnapshot: '10.00',
              studentsCount: 3,
              amount: '30.00',
              calculationBreakdown: '10 ج.م × 3 طالب مسدّد',
              isLocked: true,
            },
          ],
        ],
        [studentMonthlyRecords, [{ groupId: 'grp-1', count: 2 }]],
        [paymentAllocations, []],
        [
          assistantMonthlyRecords,
          [
            {
              id: 'amr-1',
              assistantId: 'ast-1',
              yearMonth: '2026-10',
              totalDues: '30.00',
              totalPaidOut: '30.00',
              remainingBalance: '0.00',
              isClosed: true,
            },
          ],
        ],
      ]),
    );

    await expect(
      reconcileClosedPaidAssistantDues(tx as any, '2026-10', ['grp-1']),
    ).rejects.toThrow(ConflictException);
  });
});
