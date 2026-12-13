import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SettingsRepository } from './settings.repository';
import { AssistantCalculationMethod } from '@edu-center/shared';
import { systemSettings, paymentAllocations, payments, studentMonthlyRecords, assistantDues } from '../../database/schemas';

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

describe('SettingsRepository', () => {
  let repository: SettingsRepository;
  let mockDb: any;
  let mockTx: any;

  beforeEach(() => {
    const deleteWhere = vi.fn().mockResolvedValue(undefined);
    const updateWhere = vi.fn().mockResolvedValue(undefined);
    mockTx = {
      delete: vi.fn().mockReturnValue({ where: deleteWhere }),
      deleteWhere,
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      update: vi.fn().mockImplementation(() => ({ set: mockTx.set })),
      set: vi.fn().mockReturnValue({ where: updateWhere }),
      updateWhere,
    };

    mockDb = {
      select: vi.fn(),
      insert: vi.fn(),
      transaction: vi.fn().mockImplementation(async (cb: (tx: any) => Promise<any>) => {
        return cb(mockTx);
      }),
    };

    repository = new SettingsRepository(mockDb);
  });

  describe('getSettings', () => {
    it('returns existing singleton row when found', async () => {
      const mockRow = {
        id: 'default',
        centerName: 'سنتر النخبة التعليمي',
        academicYear: '2026 / 2027',
      };

      const mockLimit = vi.fn().mockResolvedValue([mockRow]);
      const mockWhere = vi.fn().mockReturnValue({ limit: mockLimit });
      const mockFrom = vi.fn().mockReturnValue({ where: mockWhere });
      mockDb.select.mockReturnValue({ from: mockFrom });

      const result = await repository.getSettings();

      expect(result).toEqual(mockRow);
      expect(mockDb.select).toHaveBeenCalled();
    });

    it('inserts default singleton row when no record exists', async () => {
      const mockLimit = vi.fn().mockResolvedValue([]);
      const mockWhere = vi.fn().mockReturnValue({ limit: mockLimit });
      const mockFrom = vi.fn().mockReturnValue({ where: mockWhere });
      mockDb.select.mockReturnValue({ from: mockFrom });

      const createdRow = {
        id: 'default',
        centerName: 'سنتر النخبة التعليمي',
      };
      const mockReturning = vi.fn().mockResolvedValue([createdRow]);
      const mockOnConflict = vi.fn().mockReturnValue({ returning: mockReturning });
      const mockValues = vi.fn().mockReturnValue({ onConflictDoUpdate: mockOnConflict });
      mockDb.insert.mockReturnValue({ values: mockValues });

      const result = await repository.getSettings();

      expect(result).toEqual(createdRow);
      expect(mockDb.insert).toHaveBeenCalledWith(systemSettings);
    });
  });

  describe('upsertSettings', () => {
    it('upserts branding fields and trims nullable strings to null when cleared', async () => {
      const updatedRow = {
        id: 'default',
        centerName: 'أكاديمية المستقبل',
        phone: null,
        logoUrl: null,
      };
      const mockReturning = vi.fn().mockResolvedValue([updatedRow]);
      const mockOnConflict = vi.fn().mockReturnValue({ returning: mockReturning });
      const mockValues = vi.fn().mockReturnValue({ onConflictDoUpdate: mockOnConflict });
      mockDb.insert.mockReturnValue({ values: mockValues });

      const result = await repository.upsertSettings(
        {
          centerName: 'أكاديمية المستقبل',
          phone: '',
          logoUrl: null,
        },
        'user-123',
      );

      expect(result).toEqual(updatedRow);
      expect(mockValues).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'default',
          centerName: 'أكاديمية المستقبل',
          phone: null,
          logoUrl: null,
          updatedBy: 'user-123',
        }),
      );
    });
  });

  describe('clearOperationalData', () => {
    it('preserves closed historical months and only resets open-month student collections', async () => {
      mockTx.execute
        .mockResolvedValueOnce({ rows: [] }) // lockFinancePaymentReset
        .mockResolvedValueOnce({ rows: [{ year_month: '2026-10' }] }) // closed months query
        .mockResolvedValueOnce({ rows: [] }); // assistant monthly update

      await expect(repository.clearOperationalData(false)).resolves.toEqual({
        success: true,
        purgedStudents: false,
        preservedClosedMonths: ['2026-10'],
      });
      expect(mockTx.delete).toHaveBeenCalledTimes(2);
      expect(mockTx.delete).toHaveBeenNthCalledWith(1, paymentAllocations);
      expect(mockTx.delete).toHaveBeenNthCalledWith(2, payments);
      // Every delete MUST carry a where clause excluding closed months
      expect(mockTx.deleteWhere).toHaveBeenCalledTimes(2);
      const allocWhereSql = serializeSqlNodes(mockTx.deleteWhere.mock.calls[0]?.[0]);
      const payWhereSql = serializeSqlNodes(mockTx.deleteWhere.mock.calls[1]?.[0]);
      expect(allocWhereSql).toContain('2026-10');
      expect(payWhereSql).toContain('2026-10');
      // Every update MUST filter open/unlocked rows only (is_closed = false / is_locked = false)
      expect(mockTx.update).toHaveBeenCalledWith(studentMonthlyRecords);
      expect(mockTx.updateWhere.mock.calls.length).toBeGreaterThanOrEqual(4);
      const studentUpdateWhere = serializeSqlNodes(mockTx.updateWhere.mock.calls[0]?.[0]);
      expect(studentUpdateWhere).toContain('is_closed');
      expect(mockTx.update).toHaveBeenCalledWith(assistantDues);
      const execSql = serializeSqlNodes(mockTx.execute.mock.calls[2]?.[0]);
      expect(execSql).toContain(AssistantCalculationMethod.SESSION_COMMISSION_PERCENT);
      expect(execSql).toContain(AssistantCalculationMethod.PER_PAID_STUDENT);
      expect(execSql).toContain('is_closed = false');
    });

    it('rejects legacy requests to delete student profiles before opening a transaction', async () => {
      await expect(repository.clearOperationalData(true)).rejects.toMatchObject({ status: 400 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
