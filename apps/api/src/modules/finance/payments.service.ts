import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { PaymentMethod, PERMISSIONS, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ParentNotificationsService } from '../parent-notifications/parent-notifications.service';
import { WhatsappAutoHooksService } from '../whatsapp/whatsapp-auto-hooks.service';
import {
  BatchGroupPaymentDto,
  CreatePaymentDto,
  GroupCollectionQueryDto,
  PaymentsQueryDto,
} from './dto/payments-payouts.dto';
import { MonthlySettlementService } from './monthly-settlement.service';
import { GroupCollectionRepository } from './repositories/group-collection.repository';
import { PaymentsQueryRepository } from './repositories/payments-query.repository';
import { PaymentsRepository } from './repositories/payments.repository';
import { generateReferenceCode, getAccountingDate, roundMoney } from './utils/money.util';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly queryRepo: PaymentsQueryRepository,
    private readonly writeRepo: PaymentsRepository,
    private readonly monthlySettlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
    @Optional() private readonly groupCollectionRepo?: GroupCollectionRepository,
    @Optional() private readonly parentNotifications?: ParentNotificationsService,
    @Optional() private readonly whatsappAutoHooks?: WhatsappAutoHooksService,
  ) {}

  async list(query: PaymentsQueryDto, actor?: AuthenticatedUser) {
    const { rows, total, page, limit } = await this.queryRepo.findPaginated(query);
    const canViewFullFinance =
      !actor ||
      actor.roleCode === SystemRole.OWNER ||
      (actor.permissions ?? []).includes(PERMISSIONS.FINANCE_VIEW);

    const sanitizedRows = canViewFullFinance
      ? rows
      : rows.map((row) => ({
          ...row,
          teacherAmount: null,
          centerAmount: null,
          isPerSessionSplit: false,
        }));

    return createPaginatedResult(sanitizedRows, total, page, limit);
  }

  async getGroupCollection(query: GroupCollectionQueryDto) {
    await this.monthlySettlementService.ensureOpenMonthSynced(query.yearMonth);
    if (!this.groupCollectionRepo) {
      throw new BadRequestException('خدمة تحصيل المجموعة غير متاحة حالياً');
    }
    return this.groupCollectionRepo.getGroupCollectionSheet(query.groupId, query.yearMonth);
  }

  async collectPayment(dto: CreatePaymentDto, actor: AuthenticatedUser) {
    const cleanAmount = roundMoney(dto.amount);
    if (cleanAmount <= 0) {
      throw new BadRequestException('المبلغ المحصل يجب أن يكون أكبر من صفر');
    }

    if (dto.allocations && dto.allocations.length > 0) {
      const sumAllocations = roundMoney(
        dto.allocations.reduce((sum, item) => sum + roundMoney(item.amount), 0),
      );
      if (sumAllocations !== cleanAmount) {
        throw new BadRequestException(
          `مجموع توزيع المجموعات (${sumAllocations} ج.م) يجب أن يساوي إجمالي المبلغ المدفوع (${cleanAmount} ج.م)`,
        );
      }
    }

    const receiptNumber =
      dto.receiptNumber?.trim() || generateReferenceCode('RCP', dto.yearMonth, 6);
    const paymentDate = dto.paymentDate || getAccountingDate();

    const created = await this.monthlySettlementService.withPaymentSettlement(dto.yearMonth, (tx) =>
      this.writeRepo.createPaymentWithAllocations({
        receiptNumber,
        studentId: dto.studentId,
        yearMonth: dto.yearMonth,
        amount: cleanAmount,
        paymentDate,
        paymentMethod: dto.paymentMethod ?? PaymentMethod.CASH,
        receivedByUserId: actor.id,
        notes: dto.notes?.trim() || undefined,
        explicitAllocations: dto.allocations?.map((a) => ({
          groupId: a.groupId,
          amount: roundMoney(a.amount),
        })),
      }, tx),
    );

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_COLLECT_PAYMENT',
      entityType: 'payment',
      entityId: created.id,
      afterData: {
        receiptNumber: created.receiptNumber,
        studentId: created.studentId,
        studentName: created.studentName,
        studentCode: created.studentCode,
        yearMonth: created.yearMonth,
        amount: created.amount,
        paymentMethod: created.paymentMethod,
        allocations: created.allocations,
      },
    });

    await this.invalidateFinanceReadCaches();

    void this.parentNotifications?.notifyPaymentReceipt({
      paymentId: created.id,
      receiptNumber: created.receiptNumber,
      studentId: created.studentId,
      studentName: created.studentName,
      yearMonth: created.yearMonth,
      amount: Number(created.amount),
    });

    void this.whatsappAutoHooks?.onPaymentReceipt({
      paymentId: created.id,
      receiptNumber: created.receiptNumber,
      studentId: created.studentId,
      studentName: created.studentName,
      yearMonth: created.yearMonth,
      amount: Number(created.amount),
      actorUserId: actor.id,
      operatorChoice: dto.sendWhatsapp,
    });

    return {
      ...created,
      receivedByName: actor.fullName,
    };
  }

  async collectGroupBatch(dto: BatchGroupPaymentDto, actor: AuthenticatedUser) {
    const normalizedItems = dto.items.map((item) => ({
      studentId: item.studentId,
      amount: roundMoney(item.amount),
      notes: item.notes?.trim() || undefined,
    }));

    if (normalizedItems.some((item) => item.amount <= 0)) {
      throw new BadRequestException('المبلغ المحصل لكل طالب يجب أن يكون أكبر من صفر');
    }

    const paymentDate = dto.paymentDate || getAccountingDate();
    const batchResult = await this.monthlySettlementService.withPaymentSettlement(dto.yearMonth, (tx) =>
      this.writeRepo.createBatchGroupPayments({
        groupId: dto.groupId,
        yearMonth: dto.yearMonth,
        paymentDate,
        paymentMethod: dto.paymentMethod ?? PaymentMethod.CASH,
        receivedByUserId: actor.id,
        notes: dto.notes?.trim() || undefined,
        items: normalizedItems,
      }, tx),
    );

    for (const receipt of batchResult.receipts) {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'FINANCE_COLLECT_PAYMENT',
        entityType: 'payment',
        entityId: receipt.id,
        afterData: {
          receiptNumber: receipt.receiptNumber,
          studentId: receipt.studentId,
          studentName: receipt.studentName,
          studentCode: receipt.studentCode,
          yearMonth: receipt.yearMonth,
          amount: receipt.amount,
          paymentMethod: receipt.paymentMethod,
          allocations: receipt.allocations,
        },
        metadata: {
          source: 'GROUP_BATCH_COLLECTION',
          groupId: batchResult.groupId,
          groupName: batchResult.groupName,
        },
      });
    }

    await this.invalidateFinanceReadCaches();

    for (const receipt of batchResult.receipts) {
      void this.parentNotifications?.notifyPaymentReceipt({
        paymentId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        studentId: receipt.studentId,
        studentName: receipt.studentName,
        yearMonth: receipt.yearMonth,
        amount: Number(receipt.amount),
      });

      void this.whatsappAutoHooks?.onPaymentReceipt({
        paymentId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        studentId: receipt.studentId,
        studentName: receipt.studentName,
        yearMonth: receipt.yearMonth,
        amount: Number(receipt.amount),
        actorUserId: actor.id,
        operatorChoice: dto.sendWhatsapp,
      });
    }

    const totalCollected = roundMoney(
      batchResult.receipts.reduce((sum, r) => sum + r.amount, 0),
    );

    return {
      groupId: batchResult.groupId,
      groupName: batchResult.groupName,
      groupCode: batchResult.groupCode,
      yearMonth: batchResult.yearMonth,
      count: batchResult.receipts.length,
      totalCollected,
      receipts: batchResult.receipts.map((r) => ({
        ...r,
        receivedByName: actor.fullName,
      })),
    };
  }

  async reversePayment(
    paymentId: string,
    reason: string | undefined,
    actor: AuthenticatedUser,
  ) {
    const reversed = await this.writeRepo.reversePaymentTx(
      paymentId, { actorId: actor.id, reason }, undefined,
      (tx, yearMonth) => this.monthlySettlementService.recalculateMonthInTransaction(yearMonth, tx),
    );
    await this.invalidateFinanceReadCaches();

    const cleanReason = reason?.trim() || null;

    if (reversed.originalAuditLogId) {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'AUDIT_ROLLBACK',
        entityType: 'payment',
        entityId: paymentId,
        beforeData: {
          ...reversed.payment,
          allocations: reversed.allocations,
        },
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          receiptNumber: reversed.payment.receiptNumber,
          studentId: reversed.payment.studentId,
          studentName: reversed.payment.studentName,
          studentCode: reversed.payment.studentCode,
        },
        metadata: {
          revertedAuditLogId: reversed.originalAuditLogId,
          revertedAction: 'FINANCE_COLLECT_PAYMENT',
          revertedActionAr: 'تحصيل مدفوعات طالب',
          source: 'DIRECT_PAYMENT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payment.yearMonth],
        },
      });
    } else {
      await this.auditLogsService.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'FINANCE_REVERSE_PAYMENT',
        entityType: 'payment',
        entityId: paymentId,
        beforeData: {
          ...reversed.payment,
          allocations: reversed.allocations,
        },
        afterData: {
          reversalId: reversed.reversalId,
          reversalDate: reversed.reversalDate,
          receiptNumber: reversed.payment.receiptNumber,
          studentId: reversed.payment.studentId,
          studentName: reversed.payment.studentName,
          studentCode: reversed.payment.studentCode,
        },
        metadata: {
          source: 'DIRECT_PAYMENT_REVERSE',
          reason: cleanReason,
          affectedMonths: [reversed.payment.yearMonth],
        },
      });
    }

    return {
      reversed: true,
      paymentId: reversed.payment.id,
      receiptNumber: reversed.payment.receiptNumber,
      studentId: reversed.payment.studentId,
      studentName: reversed.payment.studentName,
      studentCode: reversed.payment.studentCode,
      yearMonth: reversed.payment.yearMonth,
      amount: reversed.payment.amount,
      allocations: reversed.allocations,
      message: `تم التراجع عن إيصال التحصيل (${reversed.payment.receiptNumber}) بقيمة ${reversed.payment.amount} ج.م بنجاح`,
    };
  }

  private async invalidateFinanceReadCaches(): Promise<void> {
    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}
  }
}
