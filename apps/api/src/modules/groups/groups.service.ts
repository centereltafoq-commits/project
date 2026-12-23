import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AssistantCalculationMethod,
  FullMonthAbsencePolicy,
  getNextYearMonth,
  GroupRevenueSplitMethod,
  PERMISSIONS,
  SystemRole,
} from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AttendanceService } from '../attendance/attendance.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import { getAccountingDate } from '../finance/utils/money.util';
import { buildGroupSessionsSummary } from './group-sessions-summary.calculator';
import {
  CreateGroupDto,
  GroupAssistantAssignmentDto,
  GroupQueryDto,
  GroupScheduleSlotDto,
  UpdateGroupDto,
} from './dto/group.dto';
import { GroupsRepository } from './groups.repository';
import { GroupsMutationRepository } from './groups-mutation.repository';
import {
  detectConcurrentGroupSlotWarnings,
  GroupSlotConcurrencyWarning,
  MAX_CONCURRENT_GROUPS_PER_SLOT,
} from './validators/group-slot-concurrency.util';

const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

@Injectable()
export class GroupsService {
  constructor(
    private readonly repository: GroupsRepository,
    private readonly mutationRepository: GroupsMutationRepository,
    private readonly audit: AuditLogsService,
    @Optional() private readonly settlementService?: MonthlySettlementService,
    @Optional() private readonly cache?: CacheService,
    @Optional() private readonly attendanceService?: AttendanceService,
  ) {}

  async checkSlotConcurrency(
    slots: GroupScheduleSlotDto[],
    excludeGroupId?: string,
  ): Promise<{
    limit: number;
    hasWarnings: boolean;
    warnings: GroupSlotConcurrencyWarning[];
  }> {
    if (!slots || slots.length === 0 || !this.repository.findActiveGroupsWithSlots) {
      return {
        limit: MAX_CONCURRENT_GROUPS_PER_SLOT,
        hasWarnings: false,
        warnings: [],
      };
    }

    const otherGroups = await this.repository.findActiveGroupsWithSlots(excludeGroupId);
    const warnings = detectConcurrentGroupSlotWarnings(
      slots,
      otherGroups,
      MAX_CONCURRENT_GROUPS_PER_SLOT,
    );

    return {
      limit: MAX_CONCURRENT_GROUPS_PER_SLOT,
      hasWarnings: warnings.length > 0,
      warnings,
    };
  }

  private canViewSplitFinance(actor?: AuthenticatedUser): boolean {
    if (!actor) return true;
    return (
      actor.roleCode === SystemRole.OWNER ||
      Boolean(actor.permissions?.includes(PERMISSIONS.FINANCE_VIEW)) ||
      Boolean(actor.permissions?.includes(PERMISSIONS.GROUPS_MANAGE))
    );
  }

  async getLookups(actor?: AuthenticatedUser) {
    const lookups = await this.repository.getLookups();
    const isOwner = !actor || actor.roleCode === SystemRole.OWNER;
    const perms = actor?.permissions ?? [];

    const canSeeAssistantRates =
      isOwner ||
      perms.includes(PERMISSIONS.FINANCE_VIEW) ||
      perms.includes(PERMISSIONS.GROUPS_MANAGE) ||
      perms.includes(PERMISSIONS.ASSISTANTS_MANAGE);

    const canSeeTeachers =
      isOwner ||
      perms.includes(PERMISSIONS.TEACHERS_VIEW) ||
      perms.includes(PERMISSIONS.TEACHERS_MANAGE) ||
      perms.includes(PERMISSIONS.GROUPS_MANAGE);

    const canSeeAssistants =
      isOwner ||
      perms.includes(PERMISSIONS.ASSISTANTS_VIEW) ||
      perms.includes(PERMISSIONS.ASSISTANTS_MANAGE) ||
      perms.includes(PERMISSIONS.GROUPS_MANAGE);

    const canSeeStudents =
      isOwner ||
      perms.includes(PERMISSIONS.STUDENTS_VIEW) ||
      perms.includes(PERMISSIONS.ENROLLMENTS_MANAGE);

    return {
      teachers: canSeeTeachers ? lookups.teachers : [],
      assistants: !canSeeAssistants
        ? []
        : canSeeAssistantRates
          ? lookups.assistants
          : lookups.assistants.map((a) => ({ ...a, rateValue: '0.00' })),
      students: canSeeStudents ? lookups.students : [],
      groups: lookups.groups ?? [],
    };
  }

  async list(query: GroupQueryDto, actor?: AuthenticatedUser) {
    const { rows, total, page, limit, summary } = await this.repository.findPaginated(query);
    const showFinance = this.canViewSplitFinance(actor);
    const safeRows = showFinance
      ? rows
      : rows.map((r) => ({
          ...r,
          teacherSharePerStudent: null,
          centerSharePerStudent: null,
          teacherPercentage: null,
        }));
    return {
      ...createPaginatedResult(safeRows, total, page, limit),
      summary,
    };
  }

  async getById(id: string, actor?: AuthenticatedUser) {
    const group = await this.repository.findDetailById(id);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    if (!this.canViewSplitFinance(actor)) {
      return {
        ...group,
        financialPolicy: group.financialPolicy
          ? {
              ...group.financialPolicy,
              teacherSharePerStudent: '0.00',
              centerSharePerStudent: '0.00',
              teacherPercentage: '0.00',
            }
          : null,
        assistants: group.assistants.map((a) => ({
          ...a,
          defaultRate: '0.00',
          overrideRateValue: null,
        })),
      };
    }

    return group;
  }

  private async validateSlotsAndTeacherSchedule(
    slots: GroupScheduleSlotDto[],
    primaryTeacherId: string,
    isActive: boolean,
    excludeGroupId?: string,
  ) {
    for (let i = 0; i < slots.length; i++) {
      const slotA = slots[i]!;
      if (slotA.startTime >= slotA.endTime) {
        throw new BadRequestException('وقت نهاية الحصة يجب أن يكون بعد وقت البداية');
      }
      for (let j = i + 1; j < slots.length; j++) {
        const slotB = slots[j]!;
        if (
          Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
          slotA.startTime < slotB.endTime &&
          slotA.endTime > slotB.startTime
        ) {
          throw new BadRequestException('يوجد تداخل بين مواعيد نفس المجموعة في نفس اليوم');
        }
      }
    }

    if (!isActive || slots.length === 0) return;

    const teacherGroups = await this.repository.findActiveGroupsByTeacher(
      primaryTeacherId,
      excludeGroupId,
    );
    const classroomNameById = new Map<string, string>();
    for (const grp of teacherGroups) {
      if (grp.defaultClassroomId && grp.defaultClassroomName) {
        classroomNameById.set(grp.defaultClassroomId, grp.defaultClassroomName);
      }
    }

    for (const slotA of slots) {
      const slotAStart = slotA.startTime.slice(0, 5);
      const slotAEnd = slotA.endTime.slice(0, 5);
      for (const other of teacherGroups) {
        for (const slotB of other.scheduleSlots ?? []) {
          const slotBStart = slotB.startTime.slice(0, 5);
          const slotBEnd = slotB.endTime.slice(0, 5);
          if (
            Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
            slotAStart < slotBEnd &&
            slotAEnd > slotBStart
          ) {
            const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
            const rawSlotRoomId =
              typeof slotB.classroomId === 'string' && slotB.classroomId.trim().length > 0
                ? slotB.classroomId.trim()
                : null;
            const effectiveClassroomId = rawSlotRoomId ?? other.defaultClassroomId ?? null;
            let effectiveClassroomName: string | null = null;
            if (effectiveClassroomId) {
              effectiveClassroomName = classroomNameById.get(effectiveClassroomId) ?? null;
              if (!effectiveClassroomName && this.repository.findClassroomNameById) {
                effectiveClassroomName =
                  await this.repository.findClassroomNameById(effectiveClassroomId);
              }
            }
            const locationLabel = effectiveClassroomId
              ? effectiveClassroomName
                ? `في قاعة (${effectiveClassroomName})`
                : 'في قاعة أخرى'
              : '(بدون قاعة مسكنة)';

            throw new ConflictException({
              message: `تعارض في جدول المدرس: المدرس مرتبط بالفعل بالمجموعة (${other.name}) ${locationLabel} يوم (${dayName}) من ${slotBStart} إلى ${slotBEnd}`,
              conflictType: 'TEACHER_SCHEDULE_CONFLICT',
              conflictingGroupId: other.id,
              conflictingGroupName: other.name,
              conflictingClassroomId: effectiveClassroomId,
              conflictingClassroomName: effectiveClassroomName,
            });
          }
        }
      }
    }
  }

  private async validateFinancialPolicyAndAssistants(params: {
    monthlyPrice: number;
    monthlySessionsCount: number;
    policy: {
      revenueSplitMethod: string;
      teacherSharePerStudent: number;
      centerSharePerStudent: number;
      teacherPercentage?: number | null;
      fullMonthAbsencePolicy?: string | null;
      fullAbsenceFixedFee?: number | null;
    };
    assistants?: GroupAssistantAssignmentDto[];
  }) {
    const { monthlyPrice, monthlySessionsCount, policy, assistants: assistantLinks } = params;

    if (!Number.isFinite(monthlySessionsCount) || monthlySessionsCount < 1) {
      throw new BadRequestException('عدد الحصص الشهرية يجب أن يكون 1 على الأقل');
    }
    if (!Number.isFinite(monthlyPrice) || monthlyPrice < 0) {
      throw new BadRequestException('قيمة الاشتراك الشهري يجب أن تكون موجبة أو صفر');
    }

    if (
      policy.revenueSplitMethod === GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO ||
      policy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_STUDENT
    ) {
      if (policy.teacherSharePerStudent < 0 || policy.centerSharePerStudent < 0) {
        throw new BadRequestException('أنصبة المدرس والسنتر لا يمكن أن تكون سالبة');
      }
      const sharesSum = Number(
        (policy.teacherSharePerStudent + policy.centerSharePerStudent).toFixed(2),
      );
      if (sharesSum > monthlyPrice + 0.001) {
        throw new BadRequestException(
          `مجموع نصيب المدرس والسنتر (${sharesSum} ج.م) لا يمكن أن يتجاوز الاشتراك الشهري للطالب (${monthlyPrice} ج.م)`,
        );
      }
    } else if (policy.revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
      const pct = Number(policy.teacherPercentage ?? 0);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        throw new BadRequestException('نسبة المدرس المئوية يجب أن تكون بين 0% و 100%');
      }
    }

    if (
      policy.fullMonthAbsencePolicy === FullMonthAbsencePolicy.CHARGE_FIXED_RESERVATION_FEE &&
      Number(policy.fullAbsenceFixedFee ?? 0) > monthlyPrice + 0.001
    ) {
      throw new BadRequestException(
        `رسوم حجز المقعد (${policy.fullAbsenceFixedFee} ج.م) لا يمكن أن تتجاوز الاشتراك الشهري (${monthlyPrice} ج.م)`,
      );
    }

    if (assistantLinks && assistantLinks.length > 0) {
      const seenAssistants = new Set<string>();
      const lookups = await this.repository.getLookups();
      const assistantById = new Map(lookups.assistants.map((a) => [a.id, a]));

      for (const link of assistantLinks) {
        if (seenAssistants.has(link.assistantId)) {
          throw new BadRequestException('لا يمكن إسناد نفس المساعد مرتين لنفس المجموعة');
        }
        seenAssistants.add(link.assistantId);

        const assistant = assistantById.get(link.assistantId);
        const effectiveMethod = link.overrideCalculationMethod ?? assistant?.calculationMethod;
        const effectiveRate =
          link.overrideRateValue !== undefined
            ? link.overrideRateValue
            : assistant
              ? Number(assistant.rateValue)
              : undefined;

        if (effectiveRate !== undefined && effectiveRate < 0) {
          throw new BadRequestException('نسبة أو أجر المساعد لا يمكن أن يكون سالباً');
        }
        if (
          effectiveMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT &&
          effectiveRate !== undefined &&
          effectiveRate > 100
        ) {
          throw new BadRequestException(
            `نسبة عمولة المساعد${assistant ? ` (${assistant.fullName})` : ''} لا يمكن أن تتجاوز 100%`,
          );
        }
      }
    }
  }

  async create(dto: CreateGroupDto, actor: AuthenticatedUser) {
    const groupCode = dto.groupCode?.trim() || (await this.generateUniqueGroupCode());
    if (dto.groupCode) {
      const dup = await this.repository.findByCode(groupCode);
      if (dup) throw new ConflictException('كود المجموعة مستخدم مسبقاً');
    }

    const isActive = dto.isActive ?? true;
    const rawSlots = dto.scheduleSlots ?? [];
    await this.validateSlotsAndTeacherSchedule(rawSlots, dto.primaryTeacherId, isActive);
    await this.validateFinancialPolicyAndAssistants({
      monthlyPrice: dto.monthlyPrice,
      monthlySessionsCount: dto.monthlySessionsCount,
      policy: dto.financialPolicy,
      assistants: dto.assistants,
    });

    // Business Rule: Groups are NEVER assigned a classroom automatically upon creation.
    // Classroom & schedule slot allocation happens manually in Classroom Management.
    const unassignedSlots = rawSlots.map((slot) => ({
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      classroomId: null,
    }));

    const calculatedSessionPrice = (dto.monthlyPrice / dto.monthlySessionsCount).toFixed(2);
    const created = await this.mutationRepository.createWithRelations({
      groupData: {
        groupCode,
        name: dto.name.trim(),
        subject: dto.subject.trim(),
        gradeLevel: dto.gradeLevel.trim(),
        primaryTeacherId: dto.primaryTeacherId,
        defaultClassroomId: null,
        monthlySessionsCount: dto.monthlySessionsCount,
        monthlyPrice: dto.monthlyPrice.toFixed(2),
        calculatedSessionPrice,
        scheduleSlots: unassignedSlots,
        maxStudents: dto.maxStudents ?? 50,
        isActive,
        notes: dto.notes ?? null,
      },
      policy: dto.financialPolicy,
      coTeacherIds: dto.coTeacherIds ?? [],
      assistants: dto.assistants ?? [],
    });

    const slotConcurrency =
      isActive && rawSlots.length > 0
        ? await this.checkSlotConcurrency(rawSlots)
        : { warnings: [] as GroupSlotConcurrencyWarning[] };

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CREATE_GROUP',
      entityType: 'GROUP',
      entityId: created.id,
      afterData: { group: created, financialPolicy: dto.financialPolicy },
    });

    if (isActive && rawSlots.length > 0 && this.attendanceService?.ensureMonthSessionsForActiveGroups) {
      const now = new Date();
      const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      await this.attendanceService.ensureMonthSessionsForActiveGroups(currentYm, created.id);
    }

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    const detail = await this.getById(created.id, actor);
    return {
      ...detail,
      scheduleWarnings: slotConcurrency.warnings,
    };
  }

  async update(id: string, dto: UpdateGroupDto, actor: AuthenticatedUser) {
    const existing = await this.getById(id);

    const targetPrimaryTeacher = dto.primaryTeacherId ?? existing.primaryTeacherId;
    const targetIsActive = dto.isActive ?? existing.isActive;
    const targetSlots = (dto.scheduleSlots ?? existing.scheduleSlots ?? []) as GroupScheduleSlotDto[];

    await this.validateSlotsAndTeacherSchedule(
      targetSlots,
      targetPrimaryTeacher,
      targetIsActive,
      id,
    );

    const nextMonthlyPrice =
      dto.monthlyPrice !== undefined ? dto.monthlyPrice : Number(existing.monthlyPrice);
    const nextSessionsCount =
      dto.monthlySessionsCount !== undefined
        ? dto.monthlySessionsCount
        : existing.monthlySessionsCount;

    const existingPol = existing.financialPolicy;
    const mergedPolicy = {
      revenueSplitMethod:
        dto.financialPolicy?.revenueSplitMethod ??
        existingPol?.revenueSplitMethod ??
        GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent:
        dto.financialPolicy?.teacherSharePerStudent ??
        Number(existingPol?.teacherSharePerStudent ?? 0),
      centerSharePerStudent:
        dto.financialPolicy?.centerSharePerStudent ??
        Number(existingPol?.centerSharePerStudent ?? 0),
      teacherPercentage:
        dto.financialPolicy?.teacherPercentage ??
        (existingPol?.teacherPercentage !== null && existingPol?.teacherPercentage !== undefined
          ? Number(existingPol.teacherPercentage)
          : 0),
      fullMonthAbsencePolicy:
        dto.financialPolicy?.fullMonthAbsencePolicy ??
        existingPol?.fullMonthAbsencePolicy ??
        FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
      fullAbsenceFixedFee:
        dto.financialPolicy?.fullAbsenceFixedFee ??
        Number(existingPol?.fullAbsenceFixedFee ?? 0),
      chargeExcusedAbsence:
        dto.financialPolicy?.chargeExcusedAbsence ??
        Boolean(existingPol?.chargeExcusedAbsence ?? false),
    };

    await this.validateFinancialPolicyAndAssistants({
      monthlyPrice: nextMonthlyPrice,
      monthlySessionsCount: nextSessionsCount,
      policy: mergedPolicy,
      assistants: dto.assistants,
    });

    const isPriceOrSessionsChanged =
      Math.abs(Math.round(nextMonthlyPrice * 100) - Math.round(Number(existing.monthlyPrice) * 100)) > 0 ||
      Math.trunc(nextSessionsCount) !== Math.trunc(existing.monthlySessionsCount);
    const shouldSyncEnrollmentPricing =
      isPriceOrSessionsChanged || Boolean(dto.applyPriceToCustomEnrollments);

    const groupUpdates: Record<string, unknown> = {};
    if (dto.name !== undefined) groupUpdates.name = dto.name.trim();
    if (dto.subject !== undefined) groupUpdates.subject = dto.subject.trim();
    if (dto.gradeLevel !== undefined) groupUpdates.gradeLevel = dto.gradeLevel.trim();
    if (dto.primaryTeacherId !== undefined) groupUpdates.primaryTeacherId = dto.primaryTeacherId;
    if (dto.defaultClassroomId !== undefined)
      groupUpdates.defaultClassroomId = dto.defaultClassroomId;
    if (isPriceOrSessionsChanged) {
      groupUpdates.monthlySessionsCount = nextSessionsCount;
      groupUpdates.monthlyPrice = nextMonthlyPrice.toFixed(2);
      groupUpdates.calculatedSessionPrice = (nextMonthlyPrice / nextSessionsCount).toFixed(2);
    }
    if (dto.scheduleSlots !== undefined) groupUpdates.scheduleSlots = dto.scheduleSlots;
    if (dto.maxStudents !== undefined) groupUpdates.maxStudents = dto.maxStudents;
    if (dto.isActive !== undefined) groupUpdates.isActive = dto.isActive;
    if (dto.notes !== undefined) groupUpdates.notes = dto.notes;

    const currentYm = getAccountingDate().slice(0, 7);
    if (dto.priceEffectiveNextMonth && dto.applyPolicySplitToCurrentMonthPayments) {
      throw new BadRequestException(
        'لا يمكن تفعيل تثبيت الشهر الحالي وإعادة توزيع إيصالاته في نفس الوقت',
      );
    }
    const effectivePricingYm =
      dto.priceEffectiveNextMonth && shouldSyncEnrollmentPricing
        ? getNextYearMonth(currentYm)
        : currentYm;

    if (dto.priceEffectiveNextMonth && shouldSyncEnrollmentPricing && this.settlementService) {
      // Materialize open current-month student bills at existing rates before freezing them for next month
      await this.settlementService.recalculateMonth(currentYm);
    }

    await this.mutationRepository.updateWithRelations(
      id,
      groupUpdates,
      dto.financialPolicy,
      dto.primaryTeacherId !== undefined || dto.coTeacherIds !== undefined
        ? targetPrimaryTeacher
        : undefined,
      dto.coTeacherIds,
      dto.assistants,
      {
        applyPriceToCustomEnrollments: dto.applyPriceToCustomEnrollments,
        syncEnrollmentPricing: shouldSyncEnrollmentPricing,
        actorUserId: actor.id,
        currentYm: effectivePricingYm,
        ...(dto.priceEffectiveNextMonth && shouldSyncEnrollmentPricing
          ? { freezePolicyForMonthYm: currentYm }
          : {}),
        ...(dto.applyPolicySplitToCurrentMonthPayments && !dto.priceEffectiveNextMonth
          ? {
              resyncCurrentMonthPolicySplits: {
                yearMonth: currentYm,
                primaryTeacherId: targetPrimaryTeacher,
                monthlyPrice: nextMonthlyPrice,
                policy: mergedPolicy,
              },
            }
          : {}),
      },
    );

    const normalizeAssistantsSignature = (
      list?: Array<{
        assistantId: string;
        overrideCalculationMethod?: string | null;
        overrideRateValue?: string | number | null;
      }>,
    ) =>
      JSON.stringify(
        (list ?? [])
          .map((a) => ({
            assistantId: a.assistantId,
            method: a.overrideCalculationMethod ?? null,
            rate:
              a.overrideRateValue !== undefined && a.overrideRateValue !== null && a.overrideRateValue !== ''
                ? Number(a.overrideRateValue).toFixed(2)
                : null,
          }))
          .sort((x, y) => x.assistantId.localeCompare(y.assistantId)),
      );

    const isAssistantsChanged =
      dto.assistants !== undefined &&
      normalizeAssistantsSignature(dto.assistants) !==
        normalizeAssistantsSignature(existing.assistants);

    const isStructuralOrAbsenceFinanceChanged =
      (dto.primaryTeacherId !== undefined && dto.primaryTeacherId !== existing.primaryTeacherId) ||
      (dto.isActive !== undefined && dto.isActive !== existing.isActive) ||
      isAssistantsChanged ||
      (dto.financialPolicy !== undefined &&
        (mergedPolicy.fullMonthAbsencePolicy !==
          (existingPol?.fullMonthAbsencePolicy ?? FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE) ||
          Math.abs(
            Math.round(mergedPolicy.fullAbsenceFixedFee * 100) -
              Math.round(Number(existingPol?.fullAbsenceFixedFee ?? 0) * 100),
          ) > 0 ||
          Boolean(mergedPolicy.chargeExcusedAbsence) !==
            Boolean(existingPol?.chargeExcusedAbsence ?? false)));

    const isPolicySplitChanged =
      dto.financialPolicy !== undefined &&
      (mergedPolicy.revenueSplitMethod !==
        (existingPol?.revenueSplitMethod ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO) ||
        Math.abs(
          Math.round(mergedPolicy.teacherSharePerStudent * 100) -
            Math.round(Number(existingPol?.teacherSharePerStudent ?? 0) * 100),
        ) > 0 ||
        Math.abs(
          Math.round(mergedPolicy.centerSharePerStudent * 100) -
            Math.round(Number(existingPol?.centerSharePerStudent ?? 0) * 100),
        ) > 0 ||
        Math.abs(
          Math.round(mergedPolicy.teacherPercentage * 100) -
            Math.round(Number(existingPol?.teacherPercentage ?? 0) * 100),
        ) > 0);

    const isNonPriceFinanceChanged =
      isStructuralOrAbsenceFinanceChanged || isPolicySplitChanged;

    if (
      this.settlementService &&
      (shouldSyncEnrollmentPricing ||
        isNonPriceFinanceChanged ||
        Boolean(dto.applyPolicySplitToCurrentMonthPayments))
    ) {
      const recalcFromYm =
        dto.priceEffectiveNextMonth &&
        shouldSyncEnrollmentPricing &&
        !isStructuralOrAbsenceFinanceChanged &&
        !dto.applyPolicySplitToCurrentMonthPayments
          ? effectivePricingYm
          : currentYm;
      const openMonths = (await this.repository.findOpenMonthsFrom?.(id, recalcFromYm)) ?? [recalcFromYm];
      for (const ym of openMonths) {
        await this.settlementService.recalculateMonth(ym);
      }
    }

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    if (targetIsActive && targetSlots.length > 0 && this.attendanceService?.ensureMonthSessionsForActiveGroups) {
      const currentYm = getAccountingDate().slice(0, 7);
      await this.attendanceService.ensureMonthSessionsForActiveGroups(currentYm, id);
    }

    const slotConcurrency =
      targetIsActive && targetSlots.length > 0
        ? await this.checkSlotConcurrency(targetSlots, id)
        : { warnings: [] as GroupSlotConcurrencyWarning[] };

    const updated = await this.getById(id, actor);
    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'UPDATE_GROUP',
      entityType: 'GROUP',
      entityId: id,
      beforeData: existing,
      afterData: updated,
    });

    return {
      ...updated,
      scheduleWarnings: slotConcurrency.warnings,
    };
  }

  async getDeleteCheck(id: string) {
    const group = await this.repository.findDetailById(id);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }
    const impact = await this.mutationRepository.getDeleteImpact(id);
    return {
      groupId: group.id,
      groupName: group.name,
      groupCode: group.groupCode,
      isActive: group.isActive,
      ...impact,
    };
  }

  async deleteGroup(id: string, actor: AuthenticatedUser) {
    const existing = await this.repository.findDetailById(id);
    if (!existing) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const impact = await this.mutationRepository.getDeleteImpact(id);
    if (!impact.canHardDelete) {
      throw new ConflictException(
        `لا يمكن الحذف النهائي للمجموعة لوجود تاريخ مالي مرتبط بها (${impact.reasons.join('، ')}). يمكنك إلغاء/إيقاف المجموعة بدلاً من ذلك للحفاظ على الحسابات.`,
      );
    }

    await this.mutationRepository.hardDeleteGroupTx(id);

    if (this.settlementService) {
      const now = new Date();
      const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      await this.settlementService.recalculateMonth(currentYm);
    }

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'DELETE_GROUP',
      entityType: 'GROUP',
      entityId: id,
      beforeData: existing,
    });

    return { deleted: true, groupId: id, groupName: existing.name };
  }

  async cancelGroup(id: string, actor: AuthenticatedUser) {
    const existing = await this.repository.findDetailById(id);
    if (!existing) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const result = await this.mutationRepository.cancelGroupTx(id, todayIso);

    if (this.settlementService) {
      const currentYm = todayIso.slice(0, 7);
      await this.settlementService.recalculateMonth(currentYm);
    }

    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
        this.cache?.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CANCEL_GROUP',
      entityType: 'GROUP',
      entityId: id,
      beforeData: existing,
      afterData: { isActive: false, ...result },
    });

    return {
      cancelled: true,
      groupId: id,
      groupName: existing.name,
      ...result,
    };
  }

  async getSessionsSummary(id: string, requestedYearMonth?: string) {
    const currentYm = getAccountingDate().slice(0, 7);
    const yearMonth = requestedYearMonth?.trim() || currentYm;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
      throw new BadRequestException('صيغة الشهر غير صالحة (المطلوب YYYY-MM)');
    }

    const group = await this.repository.findDetailById(id);
    if (!group) {
      throw new NotFoundException('المجموعة غير موجودة');
    }

    if (
      group.isActive &&
      yearMonth >= currentYm &&
      this.attendanceService?.ensureMonthSessionsForActiveGroups
    ) {
      await this.attendanceService.ensureMonthSessionsForActiveGroups(yearMonth, group.id);
    }

    const monthSessions = await this.repository.findMonthSessionsWithAttendance(id, yearMonth);

    return buildGroupSessionsSummary({
      groupId: group.id,
      yearMonth,
      monthlySessionsCount: group.monthlySessionsCount,
      sessions: monthSessions,
    });
  }

  private async generateUniqueGroupCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const rand = Math.floor(1000 + Math.random() * 9000);
      const candidate = `GRP-${rand}`;
      const existing = await this.repository.findByCode(candidate);
      if (!existing) return candidate;
    }
    return `GRP-${Date.now().toString().slice(-5)}`;
  }
}
