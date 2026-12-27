import { Body, Controller, Get, Put } from '@nestjs/common';
import { PERMISSIONS } from '@edu-center/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermissions } from '../../common/decorators/permissions.decorator';
import { UpdateWhatsappSettingsDto } from './dto/whatsapp-automation.dto';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';
import { WhatsappSettingsService } from './whatsapp-settings.service';

@Controller('whatsapp/settings')
export class WhatsappSettingsController {
  constructor(
    private readonly settingsService: WhatsappSettingsService,
    private readonly queueWorker: WhatsappQueueWorker,
  ) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.WHATSAPP_VIEW,
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.WHATSAPP_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.ATTENDANCE_RECORD,
    PERMISSIONS.SETTINGS_MANAGE,
  )
  async getSettings() {
    return this.settingsService.getSettings();
  }

  @Put()
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async updateSettings(
    @Body() dto: UpdateWhatsappSettingsDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    const updated = await this.settingsService.updateSettings(dto, actor);
    if (updated.enabled && !updated.isPaused && updated.provider === 'BAILEYS') {
      this.queueWorker.triggerImmediateCycle();
    }
    return updated;
  }
}
