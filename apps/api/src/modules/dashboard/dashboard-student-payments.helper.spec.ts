import { describe, expect, it, vi } from 'vitest';
import { queryUniqueStudentPaymentStats } from './dashboard-student-payments.helper';

function serializeSqlNodes(node: unknown): string {
  if (!node || typeof node !== 'object') return String(node ?? '');
  if ('name' in node && typeof (node as any).name === 'string') return (node as any).name;
  if ('value' in node) return String((node as any).value);
  if ('queryChunks' in node && Array.isArray((node as any).queryChunks)) {
    return (node as any).queryChunks.map(serializeSqlNodes).join(' ');
  }
  return '';
}

describe('queryUniqueStudentPaymentStats', () => {
  it('groups by student_id, uses GREATEST(remaining_balance, 0), excludes zero-due zero-paid cancelled rows, and rounds money', async () => {
    let capturedSql = '';
    const mockDb = {
      execute: vi.fn().mockImplementation(async (query: unknown) => {
        capturedSql = serializeSqlNodes(query);
        return {
          rows: [
            {
              fully_paid_students_count: 60,
              fully_paid_students_collected_amount: '18500.456',
              partial_paid_students_count: 12,
              partial_paid_students_remaining_amount: '1800.5',
              unpaid_students_count: 8,
              unpaid_students_remaining_amount: '2400.25',
              owing_students_count: 20,
              owing_students_remaining_amount: '4200.75',
              total_billed_students_count: 80,
            },
          ],
        };
      }),
    };

    const stats = await queryUniqueStudentPaymentStats(mockDb as any, '2026-12');

    expect(capturedSql).toContain('GROUP BY');
    expect(capturedSql).toContain('student_id');
    expect(capturedSql).toContain('GREATEST');
    expect(capturedSql).toContain('remaining_balance');
    expect(capturedSql).toContain('HAVING');
    expect(capturedSql).toContain('2026-12');
    const havingPart = capturedSql.slice(capturedSql.indexOf('HAVING'));
    expect(havingPart.slice(0, havingPart.indexOf('SELECT'))).not.toContain('total_paid');

    expect(stats).toEqual({
      fullyPaidStudentsCount: 60,
      fullyPaidStudentsCollectedAmount: 18500.46,
      partialStudentsCount: 12,
      partialStudentsRemainingAmount: 1800.5,
      unpaidStudentsCount: 8,
      unpaidStudentsRemainingAmount: 2400.25,
      owingStudentsCount: 20,
      owingStudentsRemainingAmount: 4200.75,
      totalBilledStudentsCount: 80,
    });
  });

  it('returns safe zeros when query returns no rows', async () => {
    const mockDb = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
    };

    const stats = await queryUniqueStudentPaymentStats(mockDb as any, '2026-12');
    expect(stats).toEqual({
      fullyPaidStudentsCount: 0,
      fullyPaidStudentsCollectedAmount: 0,
      partialStudentsCount: 0,
      partialStudentsRemainingAmount: 0,
      unpaidStudentsCount: 0,
      unpaidStudentsRemainingAmount: 0,
      owingStudentsCount: 0,
      owingStudentsRemainingAmount: 0,
      totalBilledStudentsCount: 0,
    });
  });
});
