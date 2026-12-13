import { describe, expect, it } from 'vitest';
import { EnrollmentStatus } from '@edu-center/shared';
import { SessionSheetRepository } from './session-sheet.repository';
import { AcademicReportsRepository } from '../reports/repositories/academic-reports.repository';
import { ParentNotificationsRepository } from '../parent-notifications/parent-notifications.repository';
import {
  attendance,
  payments,
  students,
} from '../../database/schemas';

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

describe('Step 5 - SessionSheet Deduplication, Attendance Report & Parent Sync', () => {
  it('deduplicates a re-enrolled student in SessionSheetRepository.getSessionSheetStudents', async () => {
    const duplicateRows = [
      {
        enrollmentId: 'enr-old',
        enrollmentStatus: EnrollmentStatus.COMPLETED,
        enrollmentStartDate: '2026-09-01',
        enrollmentEndDate: '2026-10-31',
        studentId: 'stu-1',
        studentCode: 'STU-1',
        studentName: 'أحمد',
        studentPhone: '010',
        guardianPhone: '011',
        attendanceId: 'att-1',
        status: 'PRESENT',
        notes: null,
        recordedAt: null,
        updatedAt: null,
        recordedByUserId: null,
        recordedByName: null,
        updatedByUserId: null,
        updatedByName: null,
      },
      {
        enrollmentId: 'enr-new',
        enrollmentStatus: EnrollmentStatus.ACTIVE,
        enrollmentStartDate: '2026-11-01',
        enrollmentEndDate: null,
        studentId: 'stu-1',
        studentCode: 'STU-1',
        studentName: 'أحمد',
        studentPhone: '010',
        guardianPhone: '011',
        attendanceId: 'att-1',
        status: 'PRESENT',
        notes: null,
        recordedAt: null,
        updatedAt: null,
        recordedByUserId: null,
        recordedByName: null,
        updatedByUserId: null,
        updatedByName: null,
      },
    ];

    const chain: any = {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: async () => duplicateRows,
    };
    const repo = new SessionSheetRepository({ select: () => chain } as any);
    const rows = await repo.getSessionSheetStudents('ses-1', 'grp-1', '2026-11-10');

    expect(rows).toHaveLength(1);
    expect(rows[0]?.enrollmentId).toBe('enr-new');
  });

  it('excludes CANCELLED sessions and filters teacherId by sessions.teacherId in AcademicReportsRepository.getAttendanceReport', async () => {
    const capturedWheres: string[] = [];
    const mockDb: any = {
      select: (fields: Record<string, unknown>) => {
        const isStats = 'totalRows' in fields;
        const resultRows = isStats
          ? [{ totalRows: 0, presentSum: 0, absentSum: 0, excusedSum: 0, recordedSum: 0 }]
          : [];
        const chain: any = {
          from: () => chain,
          innerJoin: () => chain,
          where: (cond: unknown) => {
            capturedWheres.push(serializeSqlNodes(cond));
            return chain;
          },
          groupBy: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          offset: async () => resultRows,
          then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) =>
            Promise.resolve(resultRows).then(resolve, reject),
        };
        return chain;
      },
    };

    const repo = new AcademicReportsRepository(mockDb);
    await repo.getAttendanceReport(
      { teacherId: 'tch-sub-1' },
      '2026-11',
      { page: 1, limit: 25, offset: 0, isExport: false },
    );

    const whereSql = capturedWheres[0] ?? '';
    expect(whereSql).toContain('CANCELLED');
    expect(whereSql).toContain('teacher_id');
    expect(whereSql).not.toContain('primary_teacher_id');
  });

  it('excludes reversed original payments and CANCELLED sessions in ParentNotificationsRepository.fetchStudentSnapshots', async () => {
    const whereByTable = new Map<unknown, string>();
    const mockDb: any = {
      select: () => ({
        from: (table: unknown) => {
          const chain: any = {
            innerJoin: () => chain,
            leftJoin: () => chain,
            where: (cond: unknown) => {
              whereByTable.set(table, serializeSqlNodes(cond));
              return chain;
            },
            orderBy: () => chain,
            limit: () => chain,
            then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
              const rows =
                table === students
                  ? [
                      {
                        id: 'stu-1',
                        fullName: 'أحمد',
                        studentCode: 'STU-1',
                        gradeLevel: '3ث',
                        guardianPhone: '010',
                        phone: '010',
                        status: 'ACTIVE',
                      },
                    ]
                  : [];
              return Promise.resolve(rows).then(resolve, reject);
            },
          };
          return chain;
        },
      }),
    };

    const repo = new ParentNotificationsRepository(mockDb);
    await repo.fetchStudentSnapshots('2026-11');

    const paymentsWhere = whereByTable.get(payments) ?? '';
    const attendanceWhere = whereByTable.get(attendance) ?? '';
    expect(paymentsWhere).toContain('NOT EXISTS');
    expect(paymentsWhere).toContain('reverses_payment_id');
    expect(attendanceWhere).toContain('CANCELLED');
  });
});
