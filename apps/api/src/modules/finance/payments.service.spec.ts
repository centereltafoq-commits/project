import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentMethod } from '@edu-center/shared';
import { PaymentsService } from './payments.service';

describe('PaymentsService - audit log enrichment, batch group collection, and direct reversal', () => {
  let service: PaymentsService;
  let queryRepo: any;
  let writeRepo: any;
  let groupCollectionRepo: any;
  let monthlySettlementService: any;
  let auditLogsService: any;
  let cache: any;

  const actor: any = {
    id: 'user-1',
    fullName: 'صاحب السنتر',
    roleCode: 'OWNER',
    permissions: [],
  };

  beforeEach(() => {
    queryRepo = { findPaginated: vi.fn() };
    writeRepo = {
      createPaymentWithAllocations: vi.fn(),
      createBatchGroupPayments: vi.fn(),
      reversePaymentTx: vi.fn(),
    };
    groupCollectionRepo = {
      getGroupCollectionSheet: vi.fn(),
    };
    monthlySettlementService = {
      withPaymentSettlement: vi.fn(async (_month, post) => post({})),
      recalculateMonthInTransaction: vi.fn().mockResolvedValue({}),
      ensureOpenMonthSynced: vi.fn().mockResolvedValue(undefined),
      recalculateMonth: vi.fn().mockResolvedValue({}),
    };
    auditLogsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };
    cache = {
      invalidatePrefix: vi.fn().mockResolvedValue(undefined),
    };
    service = new PaymentsService(
      queryRepo,
      writeRepo,
      monthlySettlementService,
      auditLogsService,
      cache,
      groupCollectionRepo,
    );
  });

  it('rejects an allocation even one cent under the receipt total', async () => {
    await expect(service.collectPayment({
      studentId: 'stu-1', yearMonth: '2026-12', amount: 50,
      allocations: [{ groupId: 'grp-1', amount: 49.99 }],
    }, actor)).rejects.toMatchObject({ status: 400 });
    expect(writeRepo.createPaymentWithAllocations).not.toHaveBeenCalled();
  });

  it('includes studentName and studentCode in audit log afterData on single payment collection', async () => {
    writeRepo.createPaymentWithAllocations.mockResolvedValue({
      id: 'pay-1',
      receiptNumber: 'RCP-202612-AAA111',
      studentId: 'stu-1',
      studentCode: 'STU-001',
      studentName: 'زهره بدري',
      yearMonth: '2026-12',
      amount: 150,
      paymentDate: '2026-12-06',
      paymentMethod: PaymentMethod.CASH,
      allocations: [{ groupId: 'grp-1', groupName: 'كيمياء', allocatedAmount: 150 }],
    });

    await service.collectPayment(
      {
        studentId: 'stu-1',
        yearMonth: '2026-12',
        amount: 150,
        allocations: [{ groupId: 'grp-1', amount: 150 }],
      },
      actor,
    );

    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_COLLECT_PAYMENT',
        entityId: 'pay-1',
        afterData: expect.objectContaining({
          studentId: 'stu-1',
          studentName: 'زهره بدري',
          studentCode: 'STU-001',
          receiptNumber: 'RCP-202612-AAA111',
          amount: 150,
        }),
      }),
    );
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('finance:auto-synced:');
  });

  it('collects batch group payments atomically, recalculates once before/after, and records per-student audit logs', async () => {
    writeRepo.createBatchGroupPayments.mockResolvedValue({
      groupId: 'grp-1',
      groupName: 'مجموعة 3 ثانوي كيمياء',
      groupCode: 'GRP-1',
      yearMonth: '2026-12',
      receipts: [
        {
          id: 'pay-1',
          receiptNumber: 'RCP-202612-111111',
          studentId: 'stu-1',
          studentCode: 'STU-1',
          studentName: 'أحمد علي',
          yearMonth: '2026-12',
          amount: 150,
          paymentDate: '2026-12-06',
          paymentMethod: PaymentMethod.CASH,
          allocations: [{ groupId: 'grp-1', groupName: 'مجموعة 3 ثانوي كيمياء', allocatedAmount: 150 }],
        },
        {
          id: 'pay-2',
          receiptNumber: 'RCP-202612-222222',
          studentId: 'stu-2',
          studentCode: 'STU-2',
          studentName: 'سارة محمد',
          yearMonth: '2026-12',
          amount: 100,
          paymentDate: '2026-12-06',
          paymentMethod: PaymentMethod.CASH,
          allocations: [{ groupId: 'grp-1', groupName: 'مجموعة 3 ثانوي كيمياء', allocatedAmount: 100 }],
        },
      ],
    });

    const result = await service.collectGroupBatch(
      {
        groupId: 'grp-1',
        yearMonth: '2026-12',
        paymentMethod: PaymentMethod.CASH,
        items: [
          { studentId: 'stu-1', amount: 150 },
          { studentId: 'stu-2', amount: 100 },
        ],
      },
      actor,
    );

    expect(result.count).toBe(2);
    expect(result.totalCollected).toBe(250);
    expect(monthlySettlementService.withPaymentSettlement).toHaveBeenCalledWith('2026-12', expect.any(Function));
    expect(auditLogsService.record).toHaveBeenCalledTimes(2);
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_COLLECT_PAYMENT',
        entityId: 'pay-2',
        afterData: expect.objectContaining({
          studentName: 'سارة محمد',
          studentCode: 'STU-2',
          amount: 100,
        }),
      }),
    );
  });

  it('reverses a payment directly, recalculates month, invalidates caches, and links AUDIT_ROLLBACK to original audit log', async () => {
    writeRepo.reversePaymentTx.mockResolvedValue({
      payment: {
        id: 'pay-1',
        receiptNumber: 'RCP-202612-111111',
        studentId: 'stu-1',
        studentName: 'أحمد علي',
        studentCode: 'STU-1',
        yearMonth: '2026-12',
        amount: 150,
        paymentDate: '2026-12-06',
        paymentMethod: PaymentMethod.CASH,
      },
      allocations: [{ groupId: 'grp-1', groupName: 'كيمياء', groupCode: 'GRP-1', allocatedAmount: 150 }],
      originalAuditLogId: 'audit-orig-1',
    });

    const res = await service.reversePayment('pay-1', 'دفع بالخطأ', actor);

    expect(res.reversed).toBe(true);
    expect(res.amount).toBe(150);
    expect(writeRepo.reversePaymentTx).toHaveBeenCalledWith(
      'pay-1', { actorId: actor.id, reason: 'دفع بالخطأ' }, undefined, expect.any(Function),
    );
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('dashboard:summary:');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('reports:');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('finance:auto-synced:');
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUDIT_ROLLBACK',
        entityId: 'pay-1',
        metadata: expect.objectContaining({
          revertedAuditLogId: 'audit-orig-1',
          reason: 'دفع بالخطأ',
        }),
      }),
    );
  });

  it('reverses a legacy payment without original audit log using FINANCE_REVERSE_PAYMENT', async () => {
    writeRepo.reversePaymentTx.mockResolvedValue({
      payment: {
        id: 'pay-legacy',
        receiptNumber: 'RCP-202611-OLD',
        studentId: 'stu-9',
        studentName: 'محمود حسن',
        studentCode: 'STU-9',
        yearMonth: '2026-11',
        amount: 130,
        paymentDate: '2026-11-28',
        paymentMethod: PaymentMethod.CASH,
      },
      allocations: [],
      originalAuditLogId: null,
    });

    const res = await service.reversePayment('pay-legacy', undefined, actor);

    expect(res.reversed).toBe(true);
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_REVERSE_PAYMENT',
        entityId: 'pay-legacy',
      }),
    );
  });
});
