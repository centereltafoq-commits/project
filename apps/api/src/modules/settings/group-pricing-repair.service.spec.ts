import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Reflector } from '@nestjs/core';
import { GroupRevenueSplitMethod, PERMISSIONS, SystemRole } from '@edu-center/shared';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { GroupPricingRepairController } from './group-pricing-repair.controller';
import { GroupPricingRepairService } from './group-pricing-repair.service';
import * as splitAuditHelper from './group-payment-splits-audit.helper';
import * as splitResyncHelper from '../groups/group-policy-split-resync.helper';

vi.mock('./group-payment-splits-audit.helper', () => ({
  auditOpenMonthPaymentSplits: vi.fn(),
}));

vi.mock('../groups/group-policy-split-resync.helper', () => ({
  resyncOpenMonthPaymentSplitsInTx: vi.fn(),
}));

const ownerActor = {
  id: 'owner-1',
  email: 'owner@center.com',
  fullName: 'المالك',
  roleCode: SystemRole.OWNER,
  permissions: [PERMISSIONS.SETTINGS_MANAGE],
};

describe('GroupPricingRepairService & Controller', () => {
  beforeEach(() => {
    vi.mocked(splitAuditHelper.auditOpenMonthPaymentSplits).mockReset();
    vi.mocked(splitAuditHelper.auditOpenMonthPaymentSplits).mockResolvedValue({
      mismatchedSplitGroupsCount: 0,
      mismatchedSplitReceiptsCount: 0,
      affectedSplitGroups: [],
    });
    vi.mocked(splitResyncHelper.resyncOpenMonthPaymentSplitsInTx).mockReset();
    vi.mocked(splitResyncHelper.resyncOpenMonthPaymentSplitsInTx).mockResolvedValue({
      updatedAllocationsCount: 0,
    });
  });

  it('enforces OWNER role and SETTINGS_MANAGE permission on maintenance controller', () => {
    const reflector = new Reflector();
    expect(reflector.get<string[]>(ROLES_KEY, GroupPricingRepairController)).toEqual([
      SystemRole.OWNER,
    ]);
    expect(reflector.get<string[]>(REQUIRED_PERMISSIONS_KEY, GroupPricingRepairController)).toEqual([
      PERMISSIONS.SETTINGS_MANAGE,
    ]);
  });

  it('returns alreadySynced immediately without creating backup or mutating DB when zero mismatches exist', async () => {
    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
      transaction: vi.fn(),
    };
    const mockBackups = { createBackup: vi.fn() };
    const mockSettlement = { recalculateMonth: vi.fn() };
    const mockAudit = { record: vi.fn() };
    const mockCache = { invalidatePrefix: vi.fn() };

    const service = new GroupPricingRepairService(
      mockDb as any,
      mockBackups as any,
      mockSettlement as any,
      mockAudit as any,
      mockCache as any,
    );

    const res = await service.runRepair(ownerActor);
    expect(res.alreadySynced).toBe(true);
    expect(res.updatedEnrollmentsCount).toBe(0);
    expect(mockBackups.createBackup).not.toHaveBeenCalled();
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(mockSettlement.recalculateMonth).not.toHaveBeenCalled();
  });

  it('creates automatic backup, freezes prior open months, syncs mismatched enrollments, recalculates open months, and clears cache', async () => {
    const mismatched = [
      {
        enrollmentId: 'enr-1',
        studentId: 'stu-1',
        groupId: 'grp-1',
        groupCode: 'GRP-6390',
        groupName: 'انجليزي 3ع',
        agreedMonthlyPrice: '150.00',
        groupMonthlyPrice: '240.00',
        groupSessionsCount: 4,
        groupCalculatedSessionPrice: '60.00',
      },
      {
        enrollmentId: 'enr-2',
        studentId: 'stu-2',
        groupId: 'grp-1',
        groupCode: 'GRP-6390',
        groupName: 'انجليزي 3ع',
        agreedMonthlyPrice: '150.00',
        groupMonthlyPrice: '240.00',
        groupSessionsCount: 4,
        groupCalculatedSessionPrice: '60.00',
      },
    ];

    let dbSelectCall = 0;
    const mockDb = {
      select: vi.fn().mockImplementation(() => {
        dbSelectCall += 1;
        if (dbSelectCall === 1) {
          return {
            from: () => ({
              innerJoin: () => ({
                where: vi.fn().mockResolvedValue(mismatched),
              }),
            }),
          };
        }
        if (dbSelectCall === 2) {
          return {
            from: () => ({
              where: vi.fn().mockResolvedValue([
                { groupId: 'grp-1', studentId: 'stu-1', yearMonth: '2026-11' },
                { groupId: 'grp-1', studentId: 'stu-2', yearMonth: '2026-11' },
              ]),
            }),
          };
        }
        return {
          from: () => ({
            where: vi.fn().mockResolvedValue([]),
          }),
        };
      }),
      transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
        const txUpdateWhere = vi.fn().mockResolvedValue(undefined);
        const txUpdateSet = vi.fn().mockReturnValue({ where: txUpdateWhere });
        const txInsertConflict = vi.fn().mockResolvedValue(undefined);
        const txInsertValues = vi.fn().mockReturnValue({ onConflictDoNothing: txInsertConflict });
        let txSelectCall = 0;
        const tx = {
          select: vi.fn().mockImplementation(() => {
            txSelectCall += 1;
            if (txSelectCall === 1) {
              return {
                from: () => ({
                  innerJoin: () => ({
                    where: vi.fn().mockResolvedValue(mismatched),
                  }),
                }),
              };
            }
            return {
              from: () => ({
                where: vi.fn().mockResolvedValue([
                  { studentId: 'stu-1', groupId: 'grp-1', yearMonth: '2026-11', totalDue: '150.00' },
                  { studentId: 'stu-2', groupId: 'grp-1', yearMonth: '2026-11', totalDue: '150.00' },
                ]),
              }),
            };
          }),
          selectDistinct: vi.fn().mockReturnValue({
            from: () => ({
              where: vi.fn().mockResolvedValue([{ yearMonth: '2026-12' }]),
            }),
          }),
          insert: vi.fn().mockReturnValue({ values: txInsertValues }),
          update: vi.fn().mockReturnValue({ set: txUpdateSet }),
        };
        const out = await fn(tx);
        expect(txInsertValues).toHaveBeenCalledTimes(1);
        expect(txUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({
            agreedMonthlyPrice: '240.00',
            agreedSessionsCount: 4,
            agreedSessionPrice: '60.00',
            hasCustomPricing: false,
          }),
        );
        return out;
      }),
    };

    const mockBackups = {
      createBackup: vi.fn().mockResolvedValue({ fileName: 'backup-pre-repair.sql.gz' }),
    };
    const mockSettlement = { recalculateMonth: vi.fn().mockResolvedValue({}) };
    const mockAudit = { record: vi.fn().mockResolvedValue(undefined) };
    const mockCache = { invalidatePrefix: vi.fn().mockResolvedValue(undefined) };

    const service = new GroupPricingRepairService(
      mockDb as any,
      mockBackups as any,
      mockSettlement as any,
      mockAudit as any,
      mockCache as any,
    );

    const res = await service.runRepair(ownerActor);
    expect(res.alreadySynced).toBe(false);
    expect(res.backupFileName).toBe('backup-pre-repair.sql.gz');
    expect(res.updatedGroupsCount).toBe(1);
    expect(res.updatedEnrollmentsCount).toBe(2);
    expect(res.preservedPriorRecordsCount).toBe(2);
    expect(mockBackups.createBackup).toHaveBeenCalledWith('MANUAL', ownerActor);
    expect(mockSettlement.recalculateMonth).toHaveBeenCalled();
    expect(mockCache.invalidatePrefix).toHaveBeenCalledWith('');
    expect(mockAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SYNC_HISTORICAL_GROUP_PRICES',
        entityId: 'maintenance-group-pricing-sync',
      }),
    );
  });

  it('syncs mismatched open-month receipt splits even when enrollment prices already match, and records payout-blocked groups cleanly', async () => {
    vi.mocked(splitAuditHelper.auditOpenMonthPaymentSplits).mockResolvedValue({
      mismatchedSplitGroupsCount: 2,
      mismatchedSplitReceiptsCount: 17,
      affectedSplitGroups: [
        {
          groupId: 'grp-7106',
          groupCode: 'GRP-7106',
          groupName: 'مجموعه رابعه ابتدائى 1 رياضه على',
          primaryTeacherId: 'tch-1',
          monthlyPrice: 200,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 130,
          centerSharePerStudent: 70,
          teacherPercentage: 0,
          affectedReceiptsCount: 10,
          policySummaryLabel: '130 ج.م مدرس / 70 ج.م سنتر',
        },
        {
          groupId: 'grp-7043',
          groupCode: 'GRP-7043',
          groupName: 'مجموعه اولى اعدادى 1 انجليزى احمد ع',
          primaryTeacherId: 'tch-2',
          monthlyPrice: 230,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 190,
          centerSharePerStudent: 40,
          teacherPercentage: 0,
          affectedReceiptsCount: 7,
          policySummaryLabel: '190 ج.م مدرس / 40 ج.م سنتر',
        },
      ],
    });
    vi.mocked(splitResyncHelper.resyncOpenMonthPaymentSplitsInTx)
      .mockResolvedValueOnce({ updatedAllocationsCount: 10 })
      .mockRejectedValueOnce(
        new ConflictException('تم صرف مستحقات المدرس بالفعل على هذه المجموعة'),
      );

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
      transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn({})),
    };
    const mockBackups = {
      createBackup: vi.fn().mockResolvedValue({ fileName: 'backup-splits.sql.gz' }),
    };
    const mockSettlement = { recalculateMonth: vi.fn().mockResolvedValue({}) };
    const mockAudit = { record: vi.fn().mockResolvedValue(undefined) };
    const mockCache = { invalidatePrefix: vi.fn().mockResolvedValue(undefined) };

    const service = new GroupPricingRepairService(
      mockDb as any,
      mockBackups as any,
      mockSettlement as any,
      mockAudit as any,
      mockCache as any,
    );

    const res = await service.runRepair(ownerActor);
    expect(res.alreadySynced).toBe(false);
    expect(res.updatedSplitGroupsCount).toBe(1);
    expect(res.updatedSplitReceiptsCount).toBe(10);
    expect(res.skippedSplitGroups).toHaveLength(1);
    expect(res.skippedSplitGroups[0]?.groupCode).toBe('GRP-7043');
    expect(mockBackups.createBackup).toHaveBeenCalledWith('MANUAL', ownerActor);
    expect(mockSettlement.recalculateMonth).toHaveBeenCalledWith(res.currentYearMonth);
    expect(mockCache.invalidatePrefix).toHaveBeenCalledWith('');
  });
});
