import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { EnrollmentStatus, FullMonthAbsencePolicy, SessionStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  deleteFutureEmptySessionsForRemovedSlots,
  findRemovedScheduleSlots,
} from '../../database/helpers/schedule-sessions-cleanup.helper';
import { getAccountingDate } from '../finance/utils/money.util';
import {
  enrollments,
  financialPolicies,
  groupAssistants,
  groups,
  GroupScheduleSlot,
  groupTeachers,
  paymentAllocations,
  payments,
  sessions,
  studentMonthBillings,
  studentMonthlyRecords,
  teacherDues,
  teacherPayouts,
} from '../../database/schemas';
import { FinancialPolicyInputDto, GroupAssistantAssignmentDto } from './dto/group-policy.dto';
import {
  preservePriorGroupPolicyInTx,
  preservePriorPaidMonthsInTx,
} from './enrollment-pricing-sync.helper';
import { resyncOpenMonthPaymentSplitsInTx } from './group-policy-split-resync.helper';

export interface CreateGroupWithRelationsInput {
  groupData: {
    groupCode: string;
    name: string;
    subject: string;
    gradeLevel: string;
    primaryTeacherId: string;
    defaultClassroomId: string | null;
    monthlySessionsCount: number;
    monthlyPrice: string;
    calculatedSessionPrice: string;
    scheduleSlots: GroupScheduleSlot[];
    maxStudents: number;
    isActive: boolean;
    notes: string | null;
  };
  policy: FinancialPolicyInputDto;
  coTeacherIds: string[];
  assistants: GroupAssistantAssignmentDto[];
}

type DrizzleTx = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

@Injectable()
export class GroupsMutationRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  private async insertGroupWithRelationsTx(
    tx: DrizzleTx,
    input: CreateGroupWithRelationsInput,
  ) {
    const [created] = await tx.insert(groups).values(input.groupData).returning();

    await tx.insert(financialPolicies).values({
      groupId: created.id,
      revenueSplitMethod: input.policy.revenueSplitMethod,
      teacherSharePerStudent: input.policy.teacherSharePerStudent.toFixed(2),
      centerSharePerStudent: input.policy.centerSharePerStudent.toFixed(2),
      teacherPercentage: (input.policy.teacherPercentage ?? 0).toFixed(2),
      fullMonthAbsencePolicy:
        input.policy.fullMonthAbsencePolicy ?? FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
      fullAbsenceFixedFee: (input.policy.fullAbsenceFixedFee ?? 0).toFixed(2),
      chargeExcusedAbsence: input.policy.chargeExcusedAbsence ?? false,
    });

    const uniqueCoTeachers = Array.from(new Set(input.coTeacherIds)).filter(
      (tid) => tid !== input.groupData.primaryTeacherId,
    );
    await tx.insert(groupTeachers).values([
      { groupId: created.id, teacherId: input.groupData.primaryTeacherId, isPrimary: true },
      ...uniqueCoTeachers.map((tid) => ({ groupId: created.id, teacherId: tid, isPrimary: false })),
    ]);

    if (input.assistants.length > 0) {
      await tx.insert(groupAssistants).values(
        input.assistants.map((a) => ({
          groupId: created.id,
          assistantId: a.assistantId,
          overrideCalculationMethod: a.overrideCalculationMethod ?? null,
          overrideRateValue:
            a.overrideRateValue !== undefined ? a.overrideRateValue.toFixed(2) : null,
        })),
      );
    }

    return created;
  }

  async createWithRelations(input: CreateGroupWithRelationsInput) {
    return this.db.transaction(async (tx) => this.insertGroupWithRelationsTx(tx, input));
  }

  async createManyWithRelationsTx(items: CreateGroupWithRelationsInput[]) {
    if (items.length === 0) {
      return [];
    }

    return this.db.transaction(async (tx) => {
      const inserted: Array<typeof groups.$inferSelect> = [];
      for (const item of items) {
        inserted.push(await this.insertGroupWithRelationsTx(tx, item));
      }
      return inserted;
    });
  }

  async updateWithRelations(
    id: string,
    groupUpdates: Record<string, unknown>,
    policy?: FinancialPolicyInputDto,
    primaryTeacherIdForSync?: string,
    coTeacherIds?: string[],
    assistantLinks?: GroupAssistantAssignmentDto[],
    pricingOptions?: {
      applyPriceToCustomEnrollments?: boolean;
      syncEnrollmentPricing?: boolean;
      actorUserId?: string;
      currentYm?: string;
      freezePolicyForMonthYm?: string;
      resyncCurrentMonthPolicySplits?: {
        yearMonth: string;
        primaryTeacherId: string;
        monthlyPrice: number;
        policy: {
          revenueSplitMethod: string;
          teacherSharePerStudent: number;
          centerSharePerStudent: number;
          teacherPercentage?: number | null;
        };
      };
    },
  ) {
    return this.db.transaction(async (tx) => {
      const [lockedGroup] = await tx
        .select({
          primaryTeacherId: groups.primaryTeacherId,
          maxStudents: groups.maxStudents,
          monthlyPrice: groups.monthlyPrice,
          monthlySessionsCount: groups.monthlySessionsCount,
          calculatedSessionPrice: groups.calculatedSessionPrice,
          scheduleSlots: groups.scheduleSlots,
        })
        .from(groups)
        .where(eq(groups.id, id))
        .for('update')
        .limit(1);
      if (!lockedGroup) throw new NotFoundException('المجموعة غير موجودة');

      const requestedCapacity = groupUpdates.maxStudents;
      if (typeof requestedCapacity === 'number') {
        const [{ activeCount }] = await tx
          .select({ activeCount: count() })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.groupId, id),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
            ),
          );
        if (Number(activeCount) > requestedCapacity) {
          throw new BadRequestException(
            `لا يمكن تقليل السعة إلى ${requestedCapacity}؛ يوجد ${activeCount} اشتراكاً نشطاً في المجموعة`,
          );
        }
      }

      if (Object.keys(groupUpdates).length > 0) {
        await tx
          .update(groups)
          .set({ ...groupUpdates, updatedAt: new Date() })
          .where(eq(groups.id, id));
      }

      if (Array.isArray(groupUpdates.scheduleSlots)) {
        const removedSlots = findRemovedScheduleSlots(
          lockedGroup.scheduleSlots,
          groupUpdates.scheduleSlots as GroupScheduleSlot[],
        );
        if (removedSlots.length > 0) {
          await deleteFutureEmptySessionsForRemovedSlots(tx, {
            groupId: id,
            removedSlots,
            todayIso: getAccountingDate(),
          });
        }
      }

      const applyToAll = Boolean(pricingOptions?.applyPriceToCustomEnrollments);
      const shouldSyncPricing =
        pricingOptions?.syncEnrollmentPricing ??
        (groupUpdates.monthlyPrice !== undefined ||
          groupUpdates.monthlySessionsCount !== undefined ||
          groupUpdates.calculatedSessionPrice !== undefined ||
          applyToAll);

      if (shouldSyncPricing) {
        const enrollmentFilter = applyToAll
          ? and(
              eq(enrollments.groupId, id),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
            )
          : and(
              eq(enrollments.groupId, id),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
              eq(enrollments.hasCustomPricing, false),
            );

        if (pricingOptions?.currentYm) {
          const targetStudents = await tx
            .select({ studentId: enrollments.studentId })
            .from(enrollments)
            .where(enrollmentFilter);
          await preservePriorPaidMonthsInTx(tx, {
            groupId: id,
            studentIds: targetStudents.map((s) => s.studentId),
            beforeYearMonth: pricingOptions.currentYm,
            actorUserId: pricingOptions.actorUserId,
          });
          await preservePriorGroupPolicyInTx(tx, {
            groupId: id,
            primaryTeacherId: lockedGroup.primaryTeacherId,
            oldMonthlyPrice: Number(lockedGroup.monthlyPrice ?? 0),
            beforeYearMonth: pricingOptions.currentYm,
            ensureMonthYm: pricingOptions.freezePolicyForMonthYm,
          });
        }

        const enrollmentPriceUpdates: Record<string, unknown> = {
          updatedAt: new Date(),
          agreedMonthlyPrice: groupUpdates.monthlyPrice ?? lockedGroup.monthlyPrice,
          agreedSessionsCount: groupUpdates.monthlySessionsCount ?? lockedGroup.monthlySessionsCount,
          agreedSessionPrice:
            groupUpdates.calculatedSessionPrice ?? lockedGroup.calculatedSessionPrice,
        };
        if (applyToAll) {
          enrollmentPriceUpdates.hasCustomPricing = false;
        }
        await tx
          .update(enrollments)
          .set(enrollmentPriceUpdates)
          .where(enrollmentFilter);
      }

      if (policy) {
        const policyValues = {
          revenueSplitMethod: policy.revenueSplitMethod,
          teacherSharePerStudent: policy.teacherSharePerStudent.toFixed(2),
          centerSharePerStudent: policy.centerSharePerStudent.toFixed(2),
          teacherPercentage: (policy.teacherPercentage ?? 0).toFixed(2),
          fullMonthAbsencePolicy:
            policy.fullMonthAbsencePolicy ?? FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
          fullAbsenceFixedFee: (policy.fullAbsenceFixedFee ?? 0).toFixed(2),
          chargeExcusedAbsence: policy.chargeExcusedAbsence ?? false,
        };
        await tx
          .insert(financialPolicies)
          .values({ groupId: id, ...policyValues })
          .onConflictDoUpdate({
            target: financialPolicies.groupId,
            set: { ...policyValues, updatedAt: new Date() },
          });
      }

      if (pricingOptions?.resyncCurrentMonthPolicySplits) {
        await resyncOpenMonthPaymentSplitsInTx(tx, {
          groupId: id,
          ...pricingOptions.resyncCurrentMonthPolicySplits,
        });
      }

      if (primaryTeacherIdForSync && coTeacherIds !== undefined) {
        await tx.delete(groupTeachers).where(eq(groupTeachers.groupId, id));
        const uniqueCo = Array.from(new Set(coTeacherIds)).filter(
          (tid) => tid !== primaryTeacherIdForSync,
        );
        await tx.insert(groupTeachers).values([
          { groupId: id, teacherId: primaryTeacherIdForSync, isPrimary: true },
          ...uniqueCo.map((tid) => ({ groupId: id, teacherId: tid, isPrimary: false })),
        ]);
      } else if (primaryTeacherIdForSync) {
        await tx
          .update(groupTeachers)
          .set({ isPrimary: false })
          .where(eq(groupTeachers.groupId, id));
        await tx
          .insert(groupTeachers)
          .values({ groupId: id, teacherId: primaryTeacherIdForSync, isPrimary: true })
          .onConflictDoUpdate({
            target: [groupTeachers.groupId, groupTeachers.teacherId],
            set: { isPrimary: true },
          });
      }

      if (assistantLinks !== undefined) {
        await tx.delete(groupAssistants).where(eq(groupAssistants.groupId, id));
        if (assistantLinks.length > 0) {
          await tx.insert(groupAssistants).values(
            assistantLinks.map((a) => ({
              groupId: id,
              assistantId: a.assistantId,
              overrideCalculationMethod: a.overrideCalculationMethod ?? null,
              overrideRateValue:
                a.overrideRateValue !== undefined ? a.overrideRateValue.toFixed(2) : null,
            })),
          );
        }
      }
    });
  }

  async getDeleteImpact(groupId: string) {
    const [
      [enrAgg],
      [activeEnrAgg],
      [sessAgg],
      [completedSessAgg],
      [allocAgg],
      [payoutAgg],
      [closedOrPaidStudentRecAgg],
      [lockedTeacherDueAgg],
    ] = await Promise.all([
      this.db
        .select({ c: count() })
        .from(enrollments)
        .where(eq(enrollments.groupId, groupId)),
      this.db
        .select({ c: count() })
        .from(enrollments)
        .where(and(eq(enrollments.groupId, groupId), eq(enrollments.status, EnrollmentStatus.ACTIVE))),
      this.db.select({ c: count() }).from(sessions).where(eq(sessions.groupId, groupId)),
      this.db
        .select({ c: count() })
        .from(sessions)
        .where(and(eq(sessions.groupId, groupId), eq(sessions.status, SessionStatus.COMPLETED))),
      this.db
        .select({ c: count() })
        .from(paymentAllocations)
        .where(eq(paymentAllocations.groupId, groupId)),
      this.db
        .select({ c: count() })
        .from(teacherPayouts)
        .where(eq(teacherPayouts.groupId, groupId)),
      this.db
        .select({ c: count() })
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.groupId, groupId),
            or(
              eq(studentMonthlyRecords.isClosed, true),
              sql`CAST(${studentMonthlyRecords.totalPaid} AS numeric) > 0`,
            ),
          ),
        ),
      this.db
        .select({ c: count() })
        .from(teacherDues)
        .where(and(eq(teacherDues.groupId, groupId), eq(teacherDues.isLocked, true))),
    ]);

    const enrollmentsCount = Number(enrAgg?.c ?? 0);
    const activeEnrollmentsCount = Number(activeEnrAgg?.c ?? 0);
    const sessionsCount = Number(sessAgg?.c ?? 0);
    const completedSessionsCount = Number(completedSessAgg?.c ?? 0);
    const paymentAllocationsCount = Number(allocAgg?.c ?? 0);
    const teacherPayoutsCount = Number(payoutAgg?.c ?? 0);
    const closedOrPaidRecordsCount =
      Number(closedOrPaidStudentRecAgg?.c ?? 0) + Number(lockedTeacherDueAgg?.c ?? 0);

    const reasons: string[] = [];
    if (paymentAllocationsCount > 0) {
      reasons.push(`يوجد ${paymentAllocationsCount} إيصال/تخصيص تحصيل مرتبط بهذه المجموعة`);
    }
    if (teacherPayoutsCount > 0) {
      reasons.push(`يوجد ${teacherPayoutsCount} سند صرف للمدرس مرتبط بهذه المجموعة`);
    }
    if (closedOrPaidRecordsCount > 0) {
      reasons.push(`يوجد ${closedOrPaidRecordsCount} سجل مالي مغلق أو مدفوع لهذه المجموعة`);
    }

    return {
      enrollmentsCount,
      activeEnrollmentsCount,
      sessionsCount,
      completedSessionsCount,
      paymentAllocationsCount,
      teacherPayoutsCount,
      closedOrPaidRecordsCount,
      canHardDelete: reasons.length === 0,
      reasons,
    };
  }

  async hardDeleteGroupTx(groupId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(studentMonthBillings).where(eq(studentMonthBillings.groupId, groupId));
      await tx.delete(studentMonthlyRecords).where(eq(studentMonthlyRecords.groupId, groupId));
      await tx.delete(teacherDues).where(eq(teacherDues.groupId, groupId));
      await tx.delete(enrollments).where(eq(enrollments.groupId, groupId));
      await tx.delete(groups).where(eq(groups.id, groupId));
    });
  }

  async cancelGroupTx(groupId: string, todayIso: string): Promise<{
    cancelledEnrollmentsCount: number;
    completedPaidEnrollmentsCount: number;
    cancelledSessionsCount: number;
  }> {
    const currentYm = todayIso.slice(0, 7);
    return this.db.transaction(async (tx) => {
      await tx
        .update(groups)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(groups.id, groupId));

      const activeEnrs = await tx
        .select({ id: enrollments.id, studentId: enrollments.studentId })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.groupId, groupId),
            eq(enrollments.status, EnrollmentStatus.ACTIVE),
          ),
        );

      const paidStudentRows =
        activeEnrs.length > 0
          ? await tx
              .select({
                studentId: payments.studentId,
                paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
              })
              .from(paymentAllocations)
              .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
              .where(
                and(
                  eq(paymentAllocations.groupId, groupId),
                  gte(paymentAllocations.yearMonth, currentYm),
                  inArray(
                    payments.studentId,
                    activeEnrs.map((e) => e.studentId),
                  ),
                ),
              )
              .groupBy(payments.studentId)
          : [];

      const paidStudentIds = new Set(
        paidStudentRows
          .filter((r) => Number(r.paidSum || 0) > 0.009)
          .map((r) => r.studentId),
      );

      const unpaidEnrollmentIds = activeEnrs
        .filter((e) => !paidStudentIds.has(e.studentId))
        .map((e) => e.id);
      const paidEnrollmentIds = activeEnrs
        .filter((e) => paidStudentIds.has(e.studentId))
        .map((e) => e.id);

      const now = new Date();
      let cancelledEnrollmentsCount = 0;
      let completedPaidEnrollmentsCount = 0;

      if (unpaidEnrollmentIds.length > 0) {
        const cancelledEnrs = await tx
          .update(enrollments)
          .set({
            status: EnrollmentStatus.CANCELLED,
            endDate: todayIso,
            updatedAt: now,
          })
          .where(inArray(enrollments.id, unpaidEnrollmentIds))
          .returning({ id: enrollments.id });
        cancelledEnrollmentsCount = cancelledEnrs.length;
      }

      // Preserve current-month billing balance for students who already paid in this month
      if (paidEnrollmentIds.length > 0) {
        const completedEnrs = await tx
          .update(enrollments)
          .set({
            status: EnrollmentStatus.COMPLETED,
            endDate: todayIso,
            updatedAt: now,
          })
          .where(inArray(enrollments.id, paidEnrollmentIds))
          .returning({ id: enrollments.id });
        completedPaidEnrollmentsCount = completedEnrs.length;
      }

      const cancelledSess = await tx
        .update(sessions)
        .set({ status: SessionStatus.CANCELLED })
        .where(
          and(
            eq(sessions.groupId, groupId),
            eq(sessions.status, SessionStatus.SCHEDULED),
            gte(sessions.sessionDate, todayIso),
          ),
        )
        .returning({ id: sessions.id });

      return {
        cancelledEnrollmentsCount: cancelledEnrollmentsCount + completedPaidEnrollmentsCount,
        completedPaidEnrollmentsCount,
        cancelledSessionsCount: cancelledSess.length,
      };
    });
  }
}
