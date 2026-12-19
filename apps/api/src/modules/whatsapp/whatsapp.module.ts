import { Global, Module } from '@nestjs/common';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { BaileysWorkerHostService } from './providers/baileys-worker-host.service';
import { WhatsappAntiBanService } from './whatsapp-antiban.service';
import { WhatsappAutoHooksService } from './whatsapp-auto-hooks.service';
import { WhatsappConnectionController } from './whatsapp-connection.controller';
import { WhatsappMessagesController } from './whatsapp-messages.controller';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';
import { WhatsappRecipientsRepository } from './whatsapp-recipients.repository';
import { WhatsappSettingsController } from './whatsapp-settings.controller';
import { WhatsappSettingsService } from './whatsapp-settings.service';
import { WhatsappTemplatesService } from './whatsapp-templates.service';
import { WhatsappController } from './whatsapp.controller';

@Global()
@Module({
  imports: [AuditLogsModule],
  controllers: [
    WhatsappController,
    WhatsappSettingsController,
    WhatsappConnectionController,
    WhatsappMessagesController,
  ],
  providers: [
    WhatsappTemplatesService,
    WhatsappSettingsService,
    WhatsappMessagesRepository,
    WhatsappRecipientsRepository,
    WhatsappAntiBanService,
    BaileysWorkerHostService,
    WhatsappQueueService,
    WhatsappQueueWorker,
    WhatsappAutoHooksService,
  ],
  exports: [
    WhatsappTemplatesService,
    WhatsappSettingsService,
    WhatsappQueueService,
    WhatsappAutoHooksService,
  ],
})
export class WhatsappModule {}
