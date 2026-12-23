import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import { StudentRecordsQueryDto } from '../dto/settlement.dto';
import {
  buildPaymentStatusConditions,
  StudentRecordsRepository,
} from './student-records.repository';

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

  return { mockDb, capturedWhereClauses, query };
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
    expect(compiled.sql).not.toContain('GROUP BY');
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
    expect(compiled.sql).not.toContain('GROUP BY');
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
    expect(compiled.sql).not.toContain('GROUP BY');
  });

  it('filters at student aggregate level matching Dashboard unique-student KPIs when paymentScope=STUDENT', async () => {
    const { mockDb, capturedWhereClauses } = captureGeneratedWhereSql({
      yearMonth: '2026-12',
      paymentStatus: StudentBillingPaymentStatus.PARTIAL,
      paymentScope: StudentBillingPaymentScope.STUDENT,
    });
    const repo = new StudentRecordsRepository(mockDb as any);

    await repo.findStudentRecordsPaginated({
      yearMonth: '2026-12',
      paymentStatus: StudentBillingPaymentStatus.PARTIAL,
      paymentScope: StudentBillingPaymentScope.STUDENT,
    });

    const compiled = dialect.sqlToQuery(capturedWhereClauses[0] as any);
    expect(compiled.sql).toContain('GROUP BY smr_agg.student_id');
    expect(compiled.sql).toContain('GREATEST(smr_agg.remaining_balance, 0)');
    expect(compiled.sql).toContain('SUM(smr_agg.total_paid)');
    expect(compiled.params).toContain('2026-12');
  });

  it('builds student-scope predicates for PAID, UNPAID, and ALL_DUE buckets consistently', () => {
    const compile = (status: StudentBillingPaymentStatus) =>
      buildPaymentStatusConditions(
        status,
        false,
        StudentBillingPaymentScope.STUDENT,
        '2026-12',
      ).map((c) => dialect.sqlToQuery(c));

    expect(compile(StudentBillingPaymentStatus.PAID)[0]!.sql).toContain(
      'SUM(smr_agg.total_due), 0) > 0',
    );
    expect(compile(StudentBillingPaymentStatus.UNPAID)[0]!.sql).toContain('<= 0');
    expect(compile(StudentBillingPaymentStatus.ALL_DUE)[0]!.sql).toContain(
      'GROUP BY smr_agg.student_id',
    );
  });
});
