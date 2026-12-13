import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AttendanceStatus } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  DeliveryReportQueryDto,
  SendOverdueRemindersDto,
  SendParentAppMessageDto,
  UpdateParentNotificationsConfigDto,
} from './dto/parent-notifications.dto';
import {
  GatewaySendMessagePayload,
  ParentGatewayClient,
} from './parent-gateway.client';
import { ParentNotificationsConfigService } from './parent-notifications-config.service';
import { ParentNotificationsRepository } from './parent-notifications.repository';

@Injectable()
export class ParentNotificationsService {
  private readonly logger = new Logger(ParentNotificationsService.name);

  constructor(
    private readonly configService: ParentNotificationsConfigService,
    private readonly gatewayClient: ParentGatewayClient,
    private readonly repo: ParentNotificationsRepository,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  private getCurrentYearMonth(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  getPublicConfig() {
    return this.configService.toPublicConfig(this.configService.loadConfig());
  }

  async updateConfig(dto: UpdateParentNotificationsConfigDto, actor?: AuthenticatedUser) {
    const saved = this.configService.saveConfig(dto);

    // Sync centerName & retentionDays to Turso gateway when configured
    let gatewaySynced = false;
    if (saved.gatewayUrl && saved.gatewayApiKey) {
      try {
        const centerName = await this.repo.getCenterName();
        await this.gatewayClient.pushConfig(saved, {
          centerName,
          retentionDays: saved.retentionDays,
        });
        gatewaySynced = true;
      } catch (err: any) {
        this.logger.warn(`Could not push parent-app config to gateway: ${err?.message}`);
      }
    }

    await this.auditLogsService.record({
      actorUserId: actor?.id,
      actorName: actor?.fullName,
      action: 'PARENT_APP_CONFIG_UPDATE',
      entityType: 'SETTINGS',
      entityId: 'parent-notifications',
      afterData: {
        enabled: saved.enabled,
        gatewayUrl: saved.gatewayUrl,
        tursoDatabaseUrl: saved.tursoDatabaseUrl,
        retentionDays: saved.retentionDays,
        autoNotifyAbsence: saved.autoNotifyAbsence,
        autoNotifyAttendance: saved.autoNotifyAttendance,
        autoNotifyPayment: saved.autoNotifyPayment,
        gatewaySynced,
      },
    });

    return {
      ...this.configService.toPublicConfig(saved),
      gatewaySynced,
    };
  }

  async testConnection() {
    const config = this.configService.loadConfig();
    return this.gatewayClient.checkHealth(config);
  }

  async syncAllActiveStudents(yearMonth?: string) {
    const config = this.configService.loadConfig();
    const targetMonth = yearMonth || this.getCurrentYearMonth();
    const [centerName, snapshots] = await Promise.all([
      this.repo.getCenterName(),
      this.repo.fetchStudentSnapshots(targetMonth),
    ]);

    await this.gatewayClient.pushConfig(config, {
      centerName,
      retentionDays: config.retentionDays,
    });

    const CHUNK = 400;
    let totalSynced = 0;
    let totalSkipped = 0;
    for (let i = 0; i < snapshots.length; i += CHUNK) {
      const res = await this.gatewayClient.syncStudents(config, snapshots.slice(i, i + CHUNK));
      totalSynced += res.syncedCount;
      totalSkipped += res.skippedInvalidPhoneCount;
    }

    return {
      ok: true,
      yearMonth: targetMonth,
      totalStudentsEvaluated: snapshots.length,
      syncedCount: totalSynced,
      skippedInvalidPhoneCount: totalSkipped,
    };
  }

  async sendManualBroadcast(dto: SendParentAppMessageDto, actor: AuthenticatedUser) {
    const config = this.configService.loadConfig();
    const yearMonth = this.getCurrentYearMonth();
    const body = dto.body.trim();
    const messages: GatewaySendMessagePayload[] = [];

    if (dto.targetScope === 'STUDENT') {
      if (!dto.studentId) {
        throw new BadRequestException('يرجى اختيار الطالب المراد إرسال الرسالة له');
      }
      const rows = await this.repo.findStudentsByIds([dto.studentId]);
      const student = rows[0];
      if (!student) throw new BadRequestException('الطالب غير موجود');
      const phone = (student.guardianPhone || student.phone || '').trim();
      if (!phone) throw new BadRequestException('لا يوجد رقم هاتف مسجل لولي أمر هذا الطالب');
      messages.push({
        guardianPhone: phone,
        centerStudentId: student.id,
        studentName: student.fullName,
        channel: dto.channel,
        category: 'ANNOUNCEMENT',
        body,
      });
    } else if (dto.targetScope === 'GROUP') {
      if (!dto.groupId) {
        throw new BadRequestException('يرجى اختيار المجموعة المراد إرسال الرسالة لطلابها');
      }
      const rows = await this.repo.findActiveStudentsInGroup(dto.groupId);
      for (const r of rows) {
        const phone = (r.guardianPhone || r.phone || '').trim();
        if (!phone) continue;
        messages.push({
          guardianPhone: phone,
          centerStudentId: r.studentId,
          studentName: r.studentName,
          channel: dto.channel,
          channelTitle: dto.channel === 'GROUP' ? `مجموعة ${r.groupName}` : undefined,
          category: 'ANNOUNCEMENT',
          body,
        });
      }
    } else {
      const snapshots = await this.repo.fetchStudentSnapshots(yearMonth);
      for (const s of snapshots) {
        if (!s.guardianPhone) continue;
        messages.push({
          guardianPhone: s.guardianPhone,
          centerStudentId: s.centerStudentId,
          studentName: s.studentName,
          channel: dto.channel,
          category: 'ANNOUNCEMENT',
          body,
        });
      }
    }

    if (messages.length === 0) {
      throw new BadRequestException('لا يوجد أولياء أمور بأرقام صالحة ضمن النطاق المختار');
    }

    const res = await this.gatewayClient.sendMessages(config, messages);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'PARENT_APP_SEND_MESSAGE',
      entityType: 'PARENT_NOTIFICATION',
      entityId: dto.studentId || dto.groupId || 'ALL',
      afterData: {
        targetScope: dto.targetScope,
        channel: dto.channel,
        sentCount: res.sentCount,
        preview: body.slice(0, 120),
      },
    });

    return res;
  }

  async sendOverdueReminders(dto: SendOverdueRemindersDto, actor: AuthenticatedUser) {
    const config = this.configService.loadConfig();
    const overdueRows = await this.repo.findOverdueStudentsInMonth(dto.yearMonth, dto.groupId);
    if (overdueRows.length === 0) {
      throw new BadRequestException('لا يوجد طلاب عليهم متأخرات في الشهر المحدد');
    }

    const todayKey = new Date().toISOString().slice(0, 10);
    const messages: GatewaySendMessagePayload[] = [];
    for (const row of overdueRows) {
      const phone = (row.guardianPhone || row.phone || '').trim();
      if (!phone) continue;
      const remaining = Number(row.remainingBalance || 0);
      if (remaining <= 0) continue;

      messages.push({
        externalEventKey: `overdue:${row.studentId}:${row.groupId}:${dto.yearMonth}:${todayKey}`,
        guardianPhone: phone,
        centerStudentId: row.studentId,
        studentName: row.studentName,
        channel: 'FINANCE',
        category: 'PAYMENT_OVERDUE',
        body: `تذكير بسداد الاشتراك: ولي أمر الطالب (${row.studentName})، يتبقى مبلغ ${remaining} ج.م عن شهر ${dto.yearMonth} في مجموعة (${row.groupName}). يرجى السداد بإدارة السنتر.`,
      });
    }

    if (messages.length === 0) {
      throw new BadRequestException('لا توجد أرقام هواتف صالحة لأولياء الأمور المتأخرين');
    }

    // Refresh overdue student snapshots alongside sending alerts
    const uniqueIds = Array.from(new Set(overdueRows.map((r) => r.studentId)));
    const snapshots = await this.repo.fetchStudentSnapshots(dto.yearMonth, uniqueIds);
    if (snapshots.length > 0) {
      await this.gatewayClient.syncStudents(config, snapshots).catch(() => undefined);
    }

    const res = await this.gatewayClient.sendMessages(config, messages);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'PARENT_APP_SEND_OVERDUE_REMINDERS',
      entityType: 'PARENT_NOTIFICATION',
      entityId: dto.yearMonth,
      afterData: {
        yearMonth: dto.yearMonth,
        groupId: dto.groupId ?? null,
        sentCount: res.sentCount,
        duplicateSkippedCount: res.duplicateSkippedCount,
      },
    });

    return res;
  }

  async getDeliveryReport(query: DeliveryReportQueryDto) {
    const config = this.configService.loadConfig();
    return this.gatewayClient.getDeliveryReport(config, query);
  }

  async purgeExpired() {
    const config = this.configService.loadConfig();
    return this.gatewayClient.triggerPurge(config);
  }

  // ---- Non-blocking automatic hooks triggered by Payments & Attendance ----

  async notifyPaymentReceipt(params: {
    paymentId: string;
    receiptNumber: string;
    studentId: string;
    studentName: string;
    yearMonth: string;
    amount: number;
  }): Promise<void> {
    try {
      const config = this.configService.loadConfig();
      if (!config.enabled || !config.autoNotifyPayment || !config.gatewayUrl || !config.gatewayApiKey) {
        return;
      }

      const snapshots = await this.repo.fetchStudentSnapshots(params.yearMonth, [params.studentId]);
      const snap = snapshots[0];
      if (!snap || !snap.guardianPhone) return;

      await this.gatewayClient.syncStudents(config, [snap]);
      const remainingBalance = Number(snap.monthRemainingBalance ?? 0);
      const remNote =
        remainingBalance > 0
          ? `المتبقي للشهر: ${remainingBalance} ج.م.`
          : 'الشهر مسدّد بالكامل — شكراً لالتزامكم.';

      await this.gatewayClient.sendMessages(config, [
        {
          externalEventKey: `payment:${params.paymentId}`,
          guardianPhone: snap.guardianPhone,
          centerStudentId: snap.centerStudentId,
          studentName: snap.studentName,
          channel: 'FINANCE',
          category: 'PAYMENT_RECEIPT',
          body: `تم تأكيد سداد مبلغ ${params.amount} ج.م للطالب (${snap.studentName}) عن شهر ${params.yearMonth} — رقم الإيصال: ${params.receiptNumber}. ${remNote}`,
        },
      ]);
    } catch (err: any) {
      this.logger.warn(`Auto payment parent notification skipped: ${err?.message}`);
    }
  }

  async notifyAttendanceRecorded(params: {
    sessionId: string;
    groupName: string;
    sessionDate: string;
    yearMonth: string;
    entries: Array<{ studentId: string; status: AttendanceStatus | string }>;
  }): Promise<void> {
    try {
      const config = this.configService.loadConfig();
      if (
        !config.enabled ||
        (!config.autoNotifyAbsence && !config.autoNotifyAttendance) ||
        !config.gatewayUrl ||
        !config.gatewayApiKey
      ) {
        return;
      }

      const relevant = params.entries.filter(
        (e) =>
          (e.status === AttendanceStatus.ABSENT && config.autoNotifyAbsence) ||
          (e.status === AttendanceStatus.PRESENT && config.autoNotifyAttendance),
      );
      if (relevant.length === 0) return;

      const studentIds = Array.from(new Set(relevant.map((e) => e.studentId)));
      const snapshots = await this.repo.fetchStudentSnapshots(params.yearMonth, studentIds);
      if (snapshots.length === 0) return;

      await this.gatewayClient.syncStudents(config, snapshots);
      const snapMap = new Map(snapshots.map((s) => [s.centerStudentId, s]));

      const messages: GatewaySendMessagePayload[] = [];
      for (const entry of relevant) {
        const snap = snapMap.get(entry.studentId);
        if (!snap || !snap.guardianPhone) continue;

        const isAbsent = entry.status === AttendanceStatus.ABSENT;
        messages.push({
          externalEventKey: `att:${params.sessionId}:${entry.studentId}:${entry.status}`,
          guardianPhone: snap.guardianPhone,
          centerStudentId: snap.centerStudentId,
          studentName: snap.studentName,
          channel: 'ATTENDANCE',
          category: isAbsent ? 'ABSENCE_ALERT' : 'ATTENDANCE_OK',
          body: isAbsent
            ? `تنبيه غياب: ولي أمر الطالب (${snap.studentName})، نحيطكم علماً بتغيّب الطالب عن حصة (${params.groupName}) بتاريخ ${params.sessionDate}.`
            : `تأكيد حضور: تم تسجيل حضور الطالب (${snap.studentName}) في حصة (${params.groupName}) بتاريخ ${params.sessionDate} بنجاح.`,
        });
      }

      if (messages.length > 0) {
        await this.gatewayClient.sendMessages(config, messages);
      }
    } catch (err: any) {
      this.logger.warn(`Auto attendance parent notification skipped: ${err?.message}`);
    }
  }
}
