import { Injectable, Logger } from '@nestjs/common';
import { AttendanceStatus } from '@edu-center/shared';
import { renderWhatsAppTemplate } from '@edu-center/shared';
import { WhatsappQueueService } from './whatsapp-queue.service';
import {
  pickRecipientPhone,
  WhatsappRecipientsRepository,
} from './whatsapp-recipients.repository';
import { WhatsappSettingsService } from './whatsapp-settings.service';
import { WhatsappTemplatesService } from './whatsapp-templates.service';

@Injectable()
export class WhatsappAutoHooksService {
  private readonly logger = new Logger(WhatsappAutoHooksService.name);

  constructor(
    private readonly settingsService: WhatsappSettingsService,
    private readonly recipientsRepo: WhatsappRecipientsRepository,
    private readonly templatesService: WhatsappTemplatesService,
    private readonly queueService: WhatsappQueueService,
  ) {}

  private async resolveTemplateContent(
    preferredId: string,
    fallbackContent: string,
  ): Promise<string> {
    try {
      const list = await this.templatesService.listTemplates();
      const found = list.find((t) => t.id === preferredId);
      if (found?.content?.trim()) return found.content;
    } catch {
      // Fall back to safe built-in template
    }
    return fallbackContent;
  }

  /**
   * Non-blocking payment receipt notification. Respects global settings AND per-action operator choice.
   */
  async onPaymentReceipt(params: {
    paymentId: string;
    receiptNumber: string;
    studentId: string;
    studentName: string;
    yearMonth: string;
    amount: number;
    actorUserId?: string;
    operatorChoice?: boolean;
  }): Promise<void> {
    try {
      const settings = await this.settingsService.getSettings();
      if (!settings.enabled || settings.provider !== 'BAILEYS') return;

      const shouldSend =
        settings.allowOperatorOverride && params.operatorChoice !== undefined
          ? params.operatorChoice
          : settings.autoNotifyPayment;
      if (!shouldSend) return;

      const [centerName, [student], remainingBalance] = await Promise.all([
        this.recipientsRepo.getCenterName(),
        this.recipientsRepo.findStudentsByIds([params.studentId]),
        this.recipientsRepo.findStudentMonthRemaining(params.studentId, params.yearMonth),
      ]);

      if (!student) return;
      const targetPhone = pickRecipientPhone(student, settings.recipientPhonePreference);
      if (!targetPhone) return;

      const tpl = await this.resolveTemplateContent(
        'tpl-payment-receipt',
        '{السلام عليكم|أهلاً بحضرتك} ولي أمر الطالب {اسم_الطالب}،\nتم تأكيد سداد مبلغ {المبلغ} ج.م عن شهر {الشهر} — رقم الإيصال: {رقم_الإيصال}.\nالمتبقي حالياً: {المتبقي} ج.م.\nشكراً لتعاونكم مع {اسم_السنتر}.',
      );
      const body = renderWhatsAppTemplate(
        tpl,
        {
          studentName: student.studentName,
          studentCode: student.studentCode,
          gradeLevel: student.gradeLevel,
          centerName,
          amount: params.amount,
          receiptNumber: params.receiptNumber,
          remainingBalance,
          yearMonth: params.yearMonth,
        },
        { expandSpintax: true },
      );

      await this.queueService.enqueueMessage({
        externalEventKey: `wa:pay:${params.paymentId}`,
        studentId: student.studentId,
        recipientPhone: targetPhone,
        recipientName: student.studentName,
        category: 'PAYMENT',
        body,
        bypassCooldown: true,
        createdByUserId: params.actorUserId ?? null,
      });
    } catch (err: any) {
      this.logger.warn(`Auto WhatsApp payment receipt skipped: ${err?.message ?? err}`);
    }
  }

  /**
   * Non-blocking attendance/absence notification triggered by session sheet save or QR check-in.
   */
  async onAttendanceRecorded(params: {
    sessionId: string;
    groupId?: string;
    groupName: string;
    sessionDate: string;
    entries: Array<{ studentId: string; status: AttendanceStatus | string }>;
    actorUserId?: string;
    sendAbsenceOverride?: boolean;
    sendAttendanceOverride?: boolean;
  }): Promise<void> {
    try {
      const settings = await this.settingsService.getSettings();
      if (!settings.enabled || settings.provider !== 'BAILEYS') return;

      const sendAbsence =
        settings.allowOperatorOverride && params.sendAbsenceOverride !== undefined
          ? params.sendAbsenceOverride
          : settings.autoNotifyAbsence;
      const sendAttendance =
        settings.allowOperatorOverride && params.sendAttendanceOverride !== undefined
          ? params.sendAttendanceOverride
          : settings.autoNotifyAttendance;

      if (!sendAbsence && !sendAttendance) return;

      const relevant = params.entries.filter(
        (e) =>
          (e.status === AttendanceStatus.ABSENT && sendAbsence) ||
          (e.status === AttendanceStatus.PRESENT && sendAttendance),
      );
      if (relevant.length === 0) return;

      const studentIds = Array.from(new Set(relevant.map((e) => e.studentId)));
      const [centerName, studentsList, absenceTpl, attendanceTpl] = await Promise.all([
        this.recipientsRepo.getCenterName(),
        this.recipientsRepo.findStudentsByIds(studentIds),
        sendAbsence
          ? this.resolveTemplateContent(
              'tpl-absence-notice',
              '{السلام عليكم|أهلاً بحضرتك} ولي أمر الطالب {اسم_الطالب}،\nنحيطكم علماً بتغيّب الطالب عن حصة اليوم ({التاريخ}) في مجموعة ({المجموعة}).\nيرجى المتابعة مع {اسم_السنتر}.',
            )
          : Promise.resolve(''),
        sendAttendance
          ? this.resolveTemplateContent(
              'tpl-attendance-confirm',
              '{السلام عليكم|أهلاً بحضرتك} ولي أمر الطالب {اسم_الطالب}،\nتم تسجيل حضور الطالب بنجاح في مجموعة ({المجموعة}) بتاريخ {التاريخ}.\nمع تحيات {اسم_السنتر}.',
            )
          : Promise.resolve(''),
      ]);

      const studentMap = new Map(studentsList.map((s) => [s.studentId, s]));
      for (const entry of relevant) {
        const student = studentMap.get(entry.studentId);
        if (!student) continue;
        const targetPhone = pickRecipientPhone(student, settings.recipientPhonePreference);
        if (!targetPhone) continue;

        const isAbsent = entry.status === AttendanceStatus.ABSENT;
        const body = renderWhatsAppTemplate(
          isAbsent ? absenceTpl : attendanceTpl,
          {
            studentName: student.studentName,
            studentCode: student.studentCode,
            gradeLevel: student.gradeLevel,
            groupName: params.groupName,
            centerName,
            date: params.sessionDate,
          },
          { expandSpintax: true },
        );

        await this.queueService.enqueueMessage({
          externalEventKey: `wa:att:${params.sessionId}:${entry.studentId}:${entry.status}`,
          studentId: student.studentId,
          groupId: params.groupId ?? null,
          recipientPhone: targetPhone,
          recipientName: student.studentName,
          category: isAbsent ? 'ABSENCE' : 'ATTENDANCE',
          body,
          createdByUserId: params.actorUserId ?? null,
        });
      }
    } catch (err: any) {
      this.logger.warn(`Auto WhatsApp attendance hook skipped: ${err?.message ?? err}`);
    }
  }
}
