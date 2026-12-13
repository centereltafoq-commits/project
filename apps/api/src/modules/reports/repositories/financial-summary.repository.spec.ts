import { describe, expect, it } from 'vitest';
import {
  assistantPayouts,
  expenses,
  payments,
  studentMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import { FinancialSummaryRepository } from './financial-summary.repository';

function createMockDb() {
  let executeIdx = 0;
  const executeResults = [
    { rows: [{ teacher_share: '6000.00', center_share: '3400.00' }] },
    { rows: [{ assistant_dues: '1900.00' }] },
  ];

  return {
    select: (fields: Record<string, unknown>) => ({
      from: (table: unknown) => ({
        where: () => {
          if (table === expenses) {
            return Object.assign(Promise.resolve([{ totalExpenses: '2600.00' }]), {
              groupBy: async () => [{ category: 'RENT', amount: '2500.00' }],
            });
          }
          if (table === studentMonthlyRecords) {
            return Promise.resolve([{ totalRevenue: '10000.00', totalReceivables: '1500.00' }]);
          }
          if (table === payments) {
            return Promise.resolve('totalCollected' in fields ? [{ totalCollected: '8800.00' }] : [{ collected: '8500.00' }]);
          }
          if (table === teacherPayouts) {
            return Promise.resolve([{ paid: '4000.00', totalPaidOut: '4300.00' }]);
          }
          if (table === assistantPayouts) {
            return Promise.resolve([{ paid: '1000.00', totalPaidOut: '1000.00' }]);
          }
          return Promise.resolve([]);
        },
      }),
    }),
    execute: async () => executeResults[executeIdx++] ?? { rows: [] },
  };
}

describe('FinancialSummaryRepository - Monthly Center Net Profit', () => {
  it('computes centerShare from SUM(teacher_dues.center_amount) and netCenterResult after deducting assistants and expenses', async () => {
    const repo = new FinancialSummaryRepository(createMockDb() as any);
    const report = await repo.getFinancialSummaryReport('2026-11');

    const ctrRow = report.data.find((r) => r.id === 'split-ctr');
    const netRow = report.data.find((r) => r.id === 'net-acc');
    const cashRow = report.data.find((r) => r.id === 'net-cash');
    const ctrKpi = report.summary.find((k) => k.key === 'ctrShare');
    const netKpi = report.summary.find((k) => k.key === 'net');

    // centerShare = 3400, actual assistant payouts = 1000, expenses = 2500 -> net = 3400 - 1000 - 2500 = -100
    expect(ctrRow?.amount).toBe(3400);
    expect(ctrKpi?.value).toBe(3400);
    expect(netRow?.amount).toBe(-100);
    expect(netKpi?.value).toBe(-100);
    expect(cashRow?.amount).toBe(900);
  });

  it('counts only positive issued receipts and payouts in daily financial summary notes while tracking reversals separately', async () => {
    const mockDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            if (table === payments) {
              return Promise.resolve([{ collected: '900.00', count: 3, reversalsCount: 1 }]);
            }
            if (table === teacherPayouts) {
              return Promise.resolve([{ paid: '400.00', count: 1, reversalsCount: 1 }]);
            }
            if (table === assistantPayouts) {
              return Promise.resolve([{ paid: '0.00', count: 0, reversalsCount: 0 }]);
            }
            if (table === expenses) {
              return { groupBy: async () => [] };
            }
            return Promise.resolve([]);
          },
        }),
      }),
    };

    const repo = new FinancialSummaryRepository(mockDb as any);
    const report = await repo.getFinancialSummaryReport('2026-12', '2026-12-07');
    const collRow = report.data.find((r) => r.id === 'rev-coll');
    const tchRow = report.data.find((r) => r.id === 'split-tch');
    expect(collRow?.notes).toContain('3 إيصال');
    expect(collRow?.notes).toContain('1');
    expect(tchRow?.notes).toContain('1');
  });
});
