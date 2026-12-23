import { describe, expect, it, vi } from 'vitest';
import {
  assistantPayouts,
  assistants,
  attendance,
  centerRevenues,
  expenses,
  groups,
  payments,
  sessions,
  studentMonthlyRecords,
  students,
  teacherPayouts,
  teachers,
} from '../../database/schemas';
import { DashboardRepository } from './dashboard.repository';

vi.mock('./dashboard-classrooms.helper', () => ({
  queryClassroomsLiveSnapshot: vi.fn().mockResolvedValue([]),
}));

vi.mock('./dashboard-session-progress.helper', () => ({
  queryStudentSessionProgress: vi.fn().mockResolvedValue({
    totalTrackedEnrollments: 0,
    nearLastTotalCount: 0,
    lastOrCompletedTotalCount: 0,
    inProgressTotalCount: 0,
    notStartedTotalCount: 0,
    tracks: [],
    students: [],
  }),
}));

function serializeSqlNodes(node: unknown): string {
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return String((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

function createMockDb(capturedPaymentWheres?: string[], otherRevenuesAmount = '0.00') {
  let executeIdx = 0;
  const executeResults = [
    { rows: [{ total_dues: '5000.00', total_center_share: '2750.25' }] },
    { rows: [{ total_dues: '1800.00' }] },
    {
      rows: [
        {
          fully_paid_students_count: 4,
          fully_paid_students_collected_amount: '1600.00',
          partial_paid_students_count: 1,
          partial_paid_students_remaining_amount: '150.00',
          unpaid_students_count: 2,
          unpaid_students_remaining_amount: '850.00',
          owing_students_count: 3,
          owing_students_remaining_amount: '1000.00',
          total_billed_students_count: 7,
        },
      ],
    },
  ];

  let paymentsCall = 0;
  let smrCall = 0;

  return {
    select: () => ({
      from: (table: unknown) => {
        if (table === students) return Promise.resolve([{ totalStudents: 50, activeStudents: 45 }]);
        if (table === teachers) return Promise.resolve([{ teachersCount: 5 }]);
        if (table === assistants) return Promise.resolve([{ assistantsCount: 3 }]);
        if (table === groups) return Promise.resolve([{ groupsCount: 6, scheduledGroupsCount: 6 }]);

        const resolveWhere = () => {
          if (table === sessions) {
            return [{ totalSessions: 20, executedSessions: 10, scheduledSessions: 10 }];
          }
          if (table === studentMonthlyRecords) {
            smrCall += 1;
            if (smrCall === 1) {
              return [{ totalBillableSessions: 40, totalPaidSessions: 30, totalUnpaidSessions: 10 }];
            }
            if (smrCall === 2) {
              return [{ totalRevenue: '9000.00', totalReceivables: '1000.00', activeEnrollmentsCount: 3 }];
            }
            if (smrCall === 3) {
              return [
                {
                  paidSubscriptionsCount: 5,
                  partialSubscriptionsCount: 1,
                  partialSubscriptionsRemainingAmount: '150.00',
                  unpaidSubscriptionsCount: 3,
                  unpaidSubscriptionsRemainingAmount: '850.00',
                  monthlyActiveStudentsCount: 7,
                },
              ];
            }
            if (smrCall === 4) {
              return [
                {
                  groupId: 'grp-paid',
                  totalDue: '1000.00',
                  totalPaid: '1000.00',
                  remainingBalance: '0.00',
                  hasUnpaidRow: false,
                },
                {
                  groupId: 'grp-masked-by-credit',
                  totalDue: '1000.00',
                  totalPaid: '1000.00',
                  remainingBalance: '0.00',
                  hasUnpaidRow: true,
                },
              ];
            }
            return [];
          }
          if (table === payments) {
            paymentsCall += 1;
            return paymentsCall !== 2
              ? [{ totalCollected: '8000.00' }]
              : [{ todayCollected: '500.00', todayCount: 2 }];
          }
          if (table === teacherPayouts) return [{ totalPaidOut: '4000.00' }];
          if (table === assistantPayouts) return [{ totalPaidOut: '1200.00' }];
          if (table === expenses) return [{ totalExpenses: '1500.00' }];
          if (table === centerRevenues) return [{ totalOtherRevenues: otherRevenuesAmount }];
          return [];
        };

        return {
          where: (cond?: unknown) => {
            if (table === payments && capturedPaymentWheres) {
              capturedPaymentWheres.push(serializeSqlNodes(cond));
            }
            const resolved = resolveWhere();
            return Object.assign(Promise.resolve(resolved), {
              groupBy: async () => resolved,
            });
          },
          innerJoin: () => ({
            innerJoin: () => ({
              leftJoin: () => ({
                where: () => ({
                  orderBy: async () => [],
                }),
              }),
            }),
            where: async () => (table === attendance ? [{ present: 0, absent: 0, excused: 0 }] : []),
          }),
        };
      },
    }),
    execute: async () => executeResults[executeIdx++] ?? { rows: [] },
  };
}

describe('DashboardRepository - Center Net Profit', () => {
  it('computes netCenterResult consistently with Finance & Reports (centerShare - actual assistant payouts - expenses)', async () => {
    const repo = new DashboardRepository(createMockDb() as any);
    const summary = await repo.fetchExecutiveSummary('2026-11', '2026-11-27', '12:00');

    expect(summary.totalCenterShare).toBe(2750.25);
    // 2750.25 centerShare - 1200.00 assistantPaidOut - 1500.00 expenses = 50.25
    expect(summary.netCenterResult).toBe(50.25);
    expect(summary.totalAssistantDues).toBe(1800);
    expect(summary.totalAssistantPaidOut).toBe(1200);
    expect(summary.totalExpenses).toBe(1500);
    expect(summary.netCashFlow).toBe(1300);
    expect(summary.monthlyActiveStudentsCount).toBe(7);
    expect(summary.monthlyPaymentStats).toMatchObject({
      paidStudentsCount: 5,
      partialStudentsCount: 1,
      partialStudentsRemainingAmount: 150,
      unpaidStudentsCount: 3,
      unpaidStudentsRemainingAmount: 850,
      totalBilledStudentsCount: 9,
      paidGroupsCount: 1,
      unpaidGroupsCount: 1,
      totalBilledGroupsCount: 2,
    });
    expect(summary.uniqueStudentPaymentStats).toEqual({
      fullyPaidStudentsCount: 4,
      fullyPaidStudentsCollectedAmount: 1600,
      partialStudentsCount: 1,
      partialStudentsRemainingAmount: 150,
      unpaidStudentsCount: 2,
      unpaidStudentsRemainingAmount: 850,
      owingStudentsCount: 3,
      owingStudentsRemainingAmount: 1000,
      totalBilledStudentsCount: 7,
    });
  });

  it('scopes todayCollectedPayments strictly to the selected yearMonth even for the current month and excludes reversed receipts', async () => {
    const capturedPaymentWheres: string[] = [];
    const repo = new DashboardRepository(createMockDb(capturedPaymentWheres) as any);
    await repo.fetchExecutiveSummary('2026-11', '2026-11-27', '12:00');

    expect(capturedPaymentWheres).toHaveLength(3);
    expect(capturedPaymentWheres[1]).toContain('payment_date');
    expect(capturedPaymentWheres[1]).toContain('2026-11-27');
    expect(capturedPaymentWheres[1]).toContain('year_month');
    expect(capturedPaymentWheres[1]).toContain('2026-11');
    expect(capturedPaymentWheres[1]).toContain('> 0');
    expect(capturedPaymentWheres[1]).toContain('reverses_payment_id');
  });

  it('scopes todayCollectedPayments strictly to the requested yearMonth when inspecting a different historical month', async () => {
    const capturedPaymentWheres: string[] = [];
    const repo = new DashboardRepository(createMockDb(capturedPaymentWheres) as any);
    await repo.fetchExecutiveSummary('2026-10', '2026-11-27', '12:00');

    expect(capturedPaymentWheres).toHaveLength(3);
    expect(capturedPaymentWheres[0]).toContain('year_month');
    expect(capturedPaymentWheres[0]).toContain('2026-10');
    expect(capturedPaymentWheres[1]).toContain('payment_date');
    expect(capturedPaymentWheres[1]).toContain('2026-11-27');
    expect(capturedPaymentWheres[1]).toContain('year_month');
    expect(capturedPaymentWheres[1]).toContain('2026-10');
    expect(capturedPaymentWheres[1]).toContain('reverses_payment_id');
  });

  it('derives billable and paid sessions from total_due and session_price_snapshot even before sessions are completed and never counts zero-snapshot rows as paid', async () => {
    const capturedSmrSelects: string[] = [];
    const baseDb = createMockDb();
    const wrappedDb = {
      ...baseDb,
      select: (fields?: Record<string, unknown>) => {
        const res = baseDb.select();
        return {
          from: (table: unknown) => {
            if (table === studentMonthlyRecords && fields && 'totalBillableSessions' in fields) {
              capturedSmrSelects.push(
                serializeSqlNodes(fields.totalBillableSessions),
                serializeSqlNodes(fields.totalPaidSessions),
                serializeSqlNodes(fields.totalUnpaidSessions),
              );
            }
            return res.from(table);
          },
        };
      },
    };

    const repo = new DashboardRepository(wrappedDb as any);
    await repo.fetchExecutiveSummary('2026-11', '2026-11-27', '12:00');

    expect(capturedSmrSelects).toHaveLength(3);
    expect(capturedSmrSelects[0]).toContain('total_due');
    expect(capturedSmrSelects[0]).toContain('session_price_snapshot');
    expect(capturedSmrSelects[0]).toContain('ROUND');
    expect(capturedSmrSelects[1]).toContain('total_due');
    expect(capturedSmrSelects[1]).toContain('ELSE 0');
    expect(capturedSmrSelects[1]).not.toMatch(/ELSE\s+eligible_sessions/);
  });

  it('uses actual attendance/COMPLETED for executedSessions, excludes reversed receipts from todayPayments, and computes unpaidStudentsRemainingAmount cleanly', async () => {
    const capturedPaymentWheres: string[] = [];
    const capturedFields: Record<string, string> = {};
    const baseDb = createMockDb(capturedPaymentWheres);
    const wrappedDb = {
      ...baseDb,
      select: (fields?: Record<string, unknown>) => {
        if (fields) {
          for (const [k, v] of Object.entries(fields)) {
            if (['executedSessions', 'todayCount'].includes(k)) {
              capturedFields[k] = serializeSqlNodes(v);
            }
          }
        }
        return baseDb.select();
      },
    };

    const repo = new DashboardRepository(wrappedDb as any);
    const summary = await repo.fetchExecutiveSummary('2026-11', '2026-11-27', '12:00');

    expect(capturedFields.executedSessions).toContain('attendance');
    expect(capturedFields.executedSessions).not.toContain('session_date <=');
    expect(capturedPaymentWheres[1]).toContain('> 0');
    expect(capturedPaymentWheres[1]).toContain('reverses_payment_id');
    expect(summary.monthlyPaymentStats.unpaidStudentsRemainingAmount).toBe(850);
  });

  it('adds totalOtherRevenues directly to netCenterResult and netCashFlow', async () => {
    const repo = new DashboardRepository(createMockDb(undefined, '750.00') as any);
    const summary = await repo.fetchExecutiveSummary('2026-12', '2026-12-23', '12:00');

    expect(summary.totalOtherRevenues).toBe(750);
    // 2750.25 centerShare + 750.00 otherRevenues - 1200.00 assistantPaidOut - 1500.00 expenses = 800.25
    expect(summary.netCenterResult).toBe(800.25);
    // (8000 + 750) - 4000 - 1200 - 1500 = 2050
    expect(summary.netCashFlow).toBe(2050);
  });
});
