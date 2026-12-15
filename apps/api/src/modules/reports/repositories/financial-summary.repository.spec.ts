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
  it('computes centerShare from SUM(teacher_dues.center_amount), netCenterResult, and totalOutflow without monthly netCashFlow', async () => {
    const repo = new FinancialSummaryRepository(createMockDb() as any);
    const report = await repo.getFinancialSummaryReport('2026-11');

    const ctrRow = report.data.find((r) => r.id === 'split-ctr');
    const netRow = report.data.find((r) => r.id === 'net-acc');
    const totalOutflowRow = report.data.find((r) => r.id === 'total-outflow');
    const cashRow = report.data.find((r) => r.id === 'net-cash');
    const cashWindowRow = report.data.find((r) => r.id === 'rev-cash-window');
    const ctrKpi = report.summary.find((k) => k.key === 'ctrShare');
    const netKpi = report.summary.find((k) => k.key === 'net');
    const totalOutflowKpi = report.summary.find((k) => k.key === 'totalOutflow');
    const cashFlowKpi = report.summary.find((k) => k.key === 'cashFlow');

    // centerShare = 3400, actual assistant payouts = 1000, expenses = 2500 -> net = 3400 - 1000 - 2500 = -100
    // totalOutflow = teacherPaid (4000) + assistantPaid (1000) + totalExpenses (2500) = 7500
    expect(ctrRow?.amount).toBe(3400);
    expect(ctrKpi?.value).toBe(3400);
    expect(netRow?.amount).toBe(-100);
    expect(netKpi?.value).toBe(-100);
    expect(totalOutflowRow?.amount).toBe(7500);
    expect(totalOutflowKpi?.value).toBe(7500);
    expect(cashRow).toBeUndefined();
    expect(cashWindowRow).toBeUndefined();
    expect(cashFlowKpi).toBeUndefined();
  });

  it('counts only positive issued receipts and payouts in daily financial summary notes and enforces strict yearMonth isolation', async () => {
    const serialize = (node: unknown): string => {
      if (!node || typeof node !== 'object') return String(node ?? '');
      if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
      if ('value' in node) return String((node as any).value);
      if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
        return (node as any).queryChunks.map(serialize).join(' ');
      }
      return '';
    };
    const capturedWheres: string[] = [];
    const mockDb = {
      select: () => ({
        from: (table: unknown) => ({
          where: (cond: unknown) => {
            capturedWheres.push(serialize(cond));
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
    expect(capturedWheres).toHaveLength(4);
    for (const w of capturedWheres) {
      expect(w).toContain('year_month');
      expect(w).toContain('2026-12');
      expect(w).toContain('2026-12-07');
    }
  });
});
