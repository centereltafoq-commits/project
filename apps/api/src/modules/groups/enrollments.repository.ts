import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, ne, or, SQL, sql } from 'drizzle-orm';
import { EnrollmentStatus, SessionStatus } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../database/database.module';
import {
  attendance,
  enrollments,
  financialPolicies,
  paymentAllocations,
  payments,
  groups,
  sessions,
  studentMonthBillings,
  studentMonthlyRecords,
  students,
  teacherDues,
} from '../../database/schemas';
import { normalizePagination } from '../../common/utils/pagination.util';
import {
  isFinanceMonthClosed,
  lockFinanceMonths,
} from '../finance/repositories/finance-month-lock.util';
import { getAccountingDate } from '../finance/utils/money.util';
import { EnrollmentQueryDto } from './dto/enrollment.dto';
import { preservePriorPaidMonthsInTx } from './enrollment-pricing-sync.helper';
import { GroupMonthActivityBundle } from './enrollments-month-summary.calculator';

@Injectable()
export class EnrollmentsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findPaginatedByGroup(groupId: string, query: EnrollmentQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [eq(enrollments.groupId, groupId)];

    if (query.status) {
      conditions.push(eq(enrollments.status, query.status));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(students.fullName, pattern),
          ilike(students.studentCode, pattern),
          ilike(students.phone, pattern),
          ilike(students.guardianPhone, pattern),
        )!,
      );
    }

    const whereClause = and(...conditions);

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: enrollments.id,
          studentId: enrollments.studentId,
          studentCode: students.studentCode,
          studentName: students.fullName,
          studentPhone: students.phone,
          guardianPhone: students.guardianPhone,
          gradeLevel: students.gradeLevel,
          groupId: enrollments.groupId,
          startDate: enrollments.startDate,
          endDate: enrollments.endDate,
          agreedMonthlyPrice: enrollments.agreedMonthlyPrice,
          agreedSessionsCount: enrollments.agreedSessionsCount,
          agreedSessionPrice: enrollments.agreedSessionPrice,
          hasCustomPricing: enrollments.hasCustomPricing,
          groupMonthlyPrice: groups.monthlyPrice,
          groupMonthlySessionsCount: groups.monthlySessionsCount,
          groupCalculatedSessionPrice: groups.calculatedSessionPrice,
          status: enrollments.status,
          notes: enrollments.notes,
          createdAt: enrollments.createdAt,
          updatedAt: enrollments.updatedAt,
        })
        .from(enrollments)
        .innerJoin(students, eq(enrollments.studentId, students.id))
        .innerJoin(groups, eq(enrollments.groupId, groups.id))
        .where(whereClause)
        .orderBy(desc(enrollments.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(enrollments)
        .innerJoin(students, eq(enrollments.studentId, students.id))
        .where(whereClause),
    ]);

    return { rows, total: Number(total), page, limit };
  }

  async findGroupMonthActivity(
    groupId: string,
    yearMonth: string,
    studentIds: string[],
  ): Promise<GroupMonthActivityBundle> {
    const uniqueStudentIds = Array.from(new Set(studentIds));
    if (uniqueStudentIds.length === 0) {
      return {
        policy: null,
        monthSessions: [],
        sessionIdsWithAttendance: new Set<string>(),
        attendanceRows: [],
        storedRecords: [],
        allocatedByStudent: new Map<string, number>(),
        explicitBillingsByStudent: new Map<string, number>(),
      };
    }

    const [policyRows, monthSessions, storedRecords, allocationRows, explicitBillingRows] = await Promise.all([
      this.db
        .select({
          fullMonthAbsencePolicy: financialPolicies.fullMonthAbsencePolicy,
          fullAbsenceFixedFee: financialPolicies.fullAbsenceFixedFee,
          chargeExcusedAbsence: financialPolicies.chargeExcusedAbsence,
        })
        .from(financialPolicies)
        .where(eq(financialPolicies.groupId, groupId))
        .limit(1),
      this.db
        .select({
          id: sessions.id,
          sessionDate: sessions.sessionDate,
          status: sessions.status,
        })
        .from(sessions)
        .where(
          and(
            eq(sessions.groupId, groupId),
            eq(sessions.yearMonth, yearMonth),
            ne(sessions.status, SessionStatus.CANCELLED),
          ),
        ),
      this.db
        .select({
          studentId: studentMonthlyRecords.studentId,
          isClosed: studentMonthlyRecords.isClosed,
          totalGroupSessions: studentMonthlyRecords.totalGroupSessions,
          eligibleSessions: studentMonthlyRecords.eligibleSessions,
          presentCount: studentMonthlyRecords.presentCount,
          absentCount: studentMonthlyRecords.absentCount,
          excusedCount: studentMonthlyRecords.excusedCount,
          sessionPriceSnapshot: studentMonthlyRecords.sessionPriceSnapshot,
          totalDue: studentMonthlyRecords.totalDue,
          totalPaid: studentMonthlyRecords.totalPaid,
        })
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.groupId, groupId),
            eq(studentMonthlyRecords.yearMonth, yearMonth),
            inArray(studentMonthlyRecords.studentId, uniqueStudentIds),
          ),
        ),
      this.db
        .select({
          studentId: payments.studentId,
          allocatedSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(
          and(
            eq(paymentAllocations.groupId, groupId),
            eq(paymentAllocations.yearMonth, yearMonth),
            inArray(payments.studentId, uniqueStudentIds),
          ),
        )
        .groupBy(payments.studentId),
      this.db
        .select({
          studentId: studentMonthBillings.studentId,
          amount: studentMonthBillings.amount,
        })
        .from(studentMonthBillings)
        .where(
          and(
            eq(studentMonthBillings.groupId, groupId),
            eq(studentMonthBillings.yearMonth, yearMonth),
            inArray(studentMonthBillings.studentId, uniqueStudentIds),
          ),
        ),
    ]);

    const sessionIds = monthSessions.map((s) => s.id);
    const [recordedSessionRows, attendanceRows] =
      sessionIds.length > 0
        ? await Promise.all([
            this.db
              .selectDistinct({ sessionId: attendance.sessionId })
              .from(attendance)
              .where(inArray(attendance.sessionId, sessionIds)),
            this.db
              .select({
                sessionId: attendance.sessionId,
                studentId: attendance.studentId,
                status: attendance.status,
              })
              .from(attendance)
              .where(
                and(
                  inArray(attendance.sessionId, sessionIds),
                  inArray(attendance.studentId, uniqueStudentIds),
                ),
              ),
          ])
        : [[], []];

    const allocatedByStudent = new Map<string, number>();
    for (const alloc of allocationRows) {
      allocatedByStudent.set(alloc.studentId, Number(alloc.allocatedSum || 0));
    }
    const explicitBillingsByStudent = new Map<string, number>();
    for (const bill of explicitBillingRows) {
      explicitBillingsByStudent.set(bill.studentId, Number(bill.amount || 0));
    }

    const policyRow = policyRows[0];
    return {
      policy: policyRow
        ? {
            fullMonthAbsencePolicy: policyRow.fullMonthAbsencePolicy,
            fullAbsenceFixedFee: Number(policyRow.fullAbsenceFixedFee || 0),
            chargeExcusedAbsence: Boolean(policyRow.chargeExcusedAbsence),
          }
        : null,
      monthSessions,
      sessionIdsWithAttendance: new Set(recordedSessionRows.map((r) => r.sessionId)),
      attendanceRows,
      storedRecords,
      allocatedByStudent,
      explicitBillingsByStudent,
    };
  }

  async findById(enrollmentId: string) {
    const [row] = await this.db
      .select()
      .from(enrollments)
      .where(eq(enrollments.id, enrollmentId))
      .limit(1);
    return row ?? null;
  }

  async findStudentExists(studentId: string) {
    const [row] = await this.db
      .select({ id: students.id })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    return !!row;
  }

  async findActiveDuplicate(groupId: string, studentId: string, excludeEnrollmentId?: string) {
    const conditions: SQL[] = [
      eq(enrollments.groupId, groupId),
      eq(enrollments.studentId, studentId),
      eq(enrollments.status, EnrollmentStatus.ACTIVE),
    ];
    if (excludeEnrollmentId) {
      conditions.push(ne(enrollments.id, excludeEnrollmentId));
    }
    const [row] = await this.db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(...conditions))
      .limit(1);
    return row ?? null;
  }

  async countActiveInGroup(groupId: string): Promise<number> {
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(enrollments)
      .where(and(eq(enrollments.groupId, groupId), eq(enrollments.status, EnrollmentStatus.ACTIVE)));
    return Number(total);
  }

  async create(data: {
    studentId: string;
    groupId: string;
    startDate: string;
    endDate: string | null;
    agreedMonthlyPrice: string;
    agreedSessionsCount: number;
    agreedSessionPrice: string;
    hasCustomPricing?: boolean;
    status: string;
    notes: string | null;
  }) {
    const [created] = await this.db.insert(enrollments).values(data).returning();
    return created;
  }

  async createActive(data: {
    studentId: string;
    groupId: string;
    startDate: string;
    endDate: string | null;
    agreedMonthlyPrice: string;
    agreedSessionsCount: number;
    agreedSessionPrice: string;
    hasCustomPricing?: boolean;
    status: string;
    notes: string | null;
  }) {
    try {
      return await this.db.transaction(async (tx) => {
        const [group] = await tx
          .select({ id: groups.id, isActive: groups.isActive, maxStudents: groups.maxStudents })
          .from(groups)
          .where(eq(groups.id, data.groupId))
          .for('update')
          .limit(1);
        if (!group) throw new NotFoundException('المجموعة غير موجودة');
        if (!group.isActive) {
          throw new BadRequestException('لا يمكن تسجيل اشتراك جديد في مجموعة متوقفة');
        }

        const [student] = await tx
          .select({ id: students.id })
          .from(students)
          .where(eq(students.id, data.studentId))
          .limit(1);
        if (!student) throw new NotFoundException('الطالب غير موجود');

        await this.assertStudentCanBeActivated(tx, data.groupId, data.studentId, group.maxStudents);
        const [created] = await tx.insert(enrollments).values(data).returning();

        // If the group has a frozen current-month price (priceEffectiveNextMonth), apply it to new non-custom enrollments in that month.
        if (!data.hasCustomPricing && data.startDate?.length >= 7) {
          const startYm = data.startDate.slice(0, 7);
          const [frozenDue] = await tx
            .select({ settlementPolicy: teacherDues.settlementPolicy })
            .from(teacherDues)
            .where(
              and(
                eq(teacherDues.groupId, data.groupId),
                eq(teacherDues.yearMonth, startYm),
                sql`COALESCE((${teacherDues.settlementPolicy}->>'frozenForMonth')::boolean, false) = true`,
              ),
            )
            .limit(1);
          const frozenPrice = frozenDue?.settlementPolicy?.frozenMonthlyPrice;
          if (typeof frozenPrice === 'number' && Number.isFinite(frozenPrice)) {
            await tx
              .insert(studentMonthBillings)
              .values({
                studentId: data.studentId,
                groupId: data.groupId,
                yearMonth: startYm,
                amount: frozenPrice.toFixed(2),
                notes: 'تطبيق سعر الشهر الحالي المثبّت قبل تفعيل السعر الجديد للشهر القادم',
              })
              .onConflictDoNothing({
                target: [
                  studentMonthBillings.studentId,
                  studentMonthBillings.groupId,
                  studentMonthBillings.yearMonth,
                ],
              });
          }
        }
        return created;
      });
    } catch (error) {
      this.rethrowActiveEnrollmentConflict(error);
      throw error;
    }
  }

  async update(
    id: string,
    updates: Partial<{
      status: string;
      startDate: string;
      endDate: string | null;
      agreedMonthlyPrice: string;
      agreedSessionsCount: number;
      agreedSessionPrice: string;
      hasCustomPricing?: boolean;
      notes: string | null;
    }>,
    pricingGuard?: {
      preservePriorPaidBeforeYm: string;
      actorUserId?: string;
    },
  ) {
    try {
      return await this.db.transaction(async (tx) => {
        const [initial] = await tx
          .select({ groupId: enrollments.groupId })
          .from(enrollments)
          .where(eq(enrollments.id, id))
          .limit(1);
        if (!initial) return null;

        const shouldActivate = updates.status === EnrollmentStatus.ACTIVE;
        let maxStudents: number | undefined;
        if (shouldActivate) {
          const [group] = await tx
            .select({ id: groups.id, maxStudents: groups.maxStudents })
            .from(groups)
            .where(eq(groups.id, initial.groupId))
            .for('update')
            .limit(1);
          if (!group) throw new NotFoundException('المجموعة غير موجودة');
          maxStudents = group.maxStudents;
        }

        const [existing] = await tx
          .select()
          .from(enrollments)
          .where(eq(enrollments.id, id))
          .for('update')
          .limit(1);
        if (!existing) return null;

        if (shouldActivate && existing.status !== EnrollmentStatus.ACTIVE) {
          await this.assertStudentCanBeActivated(
            tx,
            existing.groupId,
            existing.studentId,
            maxStudents!,
            id,
          );
        }

        const isTransitioningToWaivedExit =
          (updates.status === EnrollmentStatus.CANCELLED ||
            updates.status === EnrollmentStatus.PAUSED) &&
          existing.status !== EnrollmentStatus.CANCELLED &&
          existing.status !== EnrollmentStatus.PAUSED;

        if (isTransitioningToWaivedExit) {
          const effectiveEndDate =
            updates.endDate !== undefined ? updates.endDate : existing.endDate;
          const exitYm = (effectiveEndDate || existing.startDate).slice(0, 7);

          const openPaidRows = await tx
            .select({
              yearMonth: paymentAllocations.yearMonth,
              paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
            })
            .from(paymentAllocations)
            .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
            .leftJoin(
              studentMonthlyRecords,
              and(
                eq(studentMonthlyRecords.studentId, payments.studentId),
                eq(studentMonthlyRecords.groupId, paymentAllocations.groupId),
                eq(studentMonthlyRecords.yearMonth, paymentAllocations.yearMonth),
              ),
            )
            .where(
              and(
                eq(payments.studentId, existing.studentId),
                eq(paymentAllocations.groupId, existing.groupId),
                gte(paymentAllocations.yearMonth, exitYm),
                or(
                  isNull(studentMonthlyRecords.id),
                  eq(studentMonthlyRecords.isClosed, false),
                )!,
              ),
            )
            .groupBy(paymentAllocations.yearMonth);

          const paidMonth = openPaidRows.find((r) => Number(r.paidSum || 0) > 0.009);
          if (paidMonth) {
            const paidAmount = Math.round(Number(paidMonth.paidSum) * 100) / 100;
            throw new ConflictException(
              `لا يمكن إلغاء أو إيقاف اشتراك الطالب في شهر (${paidMonth.yearMonth}) لأنه تم تحصيل مبلغ (${paidAmount} ج.م) عنه بالفعل. إذا أردت رد المبلغ للطالب، تراجع عن إيصال الدفع أولاً؛ أو اختر حالة «منتهي / مكتمل» للاحتفاظ بتحصيل الشهر وإنهاء الاشتراك من الشهر القادم.`,
            );
          }
        }

        if (
          pricingGuard?.preservePriorPaidBeforeYm &&
          (updates.agreedMonthlyPrice !== undefined ||
            updates.agreedSessionsCount !== undefined ||
            updates.agreedSessionPrice !== undefined)
        ) {
          await preservePriorPaidMonthsInTx(tx, {
            groupId: existing.groupId,
            studentIds: [existing.studentId],
            beforeYearMonth: pricingGuard.preservePriorPaidBeforeYm,
            actorUserId: pricingGuard.actorUserId,
          });
        }

        const [updated] = await tx
          .update(enrollments)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(enrollments.id, id))
          .returning();
        return updated ?? null;
      });
    } catch (error) {
      this.rethrowActiveEnrollmentConflict(error);
      throw error;
    }
  }

  async findActiveStudentIdsByGroup(groupId: string): Promise<string[]> {
    const rows = await this.db
      .select({ studentId: enrollments.studentId })
      .from(enrollments)
      .where(and(eq(enrollments.groupId, groupId), eq(enrollments.status, EnrollmentStatus.ACTIVE)));
    return rows.map((r) => r.studentId);
  }

  async findAllByGroupForExport(
    groupId: string,
    query: { status?: string; search?: string },
  ) {
    const conditions: SQL[] = [eq(enrollments.groupId, groupId)];
    if (query.status) {
      conditions.push(eq(enrollments.status, query.status));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(students.fullName, pattern),
          ilike(students.studentCode, pattern),
          ilike(students.phone, pattern),
          ilike(students.guardianPhone, pattern),
        )!,
      );
    }

    return this.db
      .select({
        id: enrollments.id,
        studentId: enrollments.studentId,
        studentCode: students.studentCode,
        studentName: students.fullName,
        studentPhone: students.phone,
        guardianPhone: students.guardianPhone,
        gradeLevel: students.gradeLevel,
        startDate: enrollments.startDate,
        endDate: enrollments.endDate,
        agreedMonthlyPrice: enrollments.agreedMonthlyPrice,
        agreedSessionsCount: enrollments.agreedSessionsCount,
        agreedSessionPrice: enrollments.agreedSessionPrice,
        status: enrollments.status,
        notes: enrollments.notes,
      })
      .from(enrollments)
      .innerJoin(students, eq(enrollments.studentId, students.id))
      .where(and(...conditions))
      .orderBy(asc(students.fullName))
      .limit(10_000);
  }

  async findAllStudentsForEnrollmentExcel() {
    return this.db
      .select({
        id: students.id,
        studentCode: students.studentCode,
        fullName: students.fullName,
        phone: students.phone,
        guardianPhone: students.guardianPhone,
        gradeLevel: students.gradeLevel,
        status: students.status,
      })
      .from(students)
      .where(ne(students.status, 'ARCHIVED'))
      .orderBy(asc(students.fullName))
      .limit(10_000);
  }

  async createBulkWithOptionalTransfer(params: {
    groupId: string;
    rows: Array<{
      studentId: string;
      startDate: string;
      endDate: string | null;
      agreedMonthlyPrice: string;
      agreedSessionsCount: number;
      agreedSessionPrice: string;
      hasCustomPricing?: boolean;
      notes: string | null;
    }>;
    skipAlreadyEnrolled: boolean;
    sourceGroupId?: string | null;
  }): Promise<{
    created: Array<typeof enrollments.$inferSelect>;
    skippedAlreadyEnrolledCount: number;
    transferredCount: number;
  }> {
    if (params.sourceGroupId && params.sourceGroupId === params.groupId) {
      throw new BadRequestException('لا يمكن أن تكون المجموعة المنقول منها هي نفس المجموعة الهدف');
    }

    try {
      return await this.db.transaction(async (tx) => {
        // Lock involved groups in deterministic ID order to avoid deadlocks under concurrency
        const lockOrder = params.sourceGroupId
          ? [params.groupId, params.sourceGroupId].sort()
          : [params.groupId];

        let targetGroup:
          | { id: string; name: string; isActive: boolean; maxStudents: number }
          | undefined;
        let sourceGroupExists = !params.sourceGroupId;

        for (const gid of lockOrder) {
          const [grp] = await tx
            .select({
              id: groups.id,
              name: groups.name,
              isActive: groups.isActive,
              maxStudents: groups.maxStudents,
            })
            .from(groups)
            .where(eq(groups.id, gid))
            .for('update')
            .limit(1);

          if (gid === params.groupId) {
            targetGroup = grp;
          } else if (gid === params.sourceGroupId && grp) {
            sourceGroupExists = true;
          }
        }

        if (!targetGroup) {
          throw new NotFoundException('المجموعة الهدف غير موجودة');
        }
        if (!sourceGroupExists) {
          throw new NotFoundException('المجموعة المنقول منها غير موجودة');
        }
        if (!targetGroup.isActive) {
          throw new BadRequestException('لا يمكن تسجيل اشتراك جديد في مجموعة متوقفة');
        }

        const uniqueRowsByStudent = new Map<string, (typeof params.rows)[number]>();
        for (const row of params.rows) {
          if (!uniqueRowsByStudent.has(row.studentId)) {
            uniqueRowsByStudent.set(row.studentId, row);
          }
        }
        const uniqueStudentIds = Array.from(uniqueRowsByStudent.keys());
        if (uniqueStudentIds.length === 0) {
          return { created: [], skippedAlreadyEnrolledCount: 0, transferredCount: 0 };
        }

        const existingStudents = await tx
          .select({ id: students.id })
          .from(students)
          .where(inArray(students.id, uniqueStudentIds));
        const activeInTarget = await tx
          .select({ studentId: enrollments.studentId })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.groupId, params.groupId),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
            ),
          );

        if (existingStudents.length !== uniqueStudentIds.length) {
          throw new NotFoundException('بعض الطلاب المختارين غير موجودين بالنظام');
        }

        const activeSet = new Set(activeInTarget.map((e) => e.studentId));
        const toInsertRows: Array<typeof enrollments.$inferInsert> = [];
        let skippedAlreadyEnrolledCount = 0;

        for (const [studentId, row] of uniqueRowsByStudent.entries()) {
          if (activeSet.has(studentId)) {
            if (!params.skipAlreadyEnrolled) {
              throw new ConflictException('يوجد طلاب مشتركون بالفعل باشتراك نشط في هذه المجموعة');
            }
            skippedAlreadyEnrolledCount += 1;
            continue;
          }
          toInsertRows.push({
            studentId: row.studentId,
            groupId: params.groupId,
            startDate: row.startDate,
            endDate: row.endDate,
            agreedMonthlyPrice: row.agreedMonthlyPrice,
            agreedSessionsCount: row.agreedSessionsCount,
            agreedSessionPrice: row.agreedSessionPrice,
            hasCustomPricing: row.hasCustomPricing,
            status: EnrollmentStatus.ACTIVE,
            notes: row.notes,
          });
        }

        const remainingSeats = Math.max(0, targetGroup.maxStudents - activeSet.size);
        if (toInsertRows.length > remainingSeats) {
          throw new BadRequestException(
            `العدد المطلوب (${toInsertRows.length}) يتجاوز المقاعد المتاحة بالمجموعة (المتاح ${remainingSeats} من أصل ${targetGroup.maxStudents})`,
          );
        }

        if (params.sourceGroupId) {
          const fallbackDate = getAccountingDate();
          const transferYmByStudent = new Map<string, string>();
          let minTransferYm = fallbackDate.slice(0, 7);
          for (const [studentId, row] of uniqueRowsByStudent.entries()) {
            const ym = (row.startDate || fallbackDate).slice(0, 7);
            transferYmByStudent.set(studentId, ym);
            if (ym < minTransferYm) minTransferYm = ym;
          }
          const activeSourceRows = await tx
            .select({ studentId: enrollments.studentId })
            .from(enrollments)
            .where(
              and(
                eq(enrollments.groupId, params.sourceGroupId),
                inArray(enrollments.studentId, uniqueStudentIds),
                eq(enrollments.status, EnrollmentStatus.ACTIVE),
              ),
            );
          const activeSourceStudentIds = activeSourceRows.map((r) => r.studentId);
          if (activeSourceStudentIds.length > 0) {
            const openPaidRows = await tx
              .select({
                studentId: payments.studentId,
                yearMonth: paymentAllocations.yearMonth,
                paidSum: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
              })
              .from(paymentAllocations)
              .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
              .leftJoin(
                studentMonthlyRecords,
                and(
                  eq(studentMonthlyRecords.studentId, payments.studentId),
                  eq(studentMonthlyRecords.groupId, paymentAllocations.groupId),
                  eq(studentMonthlyRecords.yearMonth, paymentAllocations.yearMonth),
                ),
              )
              .where(
                and(
                  eq(paymentAllocations.groupId, params.sourceGroupId),
                  inArray(payments.studentId, activeSourceStudentIds),
                  gte(paymentAllocations.yearMonth, minTransferYm),
                  or(
                    isNull(studentMonthlyRecords.id),
                    eq(studentMonthlyRecords.isClosed, false),
                  )!,
                ),
              )
              .groupBy(payments.studentId, paymentAllocations.yearMonth);

            const paidEntry = openPaidRows.find((r) => {
              const studentTransferYm = transferYmByStudent.get(r.studentId) ?? minTransferYm;
              return r.yearMonth >= studentTransferYm && Number(r.paidSum || 0) > 0.009;
            });
            if (paidEntry) {
              const paidAmount = Math.round(Number(paidEntry.paidSum) * 100) / 100;
              throw new ConflictException(
                `لا يمكن إلغاء ونقل اشتراك بعض الطلاب من المجموعة السابقة في شهر (${paidEntry.yearMonth}) لأنه تم تحصيل مبلغ (${paidAmount} ج.م) بالفعل. استخدم النقل الفردي للحفاظ على التحصيل أو تراجع عن الإيصال أولاً.`,
              );
            }
          }
        }

        const created =
          toInsertRows.length > 0
            ? await tx.insert(enrollments).values(toInsertRows).returning()
            : [];

        let transferredCount = 0;
        if (params.sourceGroupId) {
          const transferStudentIds = uniqueStudentIds;
          const transferDate =
            params.rows[0]?.startDate ?? getAccountingDate();
          const cancelled = await tx
            .update(enrollments)
            .set({
              status: EnrollmentStatus.CANCELLED,
              endDate: transferDate,
              notes: sql`CASE WHEN COALESCE(${enrollments.notes}, '') = '' THEN ${`تم النقل إلى: ${targetGroup.name}`} ELSE ${enrollments.notes} || E'\n' || ${`تم النقل إلى: ${targetGroup.name}`} END`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(enrollments.groupId, params.sourceGroupId),
                inArray(enrollments.studentId, transferStudentIds),
                eq(enrollments.status, EnrollmentStatus.ACTIVE),
              ),
            )
            .returning({ id: enrollments.id });
          transferredCount = cancelled.length;
        }

        return { created, skippedAlreadyEnrolledCount, transferredCount };
      });
    } catch (error) {
      this.rethrowActiveEnrollmentConflict(error);
      throw error;
    }
  }

  async transferEnrollmentTx(params: {
    enrollmentId: string;
    sourceGroupId: string;
    targetGroupId: string;
    effectiveYearMonth: string;
    billingMode: 'NEXT_MONTH' | 'CURRENT_MONTH_WAIVE_OLD' | 'CURRENT_MONTH_WAIVE_NEW';
    notes?: string;
    actorUserId: string;
  }) {
    const [effYear, effMonth] = params.effectiveYearMonth.split('-').map(Number);
    const prevDate = new Date(effYear!, effMonth! - 1, 0);
    const prevMonthLastDay = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;
    const currLastDayNum = new Date(effYear!, effMonth!, 0).getDate();
    const currMonthLastDay = `${params.effectiveYearMonth}-${String(currLastDayNum).padStart(2, '0')}`;
    const currMonthFirstDay = `${params.effectiveYearMonth}-01`;

    try {
      return await this.db.transaction(async (tx) => {
        await lockFinanceMonths(tx, [params.effectiveYearMonth]);
        if (await isFinanceMonthClosed(tx, params.effectiveYearMonth)) {
          throw new ConflictException(
            `الشهر المالي (${params.effectiveYearMonth}) مغلق نهائياً ولا يمكن تنفيذ نقل اشتراك عليه`,
          );
        }

        const [sourceEnr] = await tx
          .select()
          .from(enrollments)
          .where(eq(enrollments.id, params.enrollmentId))
          .for('update')
          .limit(1);

        if (!sourceEnr || sourceEnr.groupId !== params.sourceGroupId) {
          throw new NotFoundException('الاشتراك غير موجود في هذه المجموعة');
        }
        if (sourceEnr.status !== EnrollmentStatus.ACTIVE) {
          throw new BadRequestException('لا يمكن نقل اشتراك غير نشط');
        }

        const [targetGroup] = await tx
          .select({
            id: groups.id,
            name: groups.name,
            isActive: groups.isActive,
            maxStudents: groups.maxStudents,
            monthlyPrice: groups.monthlyPrice,
            monthlySessionsCount: groups.monthlySessionsCount,
            calculatedSessionPrice: groups.calculatedSessionPrice,
          })
          .from(groups)
          .where(eq(groups.id, params.targetGroupId))
          .for('update')
          .limit(1);

        if (!targetGroup) {
          throw new NotFoundException('المجموعة الجديدة غير موجودة');
        }
        if (!targetGroup.isActive) {
          throw new BadRequestException('لا يمكن النقل إلى مجموعة متوقفة');
        }

        const [alreadyInTarget] = await tx
          .select({ id: enrollments.id })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.studentId, sourceEnr.studentId),
              eq(enrollments.groupId, params.targetGroupId),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
            ),
          )
          .limit(1);

        if (alreadyInTarget) {
          throw new ConflictException('الطالب مسجل بالفعل ونشط في المجموعة الجديدة');
        }

        const [{ activeCount }] = await tx
          .select({ activeCount: count() })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.groupId, params.targetGroupId),
              eq(enrollments.status, EnrollmentStatus.ACTIVE),
            ),
          );

        if (Number(activeCount) >= targetGroup.maxStudents) {
          throw new BadRequestException(
            `المجموعة الجديدة (${targetGroup.name}) مكتملة السعة (${activeCount}/${targetGroup.maxStudents})`,
          );
        }

        if (params.billingMode === 'CURRENT_MONTH_WAIVE_OLD') {
          const [existingPaidRec] = await tx
            .select({ totalPaid: studentMonthlyRecords.totalPaid })
            .from(studentMonthlyRecords)
            .where(
              and(
                eq(studentMonthlyRecords.studentId, sourceEnr.studentId),
                eq(studentMonthlyRecords.groupId, params.sourceGroupId),
                eq(studentMonthlyRecords.yearMonth, params.effectiveYearMonth),
              ),
            )
            .limit(1);

          const paidAmount = Number(existingPaidRec?.totalPaid ?? 0);
          if (paidAmount > 0.009) {
            throw new BadRequestException(
              `الطالب دفع بالفعل مبلغ ${paidAmount} ج.م في المجموعة القديمة عن شهر ${params.effectiveYearMonth}. اختر خيار «الطالب دفع في القديمة بالفعل (إعفاء الجديدة هذا الشهر)» حتى لا تضيع دفعته.`,
            );
          }
        }

        const isSameMonthWaiveOld =
          params.billingMode !== 'CURRENT_MONTH_WAIVE_NEW' &&
          prevMonthLastDay < sourceEnr.startDate;
        const sourceEndDate =
          params.billingMode === 'CURRENT_MONTH_WAIVE_NEW'
            ? currMonthLastDay
            : isSameMonthWaiveOld
              ? sourceEnr.startDate
              : prevMonthLastDay;
        const sourceStatus = isSameMonthWaiveOld
          ? EnrollmentStatus.CANCELLED
          : EnrollmentStatus.COMPLETED;

        const transferNoteSuffix = `تم النقل إلى: ${targetGroup.name} (${params.effectiveYearMonth})${params.notes ? ` — ${params.notes}` : ''}`;

        const [updatedSource] = await tx
          .update(enrollments)
          .set({
            status: sourceStatus,
            endDate: sourceEndDate,
            notes: sourceEnr.notes ? `${sourceEnr.notes}\n${transferNoteSuffix}` : transferNoteSuffix,
            updatedAt: new Date(),
          })
          .where(eq(enrollments.id, sourceEnr.id))
          .returning();

        const [createdTarget] = await tx
          .insert(enrollments)
          .values({
            studentId: sourceEnr.studentId,
            groupId: targetGroup.id,
            startDate: currMonthFirstDay,
            endDate: null,
            agreedMonthlyPrice: targetGroup.monthlyPrice,
            agreedSessionsCount: targetGroup.monthlySessionsCount,
            agreedSessionPrice: targetGroup.calculatedSessionPrice,
            status: EnrollmentStatus.ACTIVE,
            notes: params.notes
              ? `منقول من مجموعة سابقة — ${params.notes}`
              : 'منقول من مجموعة سابقة',
          })
          .returning();

        if (params.billingMode === 'CURRENT_MONTH_WAIVE_OLD') {
          await tx
            .insert(studentMonthBillings)
            .values({
              studentId: sourceEnr.studentId,
              groupId: params.sourceGroupId,
              yearMonth: params.effectiveYearMonth,
              amount: '0.00',
              notes: `إعفاء تلقائي بسبب نقل الطالب إلى ${targetGroup.name}`,
              createdByUserId: params.actorUserId,
            })
            .onConflictDoUpdate({
              target: [
                studentMonthBillings.studentId,
                studentMonthBillings.groupId,
                studentMonthBillings.yearMonth,
              ],
              set: {
                amount: '0.00',
                notes: `إعفاء تلقائي بسبب نقل الطالب إلى ${targetGroup.name}`,
                createdByUserId: params.actorUserId,
              },
            });
        } else if (params.billingMode === 'CURRENT_MONTH_WAIVE_NEW') {
          await tx
            .insert(studentMonthBillings)
            .values({
              studentId: sourceEnr.studentId,
              groupId: targetGroup.id,
              yearMonth: params.effectiveYearMonth,
              amount: '0.00',
              notes: 'إعفاء تلقائي في المجموعة الجديدة لأن الطالب سدد الشهر في المجموعة القديمة',
              createdByUserId: params.actorUserId,
            })
            .onConflictDoUpdate({
              target: [
                studentMonthBillings.studentId,
                studentMonthBillings.groupId,
                studentMonthBillings.yearMonth,
              ],
              set: {
                amount: '0.00',
                notes: 'إعفاء تلقائي في المجموعة الجديدة لأن الطالب سدد الشهر في المجموعة القديمة',
                createdByUserId: params.actorUserId,
              },
            });
        }

        return {
          studentId: sourceEnr.studentId,
          sourceEnrollment: updatedSource,
          targetEnrollment: createdTarget,
          targetGroupName: targetGroup.name,
          sourceEndDate,
          targetStartDate: currMonthFirstDay,
        };
      });
    } catch (error) {
      this.rethrowActiveEnrollmentConflict(error);
      throw error;
    }
  }

  async getDeleteImpact(studentId: string, groupId: string) {
    const [[paymentRow], [closedRow], [attendanceRow]] = await Promise.all([
      this.db
        .select({ total: count() })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(
          and(
            eq(payments.studentId, studentId),
            eq(paymentAllocations.groupId, groupId),
          ),
        ),
      this.db
        .select({ total: count() })
        .from(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.studentId, studentId),
            eq(studentMonthlyRecords.groupId, groupId),
            eq(studentMonthlyRecords.isClosed, true),
          ),
        ),
      this.db
        .select({ total: count() })
        .from(attendance)
        .innerJoin(sessions, eq(attendance.sessionId, sessions.id))
        .where(
          and(
            eq(attendance.studentId, studentId),
            eq(sessions.groupId, groupId),
          ),
        ),
    ]);

    const paymentAllocationsCount = Number(paymentRow?.total ?? 0);
    const closedRecordsCount = Number(closedRow?.total ?? 0);
    const attendanceCount = Number(attendanceRow?.total ?? 0);

    const reasons: string[] = [];
    if (paymentAllocationsCount > 0) {
      reasons.push(`مدفوعات مسجلة (${paymentAllocationsCount})`);
    }
    if (closedRecordsCount > 0) {
      reasons.push(`شهور مالية مغلقة (${closedRecordsCount})`);
    }
    if (attendanceCount > 0) {
      reasons.push(`سجلات حضور (${attendanceCount})`);
    }

    return {
      canHardDelete: reasons.length === 0,
      paymentAllocationsCount,
      closedRecordsCount,
      attendanceCount,
      reasons,
    };
  }

  async hardDeleteEnrollmentTx(enrollmentId: string, studentId: string, groupId: string) {
    return this.db.transaction(async (tx) => {
      await tx
        .delete(studentMonthlyRecords)
        .where(
          and(
            eq(studentMonthlyRecords.studentId, studentId),
            eq(studentMonthlyRecords.groupId, groupId),
            eq(studentMonthlyRecords.isClosed, false),
          ),
        );

      await tx
        .delete(studentMonthBillings)
        .where(
          and(
            eq(studentMonthBillings.studentId, studentId),
            eq(studentMonthBillings.groupId, groupId),
          ),
        );

      const [deleted] = await tx
        .delete(enrollments)
        .where(eq(enrollments.id, enrollmentId))
        .returning();

      return deleted ?? null;
    });
  }

  private async assertStudentCanBeActivated(
    tx: Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0],
    groupId: string,
    studentId: string,
    maxStudents: number,
    excludeEnrollmentId?: string,
  ): Promise<void> {
    const duplicateConditions = [
      eq(enrollments.groupId, groupId),
      eq(enrollments.studentId, studentId),
      eq(enrollments.status, EnrollmentStatus.ACTIVE),
    ];
    if (excludeEnrollmentId) duplicateConditions.push(ne(enrollments.id, excludeEnrollmentId));

    const [duplicate] = await tx
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(...duplicateConditions))
      .limit(1);
    if (duplicate) {
      throw new ConflictException('الطالب مشترك بالفعل باشتراك نشط في هذه المجموعة');
    }

    const [{ total }] = await tx
      .select({ total: count() })
      .from(enrollments)
      .where(and(eq(enrollments.groupId, groupId), eq(enrollments.status, EnrollmentStatus.ACTIVE)));
    if (Number(total) >= maxStudents) {
      throw new BadRequestException(`اكتملت السعة القصوى للمجموعة (${maxStudents} طالباً)`);
    }
  }

  private rethrowActiveEnrollmentConflict(error: unknown): void {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      'constraint' in error &&
      error.constraint === 'uq_enrollments_group_student_active'
    ) {
      throw new ConflictException('الطالب مشترك بالفعل باشتراك نشط في هذه المجموعة');
    }
  }
}
