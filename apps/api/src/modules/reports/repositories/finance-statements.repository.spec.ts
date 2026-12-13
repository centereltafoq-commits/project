import { describe, expect, it } from 'vitest';
import { FinanceStatementsRepository } from './finance-statements.repository';

function serializeSqlNodes(node: unknown): string {
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return String((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('FinanceStatementsRepository - Groups Revenue Date Filter', () => {
  it('computes paid students, gross revenue, teacher share, and center share from payment_allocations on query.date instead of yearMonth teacher_dues', async () => {
    const capturedSelectSqls: string[] = [];

    const mockDb = {
      select: (fields: Record<string, unknown>) => {
        for (const val of Object.values(fields)) {
          capturedSelectSqls.push(serializeSqlNodes(val));
        }
        const isKpiQuery = 'totalCount' in fields;
        const resultRows = isKpiQuery
          ? [
              {
                totalCount: 1,
                grossSum: '97800.00',
                teacherSum: '73070.00',
                centerSum: '24730.00',
              },
            ]
          : [
              {
                id: 'grp-1',
                groupCode: 'GRP-1',
                groupName: 'فيزياء 3ث',
                subject: 'فيزياء',
                gradeLevel: '3ث',
                teacherName: 'أ. علي',
                studentsCount: 12,
                grossRevenue: '97800.00',
                teacherShare: '73070.00',
                centerShare: '24730.00',
              },
            ];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => resultRows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(resultRows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new FinanceStatementsRepository(mockDb as any);
    const result = await repo.getGroupsRevenueReport(
      { date: '2026-12-07' },
      '2026-12',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    const joinedSql = capturedSelectSqls.join('\n');
    expect(joinedSql).toContain('payment_allocations');
    expect(joinedSql).toContain('p.payment_date');
    expect(joinedSql).toContain('2026-12-07');
    expect(joinedSql).not.toContain('teacher_dues');

    expect(result.data[0]).toMatchObject({
      studentsCount: 12,
      grossRevenue: 97800,
      teacherShare: 73070,
      centerShare: 24730,
    });
    expect(result.summary).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'gross', value: 97800 }),
        expect.objectContaining({ key: 'teacher', value: 73070 }),
        expect.objectContaining({ key: 'center', value: 24730 }),
      ]),
    );
  });

  it('uses monthly teacher_dues and student_monthly_records when query.date is omitted', async () => {
    const capturedSelectSqls: string[] = [];

    const mockDb = {
      select: (fields: Record<string, unknown>) => {
        for (const val of Object.values(fields)) {
          capturedSelectSqls.push(serializeSqlNodes(val));
        }
        const isKpiQuery = 'totalCount' in fields;
        const resultRows = isKpiQuery
          ? [{ totalCount: 0, grossSum: '0', teacherSum: '0', centerSum: '0' }]
          : [];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => resultRows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(resultRows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new FinanceStatementsRepository(mockDb as any);
    await repo.getGroupsRevenueReport(
      {},
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    const joinedSql = capturedSelectSqls.join('\n');
    expect(joinedSql).toContain('teacher_dues');
    expect(joinedSql).toContain('student_monthly_records');
  });

  it('does not attribute NULL teacher_amount rows (open-month FIXED_PER_SESSION) 100% to centerShare on daily groups-revenue report', async () => {
    const capturedByField: Record<string, string> = {};

    const mockDb = {
      select: (fields: Record<string, unknown>) => {
        for (const [k, val] of Object.entries(fields)) {
          if (!capturedByField[k]) {
            capturedByField[k] = serializeSqlNodes(val);
          }
        }
        const isKpiQuery = 'totalCount' in fields;
        const resultRows = isKpiQuery
          ? [{ totalCount: 0, grossSum: '0', teacherSum: '0', centerSum: '0' }]
          : [];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => resultRows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(resultRows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new FinanceStatementsRepository(mockDb as any);
    await repo.getGroupsRevenueReport(
      { date: '2026-12-07' },
      '2026-12',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    expect(capturedByField.centerShare).toContain('teacher_amount IS NOT NULL');
    expect(capturedByField.centerShare).not.toContain('COALESCE(pa.teacher_amount, 0)');
  });
});
