import { Body, Controller, Get, Post } from '@nestjs/common';
import { PERMISSIONS } from '@edu-center/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { PauseWhatsappDto, TestSendWhatsappDto } from './dto/whatsapp-automation.dto';
import { BaileysWorkerHostService } from './providers/baileys-worker-host.service';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';
import { WhatsappSettingsService } from './whatsapp-settings.service';
import { WhatsappConnectionStatusSnapshot } from './whatsapp.types';

@Controller('whatsapp/connection')
export class WhatsappConnectionController {
  constructor(
    private readonly settingsService: WhatsappSettingsService,
    private readonly baileysHost: BaileysWorkerHostService,
    private readonly messagesRepo: WhatsappMessagesRepository,
    private readonly antiBanService: WhatsappAntiBanService,
    private readonly queueService: WhatsappQueueService,
    private readonly queueWorker: WhatsappQueueWorker,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  @Get('status')
  @RequireAnyPermissions(
    PERMISSIONS.WHATSAPP_VIEW,
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.WHATSAPP_MANAGE,
    PERMISSIONS.SETTINGS_MANAGE,
  )
  async getStatus(): Promise<WhatsappConnectionStatusSnapshot> {
    const now = new Date();
    const settings = await this.settingsService.getSettings();
    const runtime = this.baileysHost.getRuntimeSnapshot();
    const limits = this.antiBanService.computeEffectiveLimits(settings, now);
    const windowCheck = this.antiBanService.isWithinAllowedWindow(settings, now);
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);

    const [sentToday, sentThisHour, queuedCount] = await Promise.all([
      this.messagesRepo.countSentSince(dayStart),
      this.messagesRepo.countSentSince(hourAgo),
      this.messagesRepo.countQueued(),
    ]);

    return {
      provider: settings.provider,
      state: settings.isPaused ? 'PAUSED_RISK' : runtime.state,
      qr: runtime.qr,
      connectedPhone: runtime.connectedPhone || settings.connectedPhone,
      lastError: runtime.lastError,
      isPaused: settings.isPaused,
      pauseReason: settings.pauseReason,
      enabled: settings.enabled,
      effectiveDailyLimit: limits.effectiveDailyLimit,
      effectiveHourlyLimit: limits.effectiveHourlyLimit,
      warmupStageDays: limits.warmupStageDays,
      sentToday,
      sentThisHour,
      queuedCount,
      withinAllowedWindow: windowCheck.allowed,
      nextWindowStart: windowCheck.allowed ? null : windowCheck.nextWindowStart.toISOString(),
    };
  }

  @Post('connect')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async connect(@CurrentUser() actor: AuthenticatedUser) {
    await this.settingsService.activateBaileysProvider(actor);
    await this.baileysHost.connect();
    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'WHATSAPP_CONNECT_REQUEST',
      entityType: 'WHATSAPP_CONNECTION',
      entityId: 'default',
    });
    return { ok: true };
  }

  @Post('disconnect')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async disconnect(@CurrentUser() actor: AuthenticatedUser) {
    await this.baileysHost.disconnect();
    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'WHATSAPP_DISCONNECT',
      entityType: 'WHATSAPP_CONNECTION',
      entityId: 'default',
    });
    return { ok: true };
  }

  @Post('logout')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async logout(@CurrentUser() actor: AuthenticatedUser) {
    await this.baileysHost.logout();
    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'WHATSAPP_LOGOUT',
      entityType: 'WHATSAPP_CONNECTION',
      entityId: 'default',
    });
    return { ok: true };
  }

  @Post('pause')
  @RequirePermissions(PERMISSIONS.WHATSAPP_MANAGE)
  async pause(@Body() dto: PauseWhatsappDto, @CurrentUser() actor: AuthenticatedUser) {
    const reason = dto?.reason?.trim() || 'إيقاف يدوي مؤقت من الإدارة';
    await this.settingsService.setPaused(true, reason, actor);
    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'WHATSAPP_QUEUE_PAUSE',
      entityType: 'WHATSAPP_CONNECTION',
      entityId: 'default',
      afterData: { reason },
    });
    return { ok: true, isPaused: true, pauseReason: reason };
  }

  @Post('resume')
  @RequirePermissions(PERMISSIONS.WHATSAPP_MANAGE)
  async resume(@CurrentUser() actor: AuthenticatedUser) {
    await this.settingsService.setPaused(false, null, actor);
    this.queueWorker.triggerImmediateCycle();
    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'WHATSAPP_QUEUE_RESUME',
      entityType: 'WHATSAPP_CONNECTION',
      entityId: 'default',
    });
    return { ok: true, isPaused: false };
  }

  @Post('test-send')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async testSend(@Body() dto: TestSendWhatsappDto, @CurrentUser() actor: AuthenticatedUser) {
    const body =
      dto.message?.trim() ||
      'رسالة اختبار من نظام إدارة السنتر — تم ربط الإرسال التلقائي لواتساب بنجاح ✅';
    const settings = await this.settingsService.getSettings();
    if (
      this.baileysHost.getRuntimeSnapshot().state === 'CONNECTED' &&
      (settings.provider !== 'BAILEYS' || !settings.enabled)
    ) {
      await this.settingsService.activateBaileysProvider(actor);
    }
    const result = await this.queueService.enqueueSingle(
      {
        phone: dto.phone,
        recipientName: 'اختبار الإدارة',
        category: 'TEST',
        message: body,
        bypassCooldown: true,
      },
      actor,
    );
    this.queueWorker.triggerImmediateCycle();
    return result;
  }
}
