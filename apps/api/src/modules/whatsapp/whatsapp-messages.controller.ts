import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { normalizeWhatsAppPhone, PERMISSIONS } from '@edu-center/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermissions } from '../../common/decorators/permissions.decorator';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import {
  AddWhatsappOptOutDto,
  EnqueueBatchWhatsappDto,
  EnqueueOverdueWhatsappDto,
  EnqueueSingleWhatsappDto,
  WhatsappMessagesQueryDto,
} from './dto/whatsapp-automation.dto';
import { WhatsappMessagesRepository } from './whatsapp-messages.repository';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappQueueWorker } from './whatsapp-queue.worker';

@Controller('whatsapp/messages')
export class WhatsappMessagesController {
  constructor(
    private readonly messagesRepo: WhatsappMessagesRepository,
    private readonly queueService: WhatsappQueueService,
    private readonly queueWorker: WhatsappQueueWorker,
  ) {}

  @Get()
  @RequireAnyPermissions(
    PERMISSIONS.WHATSAPP_VIEW,
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.WHATSAPP_MANAGE,
  )
  async listMessages(@Query() query: WhatsappMessagesQueryDto) {
    const { rows, total, page, limit } = await this.messagesRepo.findPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  @Get('stats')
  @RequireAnyPermissions(
    PERMISSIONS.WHATSAPP_VIEW,
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.WHATSAPP_MANAGE,
  )
  async getStats() {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const [counts, queuedCount] = await Promise.all([
      this.messagesRepo.getStatusCountsToday(dayStart),
      this.messagesRepo.countQueued(),
    ]);
    return {
      queuedCount,
      today: counts,
    };
  }

  @Post('enqueue-single')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_SEND, PERMISSIONS.WHATSAPP_MANAGE)
  async enqueueSingle(
    @Body() dto: EnqueueSingleWhatsappDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    const res = await this.queueService.enqueueSingle(dto, actor);
    this.queueWorker.triggerImmediateCycle();
    return res;
  }

  @Post('enqueue-batch')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_SEND, PERMISSIONS.WHATSAPP_MANAGE)
  async enqueueBatch(
    @Body() dto: EnqueueBatchWhatsappDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    const res = await this.queueService.enqueueBatch(dto, actor);
    if (res.queuedCount > 0) {
      this.queueWorker.triggerImmediateCycle();
    }
    return res;
  }

  @Post('enqueue-overdue')
  @RequireAnyPermissions(
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.WHATSAPP_MANAGE,
    PERMISSIONS.FINANCE_COLLECT_PAYMENT,
    PERMISSIONS.FINANCE_VIEW,
  )
  async enqueueOverdue(
    @Body() dto: EnqueueOverdueWhatsappDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.queueService.enqueueOverdueReminders(dto, actor);
  }

  @Get('opt-outs')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_VIEW, PERMISSIONS.WHATSAPP_MANAGE)
  async listOptOuts() {
    return this.messagesRepo.listOptOuts();
  }

  @Post('opt-outs')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async addOptOut(@Body() dto: AddWhatsappOptOutDto) {
    const norm = normalizeWhatsAppPhone(dto.phone);
    if (!norm.valid) {
      throw new BadRequestException('رقم الهاتف غير صالح');
    }
    return this.messagesRepo.upsertOptOut({
      phone: norm.normalized,
      studentId: dto.studentId ?? null,
      reason: dto.reason?.trim() || 'MANUAL_ADMIN',
    });
  }

  @Delete('opt-outs/:phone')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async removeOptOut(@Param('phone') rawPhone: string) {
    const norm = normalizeWhatsAppPhone(rawPhone);
    const key = norm.valid ? norm.normalized : rawPhone.replace(/\D/g, '');
    const removed = await this.messagesRepo.removeOptOut(key);
    if (!removed) {
      throw new NotFoundException('الرقم غير موجود في قائمة إيقاف الاستلام');
    }
    return { success: true, phone: key };
  }

  @Post(':id/retry')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.SETTINGS_MANAGE)
  async retryMessage(@Param('id', ParseUUIDPipe) id: string) {
    const updated = await this.messagesRepo.retryMessage(id);
    if (!updated) {
      throw new NotFoundException('لا يمكن إعادة محاولة هذه الرسالة (قد تكون مُرسلة أو قيد الانتظار)');
    }
    this.queueWorker.triggerImmediateCycle();
    return updated;
  }

  @Post(':id/cancel')
  @RequireAnyPermissions(PERMISSIONS.WHATSAPP_MANAGE, PERMISSIONS.WHATSAPP_SEND)
  async cancelMessage(@Param('id', ParseUUIDPipe) id: string) {
    const updated = await this.messagesRepo.cancelMessage(id);
    if (!updated) {
      throw new NotFoundException('لا يمكن إلغاء هذه الرسالة (ليست في قائمة الانتظار)');
    }
    return updated;
  }
}
