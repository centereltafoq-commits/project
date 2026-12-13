import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceStatus } from '@edu-center/shared';
import { ParentNotificationsService } from './parent-notifications.service';

describe('ParentNotificationsService (ERP Bridge & Auto-Alerts)', () => {
  let configService: any;
  let gatewayClient: any;
  let repo: any;
  let auditLogsService: any;
  let service: ParentNotificationsService;

  const activeConfig = {
    enabled: true,
    gatewayUrl: 'https://gateway.example.workers.dev',
    gatewayApiKey: 'secret-center-key',
    tursoDatabaseUrl: 'libsql://demo.turso.io',
    tursoAuthToken: 'turso-secret',
    retentionDays: 30,
    autoNotifyAbsence: true,
    autoNotifyAttendance: false,
    autoNotifyPayment: true,
  };

  beforeEach(() => {
    configService = {
      loadConfig: vi.fn().mockReturnValue(activeConfig),
      saveConfig: vi.fn().mockImplementation((dto) => ({ ...activeConfig, ...dto })),
      toPublicConfig: vi.fn().mockImplementation((cfg) => ({
        ...cfg,
        hasGatewayApiKey: true,
        gatewayApiKeyPreview: 'secr••••••-key',
        hasTursoAuthToken: true,
        tursoAuthTokenPreview: 'turs••••••cret',
        isConfigured: true,
      })),
    };
    gatewayClient = {
      pushConfig: vi.fn().mockResolvedValue({ ok: true }),
      syncStudents: vi.fn().mockResolvedValue({ ok: true, syncedCount: 1, skippedInvalidPhoneCount: 0 }),
      sendMessages: vi.fn().mockResolvedValue({
        ok: true,
        sentCount: 1,
        duplicateSkippedCount: 0,
        invalidPhoneCount: 0,
        retentionDays: 30,
      }),
      getDeliveryReport: vi.fn().mockResolvedValue({ data: [], summary: {}, meta: {} }),
    };
    repo = {
      getCenterName: vi.fn().mockResolvedValue('سنتر التفوق'),
      fetchStudentSnapshots: vi.fn().mockResolvedValue([
        {
          centerStudentId: 'stu-1',
          guardianPhone: '01012345678',
          studentName: 'أحمد محمد',
          studentCode: 'STU-101',
          gradeLevel: 'الأول الثانوي',
          monthYear: '2026-12',
          monthPresentCount: 3,
          monthAbsentCount: 1,
          monthTotalSessions: 4,
          monthRemainingBalance: 0,
          groups: [],
        },
      ]),
      findOverdueStudentsInMonth: vi.fn().mockResolvedValue([
        {
          studentId: 'stu-1',
          studentName: 'أحمد محمد',
          guardianPhone: '01012345678',
          phone: '01012345678',
          groupId: 'grp-1',
          groupName: 'فيزياء أ',
          remainingBalance: '150.00',
        },
      ]),
    };
    auditLogsService = { record: vi.fn().mockResolvedValue(undefined) };

    service = new ParentNotificationsService(
      configService,
      gatewayClient,
      repo,
      auditLogsService,
    );
  });

  it('sends automatic payment receipt notification & refreshes student snapshot when enabled', async () => {
    await service.notifyPaymentReceipt({
      paymentId: 'pay-1',
      receiptNumber: 'RCP-1001',
      studentId: 'stu-1',
      studentName: 'أحمد محمد',
      yearMonth: '2026-12',
      amount: 200,
    });

    expect(gatewayClient.syncStudents).toHaveBeenCalledTimes(1);
    expect(gatewayClient.sendMessages).toHaveBeenCalledWith(
      activeConfig,
      [
        expect.objectContaining({
          externalEventKey: 'payment:pay-1',
          guardianPhone: '01012345678',
          channel: 'FINANCE',
          category: 'PAYMENT_RECEIPT',
        }),
      ],
    );
  });

  it('sends automatic absence alert only for ABSENT students when autoNotifyAttendance is false', async () => {
    await service.notifyAttendanceRecorded({
      sessionId: 'sess-1',
      groupName: 'فيزياء أ',
      sessionDate: '2026-12-09',
      yearMonth: '2026-12',
      entries: [
        { studentId: 'stu-1', status: AttendanceStatus.ABSENT },
        { studentId: 'stu-2', status: AttendanceStatus.PRESENT },
      ],
    });

    expect(gatewayClient.sendMessages).toHaveBeenCalledWith(
      activeConfig,
      [
        expect.objectContaining({
          externalEventKey: 'att:sess-1:stu-1:ABSENT',
          channel: 'ATTENDANCE',
          category: 'ABSENCE_ALERT',
        }),
      ],
    );
  });

  it('dispatches deduplicated overdue reminders for all unpaid students in the month', async () => {
    const res = await service.sendOverdueReminders(
      { yearMonth: '2026-12' },
      { id: 'u1', fullName: 'المدير', email: 'a@b.c', roleCode: 'OWNER', permissions: [] },
    );

    expect(res.sentCount).toBe(1);
    expect(gatewayClient.sendMessages).toHaveBeenCalledWith(
      activeConfig,
      [
        expect.objectContaining({
          channel: 'FINANCE',
          category: 'PAYMENT_OVERDUE',
          guardianPhone: '01012345678',
        }),
      ],
    );
  });
});
