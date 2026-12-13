import { describe, expect, it, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { GroupPricingRepairController } from './group-pricing-repair.controller';
import { GroupPricingRepairService } from './group-pricing-repair.service';

const ownerActor = {
  id: 'owner-1',
  email: 'owner@center.com',
  fullName: 'المالك',
  roleCode: SystemRole.OWNER,
  permissions: [PERMISSIONS.SETTINGS_MANAGE],
};

describe('GroupPricingRepairService & Controller', () => {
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
});
