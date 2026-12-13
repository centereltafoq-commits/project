import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EnrollmentStatus, PERMISSIONS, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import { getAccountingDate } from '../finance/utils/money.util';
import {
  BulkCreateEnrollmentsDto,
  CreateEnrollmentDto,
  EnrollmentQueryDto,
  TransferEnrollmentDto,
  UpdateEnrollmentDto,
} from './dto/enrollment.dto';
import { hasCustomPricingMismatch } from './enrollment-pricing-sync.helper';
import { GroupsRepository } from './groups.repository';
import { EnrollmentsRepository } from './enrollments.repository';
import {
  buildEnrollmentMonthSummary,
  getDefaultYearMonth,
} from './enrollments-month-summary.calculator';

@Injectable()
export class EnrollmentsService {
  constructor(
    private readonly groupsRepository: GroupsRepository,
    private readonly enrollmentsRepository: EnrollmentsRepository,
    private readonly audit: AuditLogsService,
    @Optional() private readonly settlementService?: MonthlySettlementService,
    @Optional() private readonly cache?: CacheService,
  ) {}

  private canViewFinance(actor?: AuthenticatedUser): boolean {
    if (!actor) return true;
    const perms = actor.permissions ?? [];
    return (
      actor.roleCode === SystemRole.OWNER ||
      perms.includes(PERMISSIONS.FINANCE_VIEW) ||
      perms.includes(PERMISSIONS.FINANCE_COLLECT_PAYMENT)
    );
  }

  async listEnrollments(groupId: string, query: EnrollmentQueryDto, actor?: AuthenticatedUser) {
    const group = await this.groupsRepository.findDetailById(groupId);
    if (!group) throw new NotFoundException('المجموعة غير موجودة');

    const { rows, total, page, limit } = await this.enrollmentsRepository.findPaginatedByGroup(
      groupId,
      query,
    );

    const yearMonth = query.yearMonth ?? getDefaultYearMonth();
    const canViewFinance = this.canViewFinance(actor);
    const activityBundle = await this.enrollmentsRepository.findGroupMonthActivity(
      groupId,
      yearMonth,
      rows.map((r) => r.studentId),
    );

    const enrichedRows = rows.map((row) => ({
      ...row,
      monthSummary: buildEnrollmentMonthSummary(row, yearMonth, activityBundle, canViewFinance),
    }));

    return createPaginatedResult(enrichedRows, total, page, limit);
  }

  async subscribeStudent(groupId: string, dto: CreateEnrollmentDto, actor: AuthenticatedUser) {
    const group = await this.groupsRepository.findDetailById(groupId);
    if (!group) throw new NotFoundException('المجموعة غير موجودة');
    if (!group.isActive) {
      throw new BadRequestException('لا يمكن تسجيل اشتراك جديد في مجموعة متوقفة');
    }

    const agreedMonthlyPrice =
      dto.agreedMonthlyPrice !== undefined ? dto.agreedMonthlyPrice : Number(group.monthlyPrice);
    const agreedSessionsCount =
      dto.agreedSessionsCount !== undefined ? dto.agreedSessionsCount : group.monthlySessionsCount;
    const agreedSessionPrice =
      dto.agreedSessionPrice !== undefined
        ? dto.agreedSessionPrice
        : agreedMonthlyPrice / Math.max(1, agreedSessionsCount);

    const today = this.getLocalIsoDate();
    const startDate = dto.startDate || today;
    const created = await this.enrollmentsRepository.createActive({
      studentId: dto.studentId,
      groupId,
      startDate,
      endDate: dto.endDate ?? null,
      agreedMonthlyPrice: agreedMonthlyPrice.toFixed(2),
      agreedSessionsCount,
      agreedSessionPrice: agreedSessionPrice.toFixed(2),
      hasCustomPricing: hasCustomPricingMismatch({
        agreedMonthlyPrice,
        agreedSessionsCount,
        agreedSessionPrice: dto.agreedSessionPrice !== undefined ? agreedSessionPrice : undefined,
        groupMonthlyPrice: Number(group.monthlyPrice),
        groupSessionsCount: group.monthlySessionsCount,
        groupCalculatedSessionPrice:
          group.calculatedSessionPrice !== undefined ? Number(group.calculatedSessionPrice) : undefined,
      }),
      status: EnrollmentStatus.ACTIVE,
      notes: dto.notes ?? null,
    });

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CREATE_ENROLLMENT',
      entityType: 'ENROLLMENT',
      entityId: created.id,
      afterData: created,
    });

    await this.recalculateAffectedMonths([startDate, dto.endDate]);
    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return created;
  }

  async getActiveStudentIds(groupId: string): Promise<{ studentIds: string[] }> {
    const group = await this.groupsRepository.findDetailById(groupId);
    if (!group) throw new NotFoundException('المجموعة غير موجودة');
    const studentIds = await this.enrollmentsRepository.findActiveStudentIdsByGroup(groupId);
    return { studentIds };
  }

  async bulkSubscribeStudents(
    groupId: string,
    dto: BulkCreateEnrollmentsDto,
    actor: AuthenticatedUser,
  ) {
    const group = await this.groupsRepository.findDetailById(groupId);
    if (!group) throw new NotFoundException('المجموعة غير موجودة');
    if (!group.isActive) {
      throw new BadRequestException('لا يمكن تسجيل اشتراك جديد في مجموعة متوقفة');
    }

    const agreedMonthlyPrice =
      dto.agreedMonthlyPrice !== undefined ? dto.agreedMonthlyPrice : Number(group.monthlyPrice);
    const agreedSessionsCount =
      dto.agreedSessionsCount !== undefined ? dto.agreedSessionsCount : group.monthlySessionsCount;
    const agreedSessionPrice =
      dto.agreedSessionPrice !== undefined
        ? dto.agreedSessionPrice
        : agreedMonthlyPrice / Math.max(1, agreedSessionsCount);

    const today = this.getLocalIsoDate();
    const startDate = dto.startDate || today;
    const uniqueStudentIds = Array.from(new Set(dto.studentIds));

    const result = await this.enrollmentsRepository.createBulkWithOptionalTransfer({
      groupId,
      skipAlreadyEnrolled: dto.skipAlreadyEnrolled ?? true,
      rows: uniqueStudentIds.map((studentId) => ({
        studentId,
        startDate,
        endDate: dto.endDate ?? null,
        agreedMonthlyPrice: agreedMonthlyPrice.toFixed(2),
        agreedSessionsCount,
        agreedSessionPrice: agreedSessionPrice.toFixed(2),
        hasCustomPricing: hasCustomPricingMismatch({
          agreedMonthlyPrice,
          agreedSessionsCount,
          agreedSessionPrice: dto.agreedSessionPrice !== undefined ? agreedSessionPrice : undefined,
          groupMonthlyPrice: Number(group.monthlyPrice),
          groupSessionsCount: group.monthlySessionsCount,
          groupCalculatedSessionPrice:
            group.calculatedSessionPrice !== undefined
              ? Number(group.calculatedSessionPrice)
              : undefined,
        }),
        notes: dto.notes ?? null,
      })),
    });

    if (result.created.length > 0) {
      await this.audit.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'BULK_CREATE_ENROLLMENT',
        entityType: 'ENROLLMENT',
        entityId: groupId,
        afterData: {
          groupId,
          groupName: group.name,
          enrolledCount: result.created.length,
          skippedAlreadyEnrolledCount: result.skippedAlreadyEnrolledCount,
          studentIds: result.created.map((c) => c.studentId),
          startDate,
        },
      });

      await this.recalculateAffectedMonths([startDate, dto.endDate]);
      try {
        await Promise.all([
          this.cache?.invalidatePrefix('dashboard:summary:'),
          this.cache?.invalidatePrefix('reports:'),
          this.cache?.invalidatePrefix('finance:auto-synced:'),
        ]);
      } catch {}
    }

    return {
      enrolledCount: result.created.length,
      skippedAlreadyEnrolledCount: result.skippedAlreadyEnrolledCount,
      createdIds: result.created.map((c) => c.id),
    };
  }

  private getLocalIsoDate(): string {
    return getAccountingDate();
  }

  private async recalculateAffectedMonths(dates: Array<string | null | undefined>): Promise<void> {
    if (!this.settlementService) return;
    const currentYm = this.getLocalIsoDate().slice(0, 7);
    const months = new Set<string>([currentYm]);
    const validYms: string[] = [];
    for (const dt of dates) {
      if (dt && /^\d{4}-\d{2}/.test(dt)) {
        const ym = dt.slice(0, 7);
        months.add(ym);
        validYms.push(ym);
      }
    }
    if (validYms.length >= 2) {
      validYms.sort();
      const startYm = validYms[0]!;
      const endYm = validYms[validYms.length - 1]!;
      let [y, m] = startYm.split('-').map(Number);
      const [endY, endM] = endYm.split('-').map(Number);
      let guard = 0;
      while ((y! < endY! || (y === endY && m! <= endM!)) && guard < 24) {
        months.add(`${y}-${String(m).padStart(2, '0')}`);
        m! += 1;
        if (m! > 12) {
          m = 1;
          y! += 1;
        }
        guard += 1;
      }
    }
    for (const ym of months) {
      await this.settlementService.recalculateMonth(ym);
    }
  }

  async updateEnrollment(
    enrollmentId: string,
    dto: UpdateEnrollmentDto,
    actor: AuthenticatedUser,
  ) {
    const existing = await this.enrollmentsRepository.findById(enrollmentId);
    if (!existing) {
      throw new NotFoundException('الاشتراك غير موجود');
    }

    const today = this.getLocalIsoDate();
    const nextStatus = dto.status ?? existing.status;
    let resolvedEndDate: string | null | undefined = dto.endDate;
    if (dto.status === EnrollmentStatus.ACTIVE && dto.endDate === undefined) {
      resolvedEndDate = null;
    } else if (
      (dto.status === EnrollmentStatus.PAUSED ||
        dto.status === EnrollmentStatus.CANCELLED ||
        dto.status === EnrollmentStatus.COMPLETED) &&
      dto.endDate === undefined
    ) {
      resolvedEndDate = existing.endDate || today;
    }

    const updates: Parameters<EnrollmentsRepository['update']>[1] = {
      ...(dto.status !== undefined ? { status: nextStatus } : {}),
      ...(resolvedEndDate !== undefined ? { endDate: resolvedEndDate } : {}),
      ...(dto.startDate !== undefined ? { startDate: dto.startDate } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
    };

    const isPricingRequested =
      Boolean(dto.resetToGroupPricing) ||
      dto.agreedMonthlyPrice !== undefined ||
      dto.agreedSessionsCount !== undefined;
    let isPricingChanged = false;

    if (isPricingRequested) {
      const group = await this.groupsRepository.findDetailById(existing.groupId);
      if (!group) {
        throw new NotFoundException('المجموعة المرتبطة بالاشتراك غير موجودة');
      }

      if (dto.resetToGroupPricing) {
        const groupPrice = Number(group.monthlyPrice);
        const groupSessions = Math.max(1, Number(group.monthlySessionsCount));
        const groupSessionPrice =
          group.calculatedSessionPrice !== undefined
            ? Number(group.calculatedSessionPrice)
            : groupPrice / groupSessions;
        isPricingChanged =
          Boolean(existing.hasCustomPricing) ||
          Math.abs(Math.round(groupPrice * 100) - Math.round(Number(existing.agreedMonthlyPrice) * 100)) > 0 ||
          Math.trunc(groupSessions) !== Math.trunc(existing.agreedSessionsCount);
        updates.hasCustomPricing = false;
        updates.agreedMonthlyPrice = groupPrice.toFixed(2);
        updates.agreedSessionsCount = groupSessions;
        updates.agreedSessionPrice = groupSessionPrice.toFixed(2);
      } else {
        const nextMonthlyPrice =
          dto.agreedMonthlyPrice !== undefined
            ? dto.agreedMonthlyPrice
            : Number(existing.agreedMonthlyPrice);
        const nextSessionsCount =
          dto.agreedSessionsCount !== undefined
            ? dto.agreedSessionsCount
            : existing.agreedSessionsCount;
        const nextSessionPrice = nextMonthlyPrice / Math.max(1, nextSessionsCount);

        isPricingChanged =
          Math.abs(Math.round(nextMonthlyPrice * 100) - Math.round(Number(existing.agreedMonthlyPrice) * 100)) > 0 ||
          Math.trunc(nextSessionsCount) !== Math.trunc(existing.agreedSessionsCount);

        if (isPricingChanged) {
          updates.agreedMonthlyPrice = nextMonthlyPrice.toFixed(2);
          updates.agreedSessionsCount = nextSessionsCount;
          updates.agreedSessionPrice = nextSessionPrice.toFixed(2);
          updates.hasCustomPricing = hasCustomPricingMismatch({
            agreedMonthlyPrice: nextMonthlyPrice,
            agreedSessionsCount: nextSessionsCount,
            agreedSessionPrice: nextSessionPrice,
            groupMonthlyPrice: Number(group.monthlyPrice),
            groupSessionsCount: group.monthlySessionsCount,
            groupCalculatedSessionPrice:
              group.calculatedSessionPrice !== undefined
                ? Number(group.calculatedSessionPrice)
                : undefined,
          });
        }
      }
    }

    const currentAccountingYm = getAccountingDate().slice(0, 7);
    const updated = await this.enrollmentsRepository.update(
      enrollmentId,
      updates,
      isPricingChanged
        ? {
            preservePriorPaidBeforeYm: currentAccountingYm,
            actorUserId: actor.id,
          }
        : undefined,
    );
    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'UPDATE_ENROLLMENT',
      entityType: 'ENROLLMENT',
      entityId: enrollmentId,
      beforeData: existing,
      afterData: updated,
    });

    if (
      isPricingChanged &&
      dto.status === undefined &&
      dto.startDate === undefined &&
      dto.endDate === undefined
    ) {
      const openMonths =
        (await this.groupsRepository.findOpenMonthsFrom?.(
          existing.groupId,
          currentAccountingYm,
        )) ?? [currentAccountingYm];
      for (const ym of openMonths) {
        await this.settlementService?.recalculateMonth(ym);
      }
    } else {
      await this.recalculateAffectedMonths([
        existing.startDate,
        existing.endDate,
        dto.startDate,
        updated?.endDate,
      ]);
    }
    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return updated;
  }

  async transferEnrollment(
    sourceGroupId: string,
    enrollmentId: string,
    dto: TransferEnrollmentDto,
    actor: AuthenticatedUser,
  ) {
    if (sourceGroupId === dto.targetGroupId) {
      throw new BadRequestException('لا يمكن نقل الطالب إلى نفس المجموعة الحالية');
    }

    const result = await this.enrollmentsRepository.transferEnrollmentTx({
      enrollmentId,
      sourceGroupId,
      targetGroupId: dto.targetGroupId,
      effectiveYearMonth: dto.effectiveYearMonth,
      billingMode: dto.billingMode,
      notes: dto.notes,
      actorUserId: actor.id,
    });

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'TRANSFER_ENROLLMENT',
      entityType: 'ENROLLMENT',
      entityId: enrollmentId,
      afterData: {
        studentId: result.studentId,
        sourceGroupId,
        targetGroupId: dto.targetGroupId,
        targetGroupName: result.targetGroupName,
        effectiveYearMonth: dto.effectiveYearMonth,
        billingMode: dto.billingMode,
        sourceEndDate: result.sourceEndDate,
        targetStartDate: result.targetStartDate,
      },
    });

    await this.recalculateAffectedMonths([
      result.sourceEndDate,
      result.targetStartDate,
      `${dto.effectiveYearMonth}-01`,
    ]);

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return result;
  }

  async deleteEnrollment(enrollmentId: string, actor: AuthenticatedUser) {
    const existing = await this.enrollmentsRepository.findById(enrollmentId);
    if (!existing) {
      throw new NotFoundException('الاشتراك غير موجود');
    }

    const impact = await this.enrollmentsRepository.getDeleteImpact(
      existing.studentId,
      existing.groupId,
    );

    if (!impact.canHardDelete) {
      throw new ConflictException(
        `لا يمكن حذف الطالب نهائياً من المجموعة لوجود تاريخ مرتبط به (${impact.reasons.join('، ')}). استخدم زر «إنهاء» لإيقاف اشتراكه مع الحفاظ على الحسابات.`,
      );
    }

    await this.enrollmentsRepository.hardDeleteEnrollmentTx(
      enrollmentId,
      existing.studentId,
      existing.groupId,
    );

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'DELETE_ENROLLMENT',
      entityType: 'ENROLLMENT',
      entityId: enrollmentId,
      beforeData: existing,
    });

    await this.recalculateAffectedMonths([existing.startDate, existing.endDate]);

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return {
      deleted: true,
      enrollmentId,
      studentId: existing.studentId,
      groupId: existing.groupId,
    };
  }
}
