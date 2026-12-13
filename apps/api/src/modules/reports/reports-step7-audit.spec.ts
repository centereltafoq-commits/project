import { describe, expect, it } from 'vitest';
import { FinanceStatementsRepository } from './repositories/finance-statements.repository';
import { StaffStatementsRepository } from './repositories/staff-statements.repository';
import { OperationsReportsRepository } from './repositories/operations-reports.repository';
import { buildUtf8BomCsv } from './utils/csv-exporter.util';

function serializeSqlNodes(node: unknown): string {
  if (Array.isArray(node)) return node.map(serializeSqlNodes).join(' ');
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return serializeSqlNodes((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('Step 7 - Reports, Classrooms KPI, Staff Statements & CSV Labels', () => {
  it('scopes student-statement date filter payments EXISTS by group_id via payment_allocations', async () => {
    const capturedWheres: string[] = [];
    const mockDb: any = {
      select: (fields: Record<string, unknown>) => {
        const isKpi = 'totalCount' in fields;
        const rows = isKpi ? [{ totalCount: 0, dueSum: '0', paidSum: '0', remSum: '0' }] : [];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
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

    const repo = new FinanceStatementsRepository(mockDb);
    await repo.getStudentStatementReport(
      { date: '2026-11-10' },
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    expect(capturedWheres[0]).toContain('payment_allocations');
    expect(capturedWheres[0]).toContain('pa.group_id');
  });

  it('aligns teacher-statement executed sessions with attendance and filters assistant-statement by groupId', async () => {
    const teacherSelects: string[] = [];
    const assistantWheres: string[] = [];
    const mockDb: any = {
      select: (fields: Record<string, unknown>) => {
        if ('executedSessionsCount' in fields) {
          teacherSelects.push(serializeSqlNodes(fields.executedSessionsCount));
        }
        const isKpi = 'totalCount' in fields;
        const rows = isKpi ? [{ totalCount: 0, duesSum: '0', paidSum: '0', remSum: '0' }] : [];
        const chain: any = {
          from: () => chain,
          leftJoin: () => chain,
          where: (cond: unknown) => {
            if (cond) assistantWheres.push(serializeSqlNodes(cond));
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

    const repo = new StaffStatementsRepository(mockDb);
    await repo.getTeacherStatementReport(
      { date: '2026-11-10' },
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );
    expect(teacherSelects[0]).toContain('attendance');

    assistantWheres.length = 0;
    await repo.getAssistantStatementReport(
      { groupId: 'grp-99' },
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );
    expect(assistantWheres[0]).toContain('grp-99');
  });

  it('scopes classrooms report KPI totalSessions to filtered classrooms instead of all center sessions', async () => {
    let totalSessionsSql = '';
    const mockDb: any = {
      select: (fields: Record<string, unknown>) => {
        if ('totalSessions' in fields) {
          totalSessionsSql = serializeSqlNodes(fields.totalSessions);
        }
        const isKpi = 'totalRooms' in fields;
        const rows = isKpi
          ? [{ totalRooms: 0, availableRooms: 0, totalCapacity: 0, totalSessions: 0 }]
          : [];
        const chain: any = {
          from: () => chain,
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

    const repo = new OperationsReportsRepository(mockDb);
    await repo.getClassroomsReport(
      { search: 'قاعة 1' },
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    expect(totalSessionsSql).toContain('classroom_id');
  });

  it('labels groups-revenue grossRevenue CSV column as actual collected revenue instead of billed due', () => {
    const csv = buildUtf8BomCsv('groups-revenue', [
      {
        groupCode: 'G-1',
        groupName: 'فيزياء',
        teacherName: 'أ. علي',
        studentsCount: 10,
        grossRevenue: 2000,
        teacherShare: 1200,
        centerShare: 800,
      },
    ]);

    expect(csv).toContain('إجمالي المحصّل الفعلي (ج.م)');
    expect(csv).not.toContain('إجمالي المستحق (ج.م)');
  });
});
