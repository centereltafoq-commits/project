import { Global, Module } from '@nestjs/common';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { ParentGatewayClient } from './parent-gateway.client';
import { ParentNotificationsConfigService } from './parent-notifications-config.service';
import { ParentNotificationsController } from './parent-notifications.controller';
import { ParentNotificationsRepository } from './parent-notifications.repository';
import { ParentNotificationsService } from './parent-notifications.service';

@Global()
@Module({
  imports: [AuditLogsModule],
  controllers: [ParentNotificationsController],
  providers: [
    ParentNotificationsConfigService,
    ParentGatewayClient,
    ParentNotificationsRepository,
    ParentNotificationsService,
  ],
  exports: [ParentNotificationsService],
})
export class ParentNotificationsModule {}
