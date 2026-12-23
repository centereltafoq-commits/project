import { describe, expect, it } from 'vitest';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import {
  assistantPayouts,
  centerRevenues,
  expenses,
  payments,
  teacherPayouts,
} from '../../../database/schemas';
import { DailyLedgerRepository } from './daily-ledger.repository';

function serializeSqlNodes(node: unknown): string {
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') {
    return (node as any).name;
  }
  if ('value' in node) return String((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('DailyLedgerRepository - Strict Month Isolation', () => {
  it('always isolates all 5 ledger tables strictly by year_month for both monthly and daily queries', async () => {
    const capturedWheres: Array<{ table: unknown; whereText: string }> = [];

    const mockDb = {
      select: () => ({
        from: (table: unknown) => ({
          innerJoin: () => ({
            leftJoin: () => ({
              where: (cond: unknown) => {
                capturedWheres.push({ table, whereText: serializeSqlNodes(cond) });
                return { orderBy: async () => [] };
              },
            }),
          }),
          leftJoin: () => ({
            where: (cond: unknown) => {
              capturedWheres.push({ table, whereText: serializeSqlNodes(cond) });
              return { orderBy: async () => [] };
            },
          }),
        }),
      }),
    };

    const repo = new DailyLedgerRepository(mockDb as any);
    await repo.getDailyLedger({ yearMonth: '2026-10' });

    expect(capturedWheres).toHaveLength(5);
    for (const entry of capturedWheres) {
      expect(entry.whereText).toContain('year_month');
      expect(entry.whereText).toContain('2026-10');
      expect(entry.whereText).not.toContain('2026-10-01');
      expect(entry.whereText).not.toContain('2026-10-31');
    }

    // Even when date belongs to the same calendar month (2026-12-15 inside 2026-12),
    // year_month MUST remain enforced so cross-month receipts (e.g. 2026-11) never leak into 2026-12.
    capturedWheres.length = 0;
    await repo.getDailyLedger({ yearMonth: '2026-12', date: '2026-12-15' });
    expect(capturedWheres).toHaveLength(5);
    for (const entry of capturedWheres) {
      expect(entry.whereText).toContain('year_month');
      expect(entry.whereText).toContain('2026-12');
      expect(entry.whereText).toContain('2026-12-15');
    }

    capturedWheres.length = 0;
    await repo.getDailyLedger({ yearMonth: '2026-11', date: '2026-12-15' });
    expect(capturedWheres).toHaveLength(5);
    expect(capturedWheres.find((c) => c.table === payments)?.whereText).toContain('year_month');
    expect(capturedWheres.find((c) => c.table === payments)?.whereText).toContain('2026-11');
    expect(capturedWheres.find((c) => c.table === payments)?.whereText).toContain('2026-12-15');
    expect(capturedWheres.find((c) => c.table === teacherPayouts)?.whereText).toContain('year_month');
    expect(capturedWheres.find((c) => c.table === assistantPayouts)?.whereText).toContain('year_month');
    expect(capturedWheres.find((c) => c.table === expenses)?.whereText).toContain('year_month');
    expect(capturedWheres.find((c) => c.table === centerRevenues)?.whereText).toContain('year_month');
  });

  it('restricts ledger queries to student payments and masks netCashFlow for FINANCE_COLLECT_PAYMENT without FINANCE_VIEW', async () => {
    const queriedTables: unknown[] = [];

    const mockDb = {
      select: () => ({
        from: (table: unknown) => {
          queriedTables.push(table);
          return {
            innerJoin: () => ({
              leftJoin: () => ({
                where: () => ({
                  orderBy: async () => [
                    {
                      id: 'pay-1',
                      receiptNumber: 'REC-001',
                      yearMonth: '2026-11',
                      amount: '600.00',
                      paymentDate: '2026-11-10',
                      paymentMethod: 'CASH',
                      notes: null,
                      createdAt: new Date('2026-11-10T10:00:00Z'),
                      studentName: 'أحمد علي',
                      studentCode: 'ST-001',
                      receivedByName: 'أسيستنت التحصيل',
                    },
                  ],
                }),
              }),
            }),
            leftJoin: () => ({
              where: () => ({
                orderBy: async () => [],
              }),
            }),
          };
        },
      }),
    };

    const repo = new DailyLedgerRepository(mockDb as any);
    const ledger = await repo.getDailyLedger(
      { yearMonth: '2026-11' },
      {
        id: 'ast-1',
        email: '01099887766@assistant.local',
        fullName: 'أسيستنت',
        roleCode: SystemRole.ASSISTANT,
        permissions: [PERMISSIONS.FINANCE_COLLECT_PAYMENT],
      },
    );

    expect(queriedTables).toEqual([payments, centerRevenues]);
    expect(ledger.summary.paymentsTotal).toBe(600);
    expect(ledger.summary.totalInflow).toBe(600);
    expect(ledger.summary.totalOutflow).toBe(0);
    expect(ledger.summary.netCashFlow).toBe(0);
    expect(ledger.daysSummary[0]?.netCashFlow).toBe(0);
    expect(ledger.entries).toHaveLength(1);
  });

  it('reduces totalInflow on receipt reversals and reduces totalOutflow on payout reversals instead of inflating the opposite side', async () => {
    const mockDb = {
      select: () => ({
        from: (table: unknown) => {
          const rows =
            table === payments
              ? [
                  {
                    id: 'pay-1',
                    receiptNumber: 'RCP-1',
                    yearMonth: '2026-11',
                    amount: '103460.00',
                    paymentDate: '2026-12-07',
                    paymentMethod: 'CASH',
                    notes: null,
                    createdAt: new Date('2026-12-07T10:00:00Z'),
                    studentName: 'طالب 1',
                    studentCode: 'ST-1',
                    receivedByName: 'موظف',
                  },
                  {
                    id: 'pay-rev',
                    receiptNumber: 'REV-RCP-1',
                    yearMonth: '2026-11',
                    amount: '-5660.00',
                    paymentDate: '2026-12-07',
                    paymentMethod: 'CASH',
                    notes: 'عكس',
                    createdAt: new Date('2026-12-07T11:00:00Z'),
                    studentName: 'طالب 1',
                    studentCode: 'ST-1',
                    receivedByName: 'موظف',
                  },
                ]
              : table === teacherPayouts
                ? [
                    {
                      id: 'tp-1',
                      referenceNumber: 'PAY-1',
                      yearMonth: '2026-12',
                      amount: '1000.00',
                      payoutDate: '2026-12-07',
                      paymentMethod: 'CASH',
                      notes: null,
                      createdAt: new Date('2026-12-07T12:00:00Z'),
                      teacherName: 'أ. علي',
                      teacherCode: 'TCH-1',
                      paidByName: 'مدير',
                    },
                    {
                      id: 'tp-rev',
                      referenceNumber: 'REV-PAY-1',
                      yearMonth: '2026-12',
                      amount: '-400.00',
                      payoutDate: '2026-12-07',
                      paymentMethod: 'CASH',
                      notes: 'عكس صرف',
                      createdAt: new Date('2026-12-07T13:00:00Z'),
                      teacherName: 'أ. علي',
                      teacherCode: 'TCH-1',
                      paidByName: 'مدير',
                    },
                  ]
                : [];
          return {
            innerJoin: () => ({
              leftJoin: () => ({
                where: () => ({
                  orderBy: async () => rows,
                }),
              }),
            }),
            leftJoin: () => ({
              where: () => ({
                orderBy: async () => rows,
              }),
            }),
          };
        },
      }),
    };

    const repo = new DailyLedgerRepository(mockDb as any);
    const ledger = await repo.getDailyLedger({ yearMonth: '2026-12' });

    expect(ledger.summary.paymentsTotal).toBe(97800);
    expect(ledger.summary.totalInflow).toBe(97800);
    expect(ledger.summary.teacherPayoutsTotal).toBe(600);
    expect(ledger.summary.totalOutflow).toBe(600);
    expect(ledger.summary.netCashFlow).toBe(97200);
    expect(ledger.daysSummary[0]).toMatchObject({
      paymentsCount: 1,
      teacherPayoutsCount: 1,
      totalInflow: 97800,
      totalOutflow: 600,
      netCashFlow: 97200,
    });
    expect(ledger.summary.paymentsCount).toBe(1);
    expect(ledger.summary.teacherPayoutsCount).toBe(1);
  });
});
