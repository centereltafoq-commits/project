import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SettingsRepository } from './settings.repository';
import { systemSettings, paymentAllocations, payments, studentMonthlyRecords } from '../../database/schemas';

describe('SettingsRepository', () => {
  let repository: SettingsRepository;
  let mockDb: any;
  let mockTx: any;

  beforeEach(() => {
    mockTx = {
      delete: vi.fn().mockResolvedValue(undefined),
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      update: vi.fn().mockImplementation(() => ({ set: mockTx.set })),
      set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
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
    it('removes receipts and allocations while preserving enrollments and other operational history', async () => {
      await expect(repository.clearOperationalData(false)).resolves.toEqual({ success: true, purgedStudents: false });
      expect(mockTx.delete).toHaveBeenCalledTimes(2);
      expect(mockTx.delete).toHaveBeenNthCalledWith(1, paymentAllocations);
      expect(mockTx.delete).toHaveBeenNthCalledWith(2, payments);
      expect(mockTx.update).toHaveBeenCalledWith(studentMonthlyRecords);
      expect(mockTx.set).toHaveBeenCalledWith(expect.objectContaining({ totalPaid: '0.00' }));
    });

    it('rejects legacy requests to delete student profiles before opening a transaction', async () => {
      await expect(repository.clearOperationalData(true)).rejects.toMatchObject({ status: 400 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
