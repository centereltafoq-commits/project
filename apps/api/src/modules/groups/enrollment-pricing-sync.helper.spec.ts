import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
  hasCustomPricingMismatch,
  preservePriorPaidMonthsInTx,
} from './enrollment-pricing-sync.helper';

describe('enrollment-pricing-sync.helper', () => {
  it('detects true pricing mismatches while ignoring 1-cent rounding tolerances', () => {
    expect(
      hasCustomPricingMismatch({
        agreedMonthlyPrice: 100,
        agreedSessionsCount: 3,
        agreedSessionPrice: 33.33,
        groupMonthlyPrice: 100,
        groupSessionsCount: 3,
        groupCalculatedSessionPrice: 33.34,
      }),
    ).toBe(false);

    expect(
      hasCustomPricingMismatch({
        agreedMonthlyPrice: 150,
        agreedSessionsCount: 4,
        agreedSessionPrice: 37.5,
        groupMonthlyPrice: 240,
        groupSessionsCount: 4,
        groupCalculatedSessionPrice: 60,
      }),
    ).toBe(true);

    expect(
      hasCustomPricingMismatch({
        agreedMonthlyPrice: 150,
        agreedSessionsCount: 8,
        agreedSessionPrice: 18.75,
        groupMonthlyPrice: 150,
        groupSessionsCount: 4,
        groupCalculatedSessionPrice: 37.5,
      }),
    ).toBe(true);
  });

  it('snapshots open prior paid months into student_month_billings with ON CONFLICT DO NOTHING', async () => {
    const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });

    const where = vi.fn().mockResolvedValue([
      {
        studentId: 'stu-1',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        totalDue: '150.00',
      },
      {
        studentId: 'stu-unpaid',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        totalDue: '150.00',
      },
    ]);
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });

    const count = await preservePriorPaidMonthsInTx(
      { select, insert } as any,
      {
        groupId: 'grp-1',
        studentIds: ['stu-1', 'stu-1', 'stu-unpaid'],
        beforeYearMonth: '2026-12',
        actorUserId: 'owner-1',
      },
    );

    expect(count).toBe(2);
    const compiledWhere = new PgDialect().sqlToQuery(where.mock.calls[0]![0]);
    expect(compiledWhere.sql).toContain('total_due');
    expect(compiledWhere.sql).toContain('total_paid');
    expect(values).toHaveBeenCalledWith([
      expect.objectContaining({
        studentId: 'stu-1',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        amount: '150.00',
        createdByUserId: 'owner-1',
      }),
      expect.objectContaining({
        studentId: 'stu-unpaid',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        amount: '150.00',
        createdByUserId: 'owner-1',
      }),
    ]);
    expect(onConflictDoNothing).toHaveBeenCalledTimes(1);
  });
});
