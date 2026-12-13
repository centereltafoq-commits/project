import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { GroupMonthlyPricingService } from './group-monthly-pricing.service';

describe('GroupMonthlyPricingService', () => {
  const makeFixture = (overrides?: {
    group?: any;
    yearRows?: any[];
    closedMonths?: Set<string>;
    upsertResult?: any;
    deleteResult?: any;
  }) => {
    const defaultGroup = {
      id: 'grp-1',
      name: 'فيزياء 3 ثانوي',
      groupCode: 'GRP-1',
      monthlyPrice: '200.00',
      monthlySessionsCount: 4,
      calculatedSessionPrice: '50.00',
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: '150.00',
      centerSharePerStudent: '50.00',
      teacherPercentage: '0.00',
    };

    const repo = {
      findGroupWithPolicy: vi.fn().mockResolvedValue(overrides && 'group' in overrides ? overrides.group : defaultGroup),
      findByGroupAndYear: vi.fn().mockResolvedValue(overrides?.yearRows ?? []),
      findClosedMonthsForYear: vi.fn().mockResolvedValue(overrides?.closedMonths ?? new Set<string>()),
      upsertInTx: vi.fn().mockResolvedValue(
        overrides?.upsertResult ?? {
          id: 'gmp-1',
          groupId: 'grp-1',
          yearMonth: '2026-03',
          monthlyPrice: '300.00',
          monthlySessionsCount: 6,
          calculatedSessionPrice: '50.00',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '220.00',
          centerSharePerStudent: '80.00',
          teacherPercentage: '0.00',
          notes: 'مراجعة نهائية',
          updatedAt: new Date('2026-02-01T10:00:00Z'),
        },
      ),
      deleteInTx: vi.fn().mockResolvedValue(
        overrides?.deleteResult ?? {
          id: 'gmp-1',
          groupId: 'grp-1',
          yearMonth: '2026-03',
          monthlyPrice: '300.00',
        },
      ),
    };

    const settlementService = {
      recalculateMonth: vi.fn().mockResolvedValue(undefined),
    };
    const auditLogsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };
    const cache = {
      invalidatePrefix: vi.fn().mockResolvedValue(undefined),
    };

    const service = new GroupMonthlyPricingService(
      repo as any,
      settlementService as any,
      auditLogsService as any,
      cache as any,
    );

    const actor = {
      id: 'owner-1',
      fullName: 'المدير',
      roleCode: 'OWNER',
      permissions: ['GROUPS_MANAGE', 'FINANCE_VIEW'],
    } as any;

    return { service, repo, settlementService, auditLogsService, cache, actor };
  };

  it('builds a 12-month pricing schedule combining custom monthly overrides with group defaults and closed flags', async () => {
    const { service } = makeFixture({
      yearRows: [
        {
          id: 'gmp-3',
          groupId: 'grp-1',
          yearMonth: '2026-03',
          monthlyPrice: '300.00',
          monthlySessionsCount: 6,
          calculatedSessionPrice: '50.00',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '220.00',
          centerSharePerStudent: '80.00',
          teacherPercentage: '0.00',
          notes: 'شهر المراجعة',
          updatedAt: new Date('2026-02-15T10:00:00Z'),
        },
      ],
      closedMonths: new Set(['2026-01']),
    });

    const result = await service.getYearSchedule('grp-1', 2026);
    expect(result.months).toHaveLength(12);
    expect(result.defaultPricing.monthlyPrice).toBe(200);

    const jan = result.months[0]!;
    expect(jan.yearMonth).toBe('2026-01');
    expect(jan.isCustom).toBe(false);
    expect(jan.isClosed).toBe(true);
    expect(jan.monthlyPrice).toBe(200);

    const mar = result.months[2]!;
    expect(mar.yearMonth).toBe('2026-03');
    expect(mar.isCustom).toBe(true);
    expect(mar.isClosed).toBe(false);
    expect(mar.monthlyPrice).toBe(300);
    expect(mar.monthlySessionsCount).toBe(6);
    expect(mar.teacherSharePerStudent).toBe(220);
    expect(mar.centerSharePerStudent).toBe(80);
  });

  it('upserts a custom month price, auto-computes session price & complement center share, and recalculates the month', async () => {
    const { service, repo, settlementService, auditLogsService, actor } = makeFixture();

    await service.upsertMonthPricing(
      'grp-1',
      '2026-03',
      {
        monthlyPrice: 300,
        monthlySessionsCount: 6,
        teacherSharePerStudent: 220,
        notes: 'مراجعة نهائية',
      },
      actor,
    );

    expect(repo.upsertInTx).toHaveBeenCalledWith(
      'grp-1',
      '2026-03',
      expect.objectContaining({
        monthlyPrice: '300.00',
        monthlySessionsCount: 6,
        calculatedSessionPrice: '50.00',
        teacherSharePerStudent: '220.00',
        centerSharePerStudent: '80.00',
        updatedByUserId: 'owner-1',
      }),
    );
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-03');
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPSERT_GROUP_MONTHLY_PRICING',
        entityType: 'GROUP',
        entityId: 'grp-1',
      }),
    );
  });

  it('rejects invalid yearMonth format or teacher+center shares exceeding monthlyPrice', async () => {
    const { service, actor } = makeFixture();

    await expect(
      service.upsertMonthPricing('grp-1', '2026-13', { monthlyPrice: 200, monthlySessionsCount: 4 }, actor),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.upsertMonthPricing(
        'grp-1',
        '2026-03',
        {
          monthlyPrice: 200,
          monthlySessionsCount: 4,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 150,
          centerSharePerStudent: 100,
        },
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('propagates ConflictException when trying to modify or delete pricing of a closed month', async () => {
    const { service, repo, settlementService, actor } = makeFixture();
    repo.upsertInTx.mockRejectedValue(new ConflictException('الشهر مغلق'));
    repo.deleteInTx.mockRejectedValue(new ConflictException('الشهر مغلق'));

    await expect(
      service.upsertMonthPricing('grp-1', '2026-01', { monthlyPrice: 250, monthlySessionsCount: 4 }, actor),
    ).rejects.toThrow(ConflictException);

    await expect(service.deleteMonthPricing('grp-1', '2026-01', actor)).rejects.toThrow(
      ConflictException,
    );
    expect(settlementService.recalculateMonth).not.toHaveBeenCalled();
  });

  it('deletes a custom month price and recalculates that month back to default group pricing', async () => {
    const { service, repo, settlementService, actor } = makeFixture();

    const res = await service.deleteMonthPricing('grp-1', '2026-03', actor);
    expect(repo.deleteInTx).toHaveBeenCalledWith('grp-1', '2026-03');
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-03');
    expect(res.deleted).toBe(true);
  });

  it('throws NotFoundException if the group does not exist', async () => {
    const { service } = makeFixture({ group: null });
    await expect(service.getYearSchedule('missing', 2026)).rejects.toThrow(NotFoundException);
  });
});
