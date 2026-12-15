import { describe, expect, it } from 'vitest';
import { CashflowReportsRepository } from './cashflow-reports.repository';

function serializeSqlNodes(node: unknown): string {
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return String((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('CashflowReportsRepository - Receipts Count vs Reversals', () => {
  it('excludes negative reversal rows from receiptsCount KPI while preserving total rows for pagination', async () => {
    const capturedSelectSqls: string[] = [];

    const mockDb = {
      select: (fields: Record<string, unknown>) => {
        for (const val of Object.values(fields)) {
          capturedSelectSqls.push(serializeSqlNodes(val));
        }
        const isKpiQuery = 'receiptsCount' in fields;
        const rows = isKpiQuery
          ? [
              {
                totalCount: 4,
                receiptsCount: 3,
                totalCollected: '300.00',
                cashTotal: '300.00',
                electronicTotal: '0.00',
              },
            ]
          : [
              {
                id: 'p-1',
                receiptNumber: 'RCP-1',
                paymentDate: '2026-12-07',
                createdAt: new Date(),
                yearMonth: '2026-12',
                studentCode: 'ST-1',
                studentName: 'أحمد',
                amount: '150.00',
                paymentMethod: 'CASH',
                collectorName: 'موظف',
                notes: null,
              },
              {
                id: 'p-rev',
                receiptNumber: 'REV-RCP-1',
                paymentDate: '2026-12-07',
                createdAt: new Date(),
                yearMonth: '2026-12',
                studentCode: 'ST-1',
                studentName: 'أحمد',
                amount: '-150.00',
                paymentMethod: 'CASH',
                collectorName: 'موظف',
                notes: 'عكس',
              },
            ];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => rows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new CashflowReportsRepository(mockDb as any);
    const res = await repo.getCollectionsReport(
      {},
      '2026-12',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    const countKpi = res.summary.find((s) => s.key === 'count');
    expect(countKpi?.value).toBe(3);
    expect(res.meta.totalItems).toBe(4);
    expect(capturedSelectSqls.join('\n')).toContain('FILTER (WHERE');
  });

  it('always isolates collections and expenses daily reports strictly by yearMonth alongside date', async () => {
    const capturedWheres: string[] = [];
    const mockDb = {
      select: (fields: Record<string, unknown>) => {
        const isKpi = 'receiptsCount' in fields || 'totalExpenses' in fields;
        const rows = isKpi
          ? [{ totalCount: 0, receiptsCount: 0, totalCollected: '0', cashTotal: '0', electronicTotal: '0', totalExpenses: '0', expensesCount: 0 }]
          : [];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: (cond: unknown) => {
            capturedWheres.push(serializeSqlNodes(cond));
            return chain;
          },
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => rows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new CashflowReportsRepository(mockDb as any);
    await repo.getCollectionsReport(
      { date: '2026-12-15' },
      '2026-12',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );
    await repo.getExpensesReport(
      { date: '2026-12-15' },
      '2026-12',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    expect(capturedWheres.length).toBeGreaterThanOrEqual(4);
    for (const w of capturedWheres) {
      expect(w).toContain('year_month');
      expect(w).toContain('2026-12');
      expect(w).toContain('2026-12-15');
    }
  });
});
