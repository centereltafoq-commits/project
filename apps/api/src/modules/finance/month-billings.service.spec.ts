import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MonthBillingsService } from './month-billings.service';

describe('MonthBillingsService', () => {
  let service: MonthBillingsService;
  let repo: any;
  let monthlySettlementService: any;
  let auditLogsService: any;

  const actor: any = {
    id: 'user-1',
    fullName: 'صاحب السنتر',
    roleCode: 'OWNER',
    permissions: [],
  };

  beforeEach(() => {
    repo = {
      findGroup: vi.fn(),
      findActiveEnrollmentsForGroup: vi.fn(),
      findExistingBillings: vi.fn(),
      findPaidByStudentInGroupMonth: vi.fn(),
      insertBillings: vi.fn(),
      deleteBillings: vi.fn(),
    };
    monthlySettlementService = {
      assertMonthOpen: vi.fn().mockResolvedValue(undefined),
      recalculateMonth: vi.fn().mockResolvedValue({}),
    };
    auditLogsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };
    service = new MonthBillingsService(repo, monthlySettlementService, auditLogsService);
  });

  it('activates a past month (2026-10) for students enrolled in Dec using agreedMonthlyPrice and recalculates month', async () => {
    repo.findGroup.mockResolvedValue({ id: 'grp-1', name: 'مجموعة 3 ثانوي', isActive: true });
    repo.findActiveEnrollmentsForGroup.mockResolvedValue([
      {
        id: 'enr-1',
        studentId: 'stu-1',
        groupId: 'grp-1',
        startDate: '2026-12-01',
        endDate: null,
        agreedMonthlyPrice: '250.00',
        agreedSessionsCount: 8,
        agreedSessionPrice: '31.25',
      },
      {
        id: 'enr-2',
        studentId: 'stu-2',
        groupId: 'grp-1',
        startDate: '2026-10-01',
        endDate: null,
        agreedMonthlyPrice: '250.00',
        agreedSessionsCount: 8,
        agreedSessionPrice: '31.25',
      },
    ]);
    repo.findExistingBillings.mockResolvedValue([]);
    repo.insertBillings.mockImplementation(async (rows: any[]) => rows);

    const res = await service.activateGroupMonth('grp-1', { yearMonth: '2026-10' }, actor);

    expect(repo.insertBillings).toHaveBeenCalledWith([
      expect.objectContaining({
        studentId: 'stu-1',
        groupId: 'grp-1',
        yearMonth: '2026-10',
        amount: '250.00',
      }),
    ]);
    expect(monthlySettlementService.recalculateMonth).toHaveBeenCalledWith('2026-10');
    expect(res.activatedCount).toBe(1);
    expect(res.naturallyBilledCount).toBe(1);
  });

  it('blocks activation when target month is closed', async () => {
    monthlySettlementService.assertMonthOpen.mockRejectedValue(
      new ConflictException('الشهر المالي (2026-10) مغلق نهائياً'),
    );

    await expect(
      service.activateGroupMonth('grp-1', { yearMonth: '2026-10' }, actor),
    ).rejects.toThrow(ConflictException);
    expect(repo.insertBillings).not.toHaveBeenCalled();
  });

  it('materializes future month (2027-01) via recalculateMonth without inserting duplicate manual rows', async () => {
    repo.findGroup.mockResolvedValue({ id: 'grp-1', name: 'مجموعة 3 ثانوي', isActive: true });
    repo.findActiveEnrollmentsForGroup.mockResolvedValue([
      {
        id: 'enr-1',
        studentId: 'stu-1',
        groupId: 'grp-1',
        startDate: '2026-12-01',
        endDate: null,
        agreedMonthlyPrice: '250.00',
        agreedSessionsCount: 8,
        agreedSessionPrice: '31.25',
      },
    ]);
    repo.findExistingBillings.mockResolvedValue([]);
    repo.insertBillings.mockResolvedValue([]);

    const res = await service.activateGroupMonth('grp-1', { yearMonth: '2027-01' }, actor);

    expect(res.activatedCount).toBe(0);
    expect(res.naturallyBilledCount).toBe(1);
    expect(monthlySettlementService.recalculateMonth).toHaveBeenCalledWith('2027-01');
  });

  it('prevents deactivating a manual month billing once any payment has been collected', async () => {
    repo.findExistingBillings.mockResolvedValue([
      { id: 'b-1', studentId: 'stu-1', groupId: 'grp-1', yearMonth: '2026-10', amount: '250.00' },
    ]);
    repo.findPaidByStudentInGroupMonth.mockResolvedValue(new Map([['stu-1', 100]]));

    await expect(
      service.deactivateGroupMonth('grp-1', { yearMonth: '2026-10', studentId: 'stu-1' }, actor),
    ).rejects.toThrow(BadRequestException);
    expect(repo.deleteBillings).not.toHaveBeenCalled();
  });

  it('removes unpaid manual month billing and recalculates month cleanly', async () => {
    repo.findExistingBillings.mockResolvedValue([
      { id: 'b-1', studentId: 'stu-1', groupId: 'grp-1', yearMonth: '2026-10', amount: '250.00' },
    ]);
    repo.findPaidByStudentInGroupMonth.mockResolvedValue(new Map());
    repo.deleteBillings.mockResolvedValue(1);

    const res = await service.deactivateGroupMonth(
      'grp-1',
      { yearMonth: '2026-10', studentId: 'stu-1' },
      actor,
    );

    expect(res.removedCount).toBe(1);
    expect(repo.deleteBillings).toHaveBeenCalledWith('grp-1', '2026-10', ['stu-1']);
    expect(monthlySettlementService.recalculateMonth).toHaveBeenCalledWith('2026-10');
  });

  it('throws NotFoundException when group does not exist', async () => {
    repo.findGroup.mockResolvedValue(null);

    await expect(
      service.activateGroupMonth('missing-grp', { yearMonth: '2026-10' }, actor),
    ).rejects.toThrow(NotFoundException);
  });

  it('prefers live groupMonthlyPrice over stale agreedMonthlyPrice when activating a month', async () => {
    repo.findGroup.mockResolvedValue({ id: 'grp-1', name: 'مجموعة 3 ثانوي', isActive: true });
    repo.findActiveEnrollmentsForGroup.mockResolvedValue([
      {
        id: 'enr-1',
        studentId: 'stu-1',
        groupId: 'grp-1',
        startDate: '2026-12-01',
        endDate: null,
        agreedMonthlyPrice: '150.00',
        agreedSessionsCount: 4,
        agreedSessionPrice: '37.50',
        groupMonthlyPrice: '270.00',
        groupMonthlySessionsCount: 4,
        groupCalculatedSessionPrice: '67.50',
      },
    ]);
    repo.findExistingBillings.mockResolvedValue([]);
    repo.insertBillings.mockImplementation(async (rows: any[]) => rows);

    await service.activateGroupMonth('grp-1', { yearMonth: '2026-10' }, actor);

    expect(repo.insertBillings).toHaveBeenCalledWith([
      expect.objectContaining({
        studentId: 'stu-1',
        groupId: 'grp-1',
        yearMonth: '2026-10',
        amount: '270.00',
      }),
    ]);
  });
});
