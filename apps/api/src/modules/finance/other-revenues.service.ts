import { Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethod } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  CreateOtherRevenueDto,
  OtherRevenuesQueryDto,
  UpdateOtherRevenueDto,
} from './dto/other-revenues.dto';
import { MonthlySettlementService } from './monthly-settlement.service';
import {
  NewCenterRevenueRow,
  OtherRevenuesRepository,
} from './repositories/other-revenues.repository';
import { parseMoney, roundMoney, toMoneyString } from './utils/money.util';

@Injectable()
export class OtherRevenuesService {
  constructor(
    private readonly repository: OtherRevenuesRepository,
    private readonly monthlySettlementService: MonthlySettlementService,
    private readonly auditLogsService: AuditLogsService,
    private readonly cache: CacheService,
  ) {}

  async list(query: OtherRevenuesQueryDto) {
    const { rows, total, page, limit, summary } =
      await this.repository.findPaginatedWithSummary(query);
    return {
      ...createPaginatedResult(rows, total, page, limit),
      summary,
    };
  }

  async create(dto: CreateOtherRevenueDto, actor: AuthenticatedUser) {
    const cleanAmount = roundMoney(dto.amount);
    const derivedYearMonth = dto.yearMonth || dto.revenueDate.slice(0, 7);
    await this.monthlySettlementService.assertMonthOpen(derivedYearMonth);

    const created = await this.repository.create({
      category: dto.category,
      title: dto.title.trim(),
      amount: toMoneyString(cleanAmount),
      revenueDate: dto.revenueDate,
      yearMonth: derivedYearMonth,
      paymentMethod: dto.paymentMethod ?? PaymentMethod.CASH,
      recordedByUserId: actor.id,
      notes: dto.notes?.trim() || null,
    });

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_OTHER_REVENUE_CREATE',
      entityType: 'center_revenue',
      entityId: created.id,
      afterData: created,
    });

    await this.invalidateFinanceReadCaches();

    return created;
  }

  async update(id: string, dto: UpdateOtherRevenueDto, actor: AuthenticatedUser) {
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException('سجل الإيراد الإضافي غير موجود');
    }

    await this.monthlySettlementService.assertMonthOpen(existing.yearMonth);

    const patch: Partial<NewCenterRevenueRow> = {};
    if (dto.category !== undefined) patch.category = dto.category;
    if (dto.title !== undefined) patch.title = dto.title.trim();
    if (dto.amount !== undefined) patch.amount = toMoneyString(roundMoney(dto.amount));
    if (dto.revenueDate !== undefined) {
      patch.revenueDate = dto.revenueDate;
      if (dto.yearMonth === undefined) {
        patch.yearMonth = dto.revenueDate.slice(0, 7);
      }
    }
    if (dto.yearMonth !== undefined) patch.yearMonth = dto.yearMonth;
    if (patch.yearMonth && patch.yearMonth !== existing.yearMonth) {
      await this.monthlySettlementService.assertMonthOpen(patch.yearMonth);
    }
    if (dto.paymentMethod !== undefined) patch.paymentMethod = dto.paymentMethod;
    if (dto.notes !== undefined) patch.notes = dto.notes.trim() || null;

    const updated = await this.repository.update(id, patch);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_OTHER_REVENUE_UPDATE',
      entityType: 'center_revenue',
      entityId: id,
      beforeData: { ...existing, amount: parseMoney(existing.amount) },
      afterData: updated,
    });

    await this.invalidateFinanceReadCaches();

    return updated;
  }

  async remove(id: string, actor: AuthenticatedUser) {
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException('سجل الإيراد الإضافي غير موجود');
    }

    await this.monthlySettlementService.assertMonthOpen(existing.yearMonth);

    await this.repository.delete(id);

    await this.auditLogsService.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'FINANCE_OTHER_REVENUE_DELETE',
      entityType: 'center_revenue',
      entityId: id,
      beforeData: { ...existing, amount: parseMoney(existing.amount) },
    });

    await this.invalidateFinanceReadCaches();

    return { deleted: true, id };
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
