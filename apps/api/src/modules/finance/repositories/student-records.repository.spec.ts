import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { StudentBillingPaymentStatus } from '@edu-center/shared';
import { StudentRecordsQueryDto } from '../dto/settlement.dto';
import { StudentRecordsRepository } from './student-records.repository';

function captureGeneratedWhereSql(query: StudentRecordsQueryDto) {
  const capturedWhereClauses: unknown[] = [];

  const mockDb = {
    select: () => ({
      from: () => {
        const chain = {
          innerJoin: () => chain,
          where: (clause: unknown) => {
            capturedWhereClauses.push(clause);
            return {
              orderBy: () => ({
                limit: () => ({
                  offset: async () => [],
                }),
              }),
              then: (resolve: (val: unknown) => void) => resolve([{ total: 0 }]),
            };
          },
        };
        return chain;
      },
    }),
  };

  return { mockDb, capturedWhereClauses };
}

describe('StudentRecordsRepository - paymentStatus filtering', () => {
  const dialect = new PgDialect();

  it('filters PARTIAL strictly at subscription row level (total_paid > 0 AND remaining_balance > 0)', async () => {
    const { mockDb, capturedWhereClauses } = captureGeneratedWhereSql({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.PARTIAL,
    });
    const repo = new StudentRecordsRepository(mockDb as any);

    await repo.findStudentRecordsPaginated({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.PARTIAL,
    });

    const compiled = dialect.sqlToQuery(capturedWhereClauses[0] as any);
    expect(compiled.sql).toContain('"student_monthly_records"."remaining_balance" > $');
    expect(compiled.sql).toContain('"student_monthly_records"."total_paid" > $');
    expect(compiled.sql).not.toContain('EXISTS (');
    expect(compiled.params).toContain('2026-11');
  });

  it('filters UNPAID strictly at subscription row level (total_paid <= 0 AND remaining_balance > 0)', async () => {
    const { mockDb, capturedWhereClauses } = captureGeneratedWhereSql({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.UNPAID,
    });
    const repo = new StudentRecordsRepository(mockDb as any);

    await repo.findStudentRecordsPaginated({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.UNPAID,
    });

    const compiled = dialect.sqlToQuery(capturedWhereClauses[0] as any);
    expect(compiled.sql).toContain('"student_monthly_records"."remaining_balance" > $');
    expect(compiled.sql).toContain('"student_monthly_records"."total_paid" <= $');
    expect(compiled.sql).not.toContain('EXISTS (');
  });

  it('filters ALL_DUE and legacy onlyUnpaid=true strictly by positive remaining_balance', async () => {
    for (const q of [
      { yearMonth: '2026-11', paymentStatus: StudentBillingPaymentStatus.ALL_DUE },
      { yearMonth: '2026-11', onlyUnpaid: true },
    ]) {
      const { mockDb, capturedWhereClauses } = captureGeneratedWhereSql(q);
      const repo = new StudentRecordsRepository(mockDb as any);
      await repo.findStudentRecordsPaginated(q);
      const compiled = dialect.sqlToQuery(capturedWhereClauses[0] as any);
      expect(compiled.sql).toContain('"student_monthly_records"."remaining_balance" > $');
      expect(compiled.sql).not.toContain('"student_monthly_records"."total_paid"');
    }
  });

  it('filters PAID strictly at subscription row level (remaining_balance <= 0 with due or paid > 0)', async () => {
    const { mockDb, capturedWhereClauses } = captureGeneratedWhereSql({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.PAID,
    });
    const repo = new StudentRecordsRepository(mockDb as any);

    await repo.findStudentRecordsPaginated({
      yearMonth: '2026-11',
      paymentStatus: StudentBillingPaymentStatus.PAID,
    });

    const compiled = dialect.sqlToQuery(capturedWhereClauses[0] as any);
    expect(compiled.sql).toContain('"student_monthly_records"."remaining_balance" <= $');
    expect(compiled.sql).toContain('"student_monthly_records"."total_due" > $');
    expect(compiled.sql).toContain('"student_monthly_records"."total_paid" > $');
    expect(compiled.sql).not.toContain('EXISTS (');
  });
});
