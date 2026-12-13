import { Body, Controller, Get, Patch, Post, Query } from '@nestjs/common';
import { PERMISSIONS } from '@edu-center/shared';
import {
  AuthenticatedUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import {
  DeliveryReportQueryDto,
  SendOverdueRemindersDto,
  SendParentAppMessageDto,
  UpdateParentNotificationsConfigDto,
} from './dto/parent-notifications.dto';
import { ParentNotificationsService } from './parent-notifications.service';

@Controller('parent-notifications')
export class ParentNotificationsController {
  constructor(private readonly service: ParentNotificationsService) {}

  @Get('config')
  @RequireAnyPermissions(
    PERMISSIONS.SETTINGS_MANAGE,
    PERMISSIONS.STUDENTS_VIEW,
    PERMISSIONS.FINANCE_VIEW,
  )
  getConfig() {
    return this.service.getPublicConfig();
  }

  @Patch('config')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  updateConfig(
    @Body() dto: UpdateParentNotificationsConfigDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.updateConfig(dto, actor);
  }

  @Post('test-connection')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  testConnection() {
    return this.service.testConnection();
  }

  @Post('sync-students')
  @RequireAnyPermissions(
    PERMISSIONS.SETTINGS_MANAGE,
    PERMISSIONS.STUDENTS_UPDATE,
  )
  syncStudents(@Body() body?: { yearMonth?: string }) {
    return this.service.syncAllActiveStudents(body?.yearMonth);
  }

  @Post('send')
  @RequireAnyPermissions(
    PERMISSIONS.STUDENTS_UPDATE,
    PERMISSIONS.GROUPS_MANAGE,
    PERMISSIONS.ATTENDANCE_RECORD,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.SETTINGS_MANAGE,
  )
  sendManualBroadcast(
    @Body() dto: SendParentAppMessageDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.sendManualBroadcast(dto, actor);
  }

  @Post('send-overdue-reminders')
  @RequireAnyPermissions(
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.SETTINGS_MANAGE,
  )
  sendOverdueReminders(
    @Body() dto: SendOverdueRemindersDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.sendOverdueReminders(dto, actor);
  }

  @Get('messages')
  @RequireAnyPermissions(
    PERMISSIONS.STUDENTS_VIEW,
    PERMISSIONS.FINANCE_VIEW,
    PERMISSIONS.SETTINGS_MANAGE,
  )
  getDeliveryReport(@Query() query: DeliveryReportQueryDto) {
    return this.service.getDeliveryReport(query);
  }

  @Post('purge-expired')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  purgeExpired() {
    return this.service.purgeExpired();
  }
}
