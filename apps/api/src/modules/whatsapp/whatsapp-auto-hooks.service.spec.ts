import { describe, expect, it, vi } from 'vitest';
import { AttendanceStatus } from '@edu-center/shared';
import { WhatsappAutoHooksService } from './whatsapp-auto-hooks.service';

describe('WhatsappAutoHooksService', () => {
  it('skips enqueueing when automation is disabled or provider is MANUAL_WEB', async () => {
    const queueService = { enqueueMessage: vi.fn() };
    const hooks = new WhatsappAutoHooksService(
      { getSettings: vi.fn().mockResolvedValue({ enabled: false, provider: 'BAILEYS' }) } as never,
      {} as never,
      {} as never,
      queueService as never,
    );

    await hooks.onPaymentReceipt({
      paymentId: 'p1',
      receiptNumber: 'RCP-1',
      studentId: 's1',
      studentName: 'أحمد',
      yearMonth: '2026-12',
      amount: 200,
    });
    expect(queueService.enqueueMessage).not.toHaveBeenCalled();
  });

  it('respects operatorChoice override on payment receipt and uses idempotent key', async () => {
    const queueService = { enqueueMessage: vi.fn().mockResolvedValue({ queued: true }) };
    const hooks = new WhatsappAutoHooksService(
      {
        getSettings: vi.fn().mockResolvedValue({
          enabled: true,
          provider: 'BAILEYS',
          allowOperatorOverride: true,
          autoNotifyPayment: false,
          recipientPhonePreference: 'guardian',
        }),
      } as never,
      {
        getCenterName: vi.fn().mockResolvedValue('سنتر التفوق'),
        findStudentsByIds: vi.fn().mockResolvedValue([
          {
            studentId: 's1',
            studentCode: 'STU-1',
            studentName: 'أحمد علي',
            gradeLevel: 'الأول الثانوي',
            phone: '01111111111',
            guardianPhone: '01012345678',
          },
        ]),
        findStudentMonthRemaining: vi.fn().mockResolvedValue(50),
      } as never,
      { listTemplates: vi.fn().mockResolvedValue([]) } as never,
      queueService as never,
    );

    await hooks.onPaymentReceipt({
      paymentId: 'pay-99',
      receiptNumber: 'RCP-99',
      studentId: 's1',
      studentName: 'أحمد علي',
      yearMonth: '2026-12',
      amount: 150,
      operatorChoice: true,
    });

    expect(queueService.enqueueMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        externalEventKey: 'wa:pay:pay-99',
        recipientPhone: '01012345678',
        category: 'PAYMENT',
        bypassCooldown: true,
      }),
    );
  });

  it('enqueues only ABSENT entries when absence toggle is enabled and attendance is disabled', async () => {
    const queueService = { enqueueMessage: vi.fn().mockResolvedValue({ queued: true }) };
    const hooks = new WhatsappAutoHooksService(
      {
        getSettings: vi.fn().mockResolvedValue({
          enabled: true,
          provider: 'BAILEYS',
          allowOperatorOverride: true,
          autoNotifyAbsence: true,
          autoNotifyAttendance: false,
          recipientPhonePreference: 'auto',
        }),
      } as never,
      {
        getCenterName: vi.fn().mockResolvedValue('سنتر التفوق'),
        findStudentsByIds: vi.fn().mockResolvedValue([
          {
            studentId: 's1',
            studentCode: 'STU-1',
            studentName: 'سارة',
            gradeLevel: 'الثاني الإعدادي',
            phone: '01222222222',
            guardianPhone: null,
          },
        ]),
      } as never,
      { listTemplates: vi.fn().mockResolvedValue([]) } as never,
      queueService as never,
    );

    await hooks.onAttendanceRecorded({
      sessionId: 'sess-1',
      groupId: 'grp-1',
      groupName: 'عربي أ',
      sessionDate: '2026-12-19',
      entries: [
        { studentId: 's1', status: AttendanceStatus.ABSENT },
        { studentId: 's2', status: AttendanceStatus.PRESENT },
      ],
    });

    expect(queueService.enqueueMessage).toHaveBeenCalledTimes(1);
    expect(queueService.enqueueMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        externalEventKey: 'wa:att:sess-1:s1:ABSENT',
        recipientPhone: '01222222222',
        category: 'ABSENCE',
      }),
    );
  });
});
