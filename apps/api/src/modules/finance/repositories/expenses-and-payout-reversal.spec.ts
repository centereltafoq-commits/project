import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  assistantMonthlyRecords,
  assistantPayouts,
  auditLogs,
  expenses,
  studentMonthlyRecords,
  teacherMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import { ExpensesRepository } from './expenses.repository';
import { assertCalendarDateMonthOpen } from './finance-month-lock.util';
import { TeacherPayoutsRepository } from './teacher-payouts.repository';
import { AssistantPayoutsRepository } from './assistant-payouts.repository';

function serializeSqlNodes(node: unknown): string {
  if (Array.isArray(node)) return node.map(serializeSqlNodes).join(' ');
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return serializeSqlNodes((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('Step 3 Finance Invariants - Expenses Drawer, Late Payout Reversal & Calendar Date Lock', () => {
  it('preserves strict yearMonth filter in ExpensesRepository alongside expenseDate when filtering a specific day', async () => {
    const capturedWheres: string[] = [];
    const mockDb: any = {
      select: (fields: Record<string, unknown>) => {
        const isCount = 'total' in fields;
        const isCat = 'category' in fields && 'sum' in fields;
        const resultRows = isCount ? [{ total: 0, filteredSum: '0' }] : isCat ? [] : [];
        const chain: any = {
          from: () => chain,
          leftJoin: () => chain,
          where: (cond: unknown) => {
            capturedWheres.push(serializeSqlNodes(cond));
            return chain;
          },
          orderBy: () => chain,
          groupBy: () => chain,
          limit: () => chain,
          offset: () => chain,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(resultRows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new ExpensesRepository(mockDb);
    await repo.findPaginatedWithSummary({
      yearMonth: '2026-11',
      date: '2026-11-02',
      page: 1,
      limit: 25,
    });

    // Strict month isolation: main query & summary must keep both year_month = 2026-11 AND expense_date = 2026-11-02
    expect(capturedWheres[0]).toContain('expense_date');
    expect(capturedWheres[0]).toContain('2026-11-02');
    expect(capturedWheres[0]).toContain('year_month');
    expect(capturedWheres[0]).toContain('2026-11');
  });

  it('rejects backdated transactions whose calendar date falls in a closed month', async () => {
    const tx: any = {
      select: () => ({
        from: (table: unknown) => ({
          where: async () =>
            table === studentMonthlyRecords
              ? [{ isClosed: true }]
              : table === teacherMonthlyRecords
                ? [{ isClosed: true }]
                : table === assistantMonthlyRecords
                  ? []
                  : [],
        }),
      }),
    };

    await expect(
      assertCalendarDateMonthOpen(tx, '2026-10-25', '2026-11'),
    ).rejects.toThrow(ConflictException);
  });

  it('allows reversing a post-close late teacher payout on a closed month while still blocking pre-close payouts', async () => {
    const buildTx = (payoutCreatedAt: Date, closedAt: Date) => {
      let payoutSelectCount = 0;
      return {
        execute: vi.fn().mockResolvedValue({ rows: [] }),
        select: () => ({
          from: (table: unknown) => {
            const chain: any = {
              innerJoin: () => chain,
              leftJoin: () => chain,
              where: () => chain,
              orderBy: () => chain,
              for: () => chain,
              limit: () => chain,
              then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
                let rows: unknown[] = [];
                if (table === teacherPayouts) {
                  payoutSelectCount++;
                  if (payoutSelectCount === 1) {
                    rows = [
                      {
                        id: 'tp-1',
                        referenceNumber: 'TPY-1',
                        teacherId: 'tch-1',
                        teacherName: 'أ. علي',
                        teacherCode: 'TCH-1',
                        groupId: null,
                        groupName: null,
                        yearMonth: '2026-10',
                        amount: '100.00',
                        payoutDate: '2026-11-05',
                        paymentMethod: 'CASH',
                        notes: null,
                        reversesPayoutId: null,
                        createdAt: payoutCreatedAt,
                      },
                    ];
                  } else if (payoutSelectCount === 2) {
                    rows = []; // no existing reversal
                  } else {
                    rows = [{ paidSum: '0.00' }]; // remainingPaidAgg
                  }
                } else if (table === teacherMonthlyRecords) {
                  rows = [
                    {
                      id: 'tmr-1',
                      teacherId: 'tch-1',
                      yearMonth: '2026-10',
                      totalDues: '100.00',
                      totalPaidOut: '100.00',
                      remainingBalance: '0.00',
                      isClosed: true,
                    },
                  ];
                } else if (table === studentMonthlyRecords) {
                  rows = [{ closedAt }];
                } else if (table === auditLogs) {
                  rows = [];
                }
                return Promise.resolve(rows).then(resolve, reject);
              },
            };
            return chain;
          },
        }),
        insert: () => ({
          values: () => ({ returning: async () => [{ id: 'rev-tp-1' }] }),
        }),
        update: () => ({ set: () => ({ where: async () => undefined }) }),
      };
    };

    const closedAt = new Date('2026-11-01T10:00:00Z');
    const lateTx = buildTx(new Date('2026-11-05T10:00:00Z'), closedAt);
    const teacherRepo = new TeacherPayoutsRepository({
      transaction: async (cb: any) => cb(lateTx),
    } as any);

    await expect(teacherRepo.reverseTx('tp-1', { actorId: 'owner-1' })).resolves.toMatchObject({
      reversalId: 'rev-tp-1',
    });

    const preCloseTx = buildTx(new Date('2026-10-20T10:00:00Z'), closedAt);
    const teacherRepoBlocked = new TeacherPayoutsRepository({
      transaction: async (cb: any) => cb(preCloseTx),
    } as any);

    await expect(
      teacherRepoBlocked.reverseTx('tp-1', { actorId: 'owner-1' }),
    ).rejects.toThrow(ConflictException);
  });

  it('allows reversing a post-close late assistant payout on a closed month while still blocking pre-close payouts', async () => {
    const buildTx = (payoutCreatedAt: Date, closedAt: Date) => {
      let payoutSelectCount = 0;
      return {
        execute: vi.fn().mockResolvedValue({ rows: [] }),
        select: () => ({
          from: (table: unknown) => {
            const chain: any = {
              innerJoin: () => chain,
              leftJoin: () => chain,
              where: () => chain,
              orderBy: () => chain,
              for: () => chain,
              limit: () => chain,
              then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
                let rows: unknown[] = [];
                if (table === assistantPayouts) {
                  payoutSelectCount++;
                  if (payoutSelectCount === 1) {
                    rows = [
                      {
                        id: 'ap-1',
                        referenceNumber: 'APY-1',
                        assistantId: 'ast-1',
                        assistantName: 'سارة',
                        assistantCode: 'AST-1',
                        yearMonth: '2026-10',
                        amount: '50.00',
                        payoutDate: '2026-11-05',
                        paymentMethod: 'CASH',
                        notes: null,
                        reversesPayoutId: null,
                        createdAt: payoutCreatedAt,
                      },
                    ];
                  } else if (payoutSelectCount === 2) {
                    rows = [];
                  } else {
                    rows = [{ paidSum: '0.00' }];
                  }
                } else if (table === assistantMonthlyRecords) {
                  rows = [
                    {
                      id: 'amr-1',
                      assistantId: 'ast-1',
                      yearMonth: '2026-10',
                      totalDues: '50.00',
                      totalPaidOut: '50.00',
                      remainingBalance: '0.00',
                      isClosed: true,
                    },
                  ];
                } else if (table === studentMonthlyRecords) {
                  rows = [{ closedAt }];
                } else if (table === auditLogs) {
                  rows = [];
                }
                return Promise.resolve(rows).then(resolve, reject);
              },
            };
            return chain;
          },
        }),
        insert: () => ({
          values: () => ({ returning: async () => [{ id: 'rev-ap-1' }] }),
        }),
        update: () => ({ set: () => ({ where: async () => undefined }) }),
      };
    };

    const closedAt = new Date('2026-11-01T10:00:00Z');
    const lateTx = buildTx(new Date('2026-11-05T10:00:00Z'), closedAt);
    const asstRepo = new AssistantPayoutsRepository({
      transaction: async (cb: any) => cb(lateTx),
    } as any);

    await expect(asstRepo.reverseTx('ap-1', { actorId: 'owner-1' })).resolves.toMatchObject({
      reversalId: 'rev-ap-1',
    });

    const preCloseTx = buildTx(new Date('2026-10-20T10:00:00Z'), closedAt);
    const asstRepoBlocked = new AssistantPayoutsRepository({
      transaction: async (cb: any) => cb(preCloseTx),
    } as any);

    await expect(
      asstRepoBlocked.reverseTx('ap-1', { actorId: 'owner-1' }),
    ).rejects.toThrow(ConflictException);
  });
});
