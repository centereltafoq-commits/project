import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentMethod, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PayoutsService } from './payouts.service';

describe('PayoutsService', () => {
  let service: PayoutsService;
  let teacherRepo: any;
  let assistantRepo: any;
  let settlementService: any;
  let auditLogsService: any;
  let cache: any;

  const actor: AuthenticatedUser = {
    id: 'user-owner-1',
    email: 'owner@center.com',
    fullName: 'صاحب السنتر',
    roleCode: SystemRole.OWNER,
    permissions: [],
  };

  beforeEach(() => {
    teacherRepo = {
      findPaginated: vi.fn(),
      createTx: vi.fn().mockResolvedValue({
        id: 'tpy-1',
        referenceNumber: 'TPY-202612-1001',
        teacherId: 'tch-1',
        teacherName: 'أ. محمود حسن',
        teacherCode: 'TCH-001',
        groupId: 'grp-1',
        groupName: 'فيزياء 3ث',
        yearMonth: '2026-12',
        amount: 500,
        payoutDate: '2026-12-06',
        paymentMethod: PaymentMethod.CASH,
      }),
      reverseTx: vi.fn().mockResolvedValue({
        payout: {
          id: 'tpy-1',
          referenceNumber: 'TPY-202612-1001',
          teacherId: 'tch-1',
          teacherName: 'أ. محمود حسن',
          teacherCode: 'TCH-001',
          groupId: 'grp-1',
          groupName: 'فيزياء 3ث',
          yearMonth: '2026-12',
          amount: 500,
          payoutDate: '2026-12-06',
          paymentMethod: PaymentMethod.CASH,
          notes: null,
        },
        originalAuditLogId: 'audit-orig-1',
      }),
    };

    assistantRepo = {
      findPaginated: vi.fn(),
      createTx: vi.fn().mockResolvedValue({
        id: 'apy-1',
        referenceNumber: 'APY-202612-2001',
        assistantId: 'ast-1',
        assistantName: 'سارة علي',
        assistantCode: 'AST-001',
        yearMonth: '2026-12',
        amount: 300,
        payoutDate: '2026-12-06',
        paymentMethod: PaymentMethod.CASH,
      }),
      reverseTx: vi.fn().mockResolvedValue({
        payout: {
          id: 'apy-1',
          referenceNumber: 'APY-202612-2001',
          assistantId: 'ast-1',
          assistantName: 'سارة علي',
          assistantCode: 'AST-001',
          yearMonth: '2026-12',
          amount: 300,
          payoutDate: '2026-12-06',
          paymentMethod: PaymentMethod.CASH,
          notes: null,
        },
        originalAuditLogId: null,
      }),
    };

    settlementService = {
      recalculateMonth: vi.fn().mockResolvedValue(undefined),
    };

    auditLogsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    cache = {
      invalidatePrefix: vi.fn().mockResolvedValue(undefined),
    };

    service = new PayoutsService(
      teacherRepo,
      assistantRepo,
      settlementService,
      auditLogsService,
      cache,
    );
  });

  it('records teacher payout with enriched audit data and invalidates finance:auto-synced cache', async () => {
    await service.recordTeacherPayout(
      {
        teacherId: 'tch-1',
        groupId: 'grp-1',
        yearMonth: '2026-12',
        amount: 500,
        payoutDate: '2026-12-06',
      },
      actor,
    );

    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_TEACHER_PAYOUT',
        entityType: 'teacher_payout',
        entityId: 'tpy-1',
        afterData: expect.objectContaining({
          teacherName: 'أ. محمود حسن',
          teacherCode: 'TCH-001',
          groupName: 'فيزياء 3ث',
          amount: 500,
        }),
      }),
    );
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('dashboard:summary:');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('reports:');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('finance:auto-synced:');
  });

  it('reverses teacher payout, recalculates month, invalidates caches, and links AUDIT_ROLLBACK', async () => {
    const res = await service.reverseTeacherPayout('tpy-1', 'صرف بالخطأ', actor);

    expect(teacherRepo.reverseTx).toHaveBeenCalledWith('tpy-1');
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-12');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('finance:auto-synced:');
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUDIT_ROLLBACK',
        entityType: 'teacher_payout',
        entityId: 'tpy-1',
        metadata: expect.objectContaining({
          revertedAuditLogId: 'audit-orig-1',
          reason: 'صرف بالخطأ',
        }),
      }),
    );
    expect(res.reversed).toBe(true);
    expect(res.referenceNumber).toBe('TPY-202612-1001');
  });

  it('reverses assistant payout and logs FINANCE_REVERSE_ASSISTANT_PAYOUT when no original audit exists', async () => {
    const res = await service.reverseAssistantPayout('apy-1', 'تعديل الراتب', actor);

    expect(assistantRepo.reverseTx).toHaveBeenCalledWith('apy-1');
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-12');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('finance:auto-synced:');
    expect(auditLogsService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'FINANCE_REVERSE_ASSISTANT_PAYOUT',
        entityType: 'assistant_payout',
        entityId: 'apy-1',
        afterData: expect.objectContaining({
          assistantName: 'سارة علي',
          assistantCode: 'AST-001',
        }),
      }),
    );
    expect(res.reversed).toBe(true);
    expect(res.amount).toBe(300);
  });
});
