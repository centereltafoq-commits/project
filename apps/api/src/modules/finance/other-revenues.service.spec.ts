import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  CenterRevenueCategory,
  PaymentMethod,
  SystemRole,
} from '@edu-center/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OtherRevenuesService } from './other-revenues.service';

describe('OtherRevenuesService', () => {
  const actor = {
    id: 'user-1',
    fullName: 'أسيستنت التحصيل',
    roleCode: SystemRole.ASSISTANT,
    permissions: [],
  } as any;

  let repo: any;
  let settlement: any;
  let audit: any;
  let cache: any;
  let service: OtherRevenuesService;

  beforeEach(() => {
    repo = {
      findPaginatedWithSummary: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(async (values) => ({
        id: 'rev-1',
        ...values,
        amount: Number(values.amount),
      })),
      update: vi.fn(async (id, patch) => ({
        id,
        category: CenterRevenueCategory.NOTEBOOKS,
        title: 'مذكرة لغة عربية',
        amount: 350,
        revenueDate: '2026-12-23',
        yearMonth: '2026-12',
        paymentMethod: PaymentMethod.CASH,
        ...patch,
      })),
      delete: vi.fn(async () => undefined),
    };
    settlement = {
      assertMonthOpen: vi.fn(async () => undefined),
    };
    audit = {
      record: vi.fn(async () => undefined),
    };
    cache = {
      invalidatePrefix: vi.fn(async () => undefined),
    };
    service = new OtherRevenuesService(repo, settlement, audit, cache);
  });

  it('creates an additional revenue entry, records audit log, and invalidates dashboard/finance caches', async () => {
    const created = await service.create(
      {
        category: CenterRevenueCategory.NOTEBOOKS,
        title: '  بيع مذكرات ثالثة ثانوي  ',
        amount: 450,
        revenueDate: '2026-12-23',
        paymentMethod: PaymentMethod.CASH,
      },
      actor,
    );

    expect(settlement.assertMonthOpen).toHaveBeenCalledWith('2026-12');
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        category: CenterRevenueCategory.NOTEBOOKS,
        title: 'بيع مذكرات ثالثة ثانوي',
        amount: '450.00',
        yearMonth: '2026-12',
        recordedByUserId: 'user-1',
      }),
    );
    expect(created.amount).toBe(450);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_OTHER_REVENUE_CREATE',
        entityType: 'center_revenue',
        entityId: 'rev-1',
      }),
    );
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('dashboard:summary:');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('reports:');
  });

  it('rejects creation when target accounting month is closed', async () => {
    settlement.assertMonthOpen.mockRejectedValueOnce(new ConflictException('الشهر مغلق'));

    await expect(
      service.create(
        {
          category: CenterRevenueCategory.BOOKS,
          title: 'كتب خارجية',
          amount: 200,
          revenueDate: '2026-11-15',
        },
        actor,
      ),
    ).rejects.toThrow(ConflictException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when updating or deleting a missing revenue', async () => {
    repo.findById.mockResolvedValue(null);

    await expect(service.update('missing-id', { amount: 100 }, actor)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.remove('missing-id', actor)).rejects.toThrow(NotFoundException);
  });
});
