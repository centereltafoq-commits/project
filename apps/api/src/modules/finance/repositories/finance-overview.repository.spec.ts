import { describe, expect, it } from 'vitest';
import {
  assistantMonthlyRecords,
  assistantPayouts,
  centerRevenues,
  expenses,
  payments,
  studentMonthlyRecords,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import { FinanceOverviewRepository } from './finance-overview.repository';

function createMockDb(byTable: Map<unknown, unknown[]>) {
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: async () => byTable.get(table) ?? [],
      }),
    }),
  };
}

describe('FinanceOverviewRepository - fetchMonthExecutiveSummary', () => {
  it('computes netCenterProfit strictly from SUM(teacherDues.centerAmount) without deducting assistant dues or expenses', async () => {
    const byTable = new Map<unknown, unknown[]>([
      [
        studentMonthlyRecords,
        [{ totalDue: '10000.00', totalPaid: '8500.00', remaining: '1500.00', closedCount: 0, openCount: 5 }],
      ],
      [payments, [{ totalCollected: '8500.00' }]],
      [
        teacherMonthlyRecords,
        [{ totalDues: '6000.00', totalPaidOut: '4000.00', remaining: '2000.00', closedCount: 0, openCount: 2 }],
      ],
      [teacherPayouts, [{ totalPaidOut: '4000.00' }]],
      [
        assistantMonthlyRecords,
        [{ totalDues: '2200.00', totalPaidOut: '1500.00', remaining: '700.00', closedCount: 0, openCount: 2 }],
      ],
      [assistantPayouts, [{ totalPaidOut: '1500.00' }]],
      [expenses, [{ totalExpenses: '1800.00' }]],
      [teacherDues, [{ totalCenterShare: '3200.50' }]],
    ]);

    const repo = new FinanceOverviewRepository(createMockDb(byTable) as any);
    const summary = await repo.fetchMonthExecutiveSummary('2026-11');

    expect(summary.centerDues).toBe(3200.5);
    expect(summary.netCenterProfit).toBe(3200.5);
    // 3200.50 centerDues - 1500.00 actual assistant payouts - 1800.00 expenses = -99.50
    expect(summary.netProfitAfterExpenses).toBe(-99.5);
    expect(summary.assistants.totalDues).toBe(2200);
    expect(summary.assistants.totalPaidOut).toBe(1500);
    expect(summary.expenses.totalAmount).toBe(1800);
    // Cash flow still reflects actual treasury inflows minus actual outflows
    expect(summary.netCashFlow).toBe(1200);
  });

  it('derives open-month paid totals strictly from actual payments/payouts rather than stale monthly records', async () => {
    const byTable = new Map<unknown, unknown[]>([
      [
        studentMonthlyRecords,
        [{ totalDue: '1000.00', totalPaid: '950.00', remaining: '50.00', closedCount: 0, openCount: 3 }],
      ],
      [payments, [{ totalCollected: '600.00' }]],
      [
        teacherMonthlyRecords,
        [{ totalDues: '400.00', totalPaidOut: '350.00', remaining: '50.00', closedCount: 0, openCount: 1 }],
      ],
      [teacherPayouts, [{ totalPaidOut: '200.00' }]],
      [
        assistantMonthlyRecords,
        [{ totalDues: '100.00', totalPaidOut: '100.00', remaining: '0.00', closedCount: 0, openCount: 1 }],
      ],
      [assistantPayouts, [{ totalPaidOut: '50.00' }]],
      [expenses, [{ totalExpenses: '100.00' }]],
      [teacherDues, [{ totalCenterShare: '200.00' }]],
    ]);

    const repo = new FinanceOverviewRepository(createMockDb(byTable) as any);
    const summary = await repo.fetchMonthExecutiveSummary('2026-12');

    expect(summary.isMonthClosed).toBe(false);
    expect(summary.students.totalPaid).toBe(600);
    expect(summary.teachers.totalPaidOut).toBe(200);
    expect(summary.assistants.totalPaidOut).toBe(50);
    // 600 collected - 200 teacher - 50 assistant - 100 expense = 250
    expect(summary.netCashFlow).toBe(250);
  });

  it('adds centerRevenues directly into netProfitAfterExpenses and netCashFlow', async () => {
    const byTable = new Map<unknown, unknown[]>([
      [
        studentMonthlyRecords,
        [{ totalDue: '2000.00', totalPaid: '2000.00', remaining: '0.00', closedCount: 0, openCount: 2 }],
      ],
      [payments, [{ totalCollected: '2000.00' }]],
      [
        teacherMonthlyRecords,
        [{ totalDues: '1400.00', totalPaidOut: '1000.00', remaining: '400.00', closedCount: 0, openCount: 1 }],
      ],
      [teacherPayouts, [{ totalPaidOut: '1000.00' }]],
      [
        assistantMonthlyRecords,
        [{ totalDues: '200.00', totalPaidOut: '200.00', remaining: '0.00', closedCount: 0, openCount: 1 }],
      ],
      [assistantPayouts, [{ totalPaidOut: '200.00' }]],
      [expenses, [{ totalExpenses: '150.00' }]],
      [teacherDues, [{ totalCenterShare: '600.00' }]],
      [centerRevenues, [{ totalOtherRevenues: '500.00' }]],
    ]);

    const repo = new FinanceOverviewRepository(createMockDb(byTable) as any);
    const summary = await repo.fetchMonthExecutiveSummary('2026-12');

    expect(summary.otherRevenues.totalAmount).toBe(500);
    // 600 centerDues + 500 otherRevenues - 200 assistantPaidOut - 150 expenses = 750
    expect(summary.netProfitAfterExpenses).toBe(750);
    // (2000 student + 500 other) - 1000 teacher - 200 assistant - 150 expenses = 1150
    expect(summary.netCashFlow).toBe(1150);
  });
});
