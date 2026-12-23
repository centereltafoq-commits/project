import { ConflictException } from '@nestjs/common';
import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DrizzleDatabase } from '../../database/database.module';
import {
  groupMonthlyPricings,
  paymentAllocations,
  payments,
  studentMonthlyRecords,
  systemSettings,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
  teachers,
  TeacherSettlementPolicy,
} from '../../database/schemas';
import {
  calculateReceiptTeacherShare,
  resolveEffectiveCenterShare,
} from '../finance/repositories/payment-staff-allocation.util';
import { lockFinanceMonths } from '../finance/repositories/finance-month-lock.util';
import { parseMoney, roundMoney, toMoneyString } from '../finance/utils/money.util';

type DbTransaction = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

export interface ResyncOpenMonthPaymentSplitsParams {
  groupId: string;
  yearMonth: string;
  primaryTeacherId: string;
  monthlyPrice: number;
  policy: {
    revenueSplitMethod: string;
    teacherSharePerStudent: number;
    centerSharePerStudent: number;
    teacherPercentage?: number | null;
  };
}

export interface ResyncOpenMonthPaymentSplitsResult {
  updatedAllocationsCount: number;
}

/**
 * Recomputes teacher/center split amounts on open payment allocations for a single
 * group and open month using the updated financial policy, guarding closed months
 * and verifying no teacher has already been paid out more than their revised dues.
 */
export async function resyncOpenMonthPaymentSplitsInTx(
  tx: DbTransaction,
  params: ResyncOpenMonthPaymentSplitsParams,
): Promise<ResyncOpenMonthPaymentSplitsResult> {
  const { groupId, yearMonth, primaryTeacherId, monthlyPrice, policy } = params;

  await lockFinanceMonths(tx, [yearMonth]);

  const [closedStudentRecord] = await tx
    .select({ id: studentMonthlyRecords.id })
    .from(studentMonthlyRecords)
    .where(
      and(
        eq(studentMonthlyRecords.groupId, groupId),
        eq(studentMonthlyRecords.yearMonth, yearMonth),
        eq(studentMonthlyRecords.isClosed, true),
      ),
    )
    .limit(1);

  const [lockedDue] = await tx
    .select({ id: teacherDues.id })
    .from(teacherDues)
    .where(
      and(
        eq(teacherDues.groupId, groupId),
        eq(teacherDues.yearMonth, yearMonth),
        eq(teacherDues.isLocked, true),
      ),
    )
    .limit(1);

  if (closedStudentRecord || lockedDue) {
    throw new ConflictException(
      `لا يمكن إعادة توزيع إيصالات شهر (${yearMonth}) لأنه مغلق مالياً؛ سيُطبق التعديل على الشهور المفتوحة فقط`,
    );
  }

  const [settingsRow] = await tx
    .select({ priority: systemSettings.partialPaymentSplitPriority })
    .from(systemSettings)
    .where(eq(systemSettings.id, 'default'))
    .limit(1);

  const teacherShare = roundMoney(Math.max(0, policy.teacherSharePerStudent));
  const centerShare = resolveEffectiveCenterShare(
    policy.centerSharePerStudent,
    teacherShare,
    monthlyPrice,
  );
  const teacherPercentage = roundMoney(Math.max(0, policy.teacherPercentage ?? 0));
  const effectivePolicy: TeacherSettlementPolicy = {
    revenueSplitMethod: policy.revenueSplitMethod,
    teacherShare,
    centerShare,
    teacherPercentage,
    partialPaymentSplitPriority:
      settingsRow?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST,
  };

  const now = new Date();

  // Keep any month-specific pricing snapshot for this open month aligned with the new split
  await tx
    .update(groupMonthlyPricings)
    .set({
      revenueSplitMethod: effectivePolicy.revenueSplitMethod,
      teacherSharePerStudent: toMoneyString(effectivePolicy.teacherShare),
      centerSharePerStudent: toMoneyString(effectivePolicy.centerShare),
      teacherPercentage: toMoneyString(effectivePolicy.teacherPercentage),
      updatedAt: now,
    })
    .where(
      and(
        eq(groupMonthlyPricings.groupId, groupId),
        eq(groupMonthlyPricings.yearMonth, yearMonth),
      ),
    );

  // Unfreeze any frozen open-month policy snapshot on teacher_dues so recalculation applies the new policy
  const openGroupDues = await tx
    .select({
      id: teacherDues.id,
      teacherId: teacherDues.teacherId,
      executedSessionsCount: teacherDues.executedSessionsCount,
      teacherAmount: teacherDues.teacherAmount,
      settlementPolicy: teacherDues.settlementPolicy,
    })
    .from(teacherDues)
    .where(
      and(
        eq(teacherDues.groupId, groupId),
        eq(teacherDues.yearMonth, yearMonth),
        eq(teacherDues.isLocked, false),
      ),
    );

  for (const due of openGroupDues) {
    if (due.settlementPolicy?.frozenForMonth) {
      await tx
        .update(teacherDues)
        .set({
          settlementPolicy: {
            ...effectivePolicy,
            isPrimaryTeacher: due.teacherId === primaryTeacherId,
          },
          updatedAt: now,
        })
        .where(eq(teacherDues.id, due.id));
    }
  }

  const allocRows = await tx
    .select({
      id: paymentAllocations.id,
      paymentId: paymentAllocations.paymentId,
      studentId: payments.studentId,
      reversesPaymentId: payments.reversesPaymentId,
      teacherId: paymentAllocations.teacherId,
      allocatedAmount: paymentAllocations.allocatedAmount,
      teacherAmount: paymentAllocations.teacherAmount,
      sessionRate: paymentAllocations.sessionRate,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        eq(paymentAllocations.groupId, groupId),
        eq(paymentAllocations.yearMonth, yearMonth),
        eq(paymentAllocations.isClosedAdjustment, false),
      ),
    )
    .orderBy(
      asc(payments.createdAt),
      asc(paymentAllocations.createdAt),
      asc(paymentAllocations.id),
    );

  if (allocRows.length === 0) {
    return { updatedAllocationsCount: 0 };
  }

  const reversedOriginalIds = new Set(
    allocRows
      .map((row) => row.reversesPaymentId)
      .filter((id): id is string => Boolean(id)),
  );
  const originalByPaymentId = new Map<
    string,
    { teacherId: string; teacherAmount: string | null; sessionRate: string | null }
  >();
  for (const row of allocRows) {
    if (reversedOriginalIds.has(row.paymentId)) {
      originalByPaymentId.set(row.paymentId, {
        teacherId: row.teacherId ?? primaryTeacherId,
        teacherAmount: row.teacherAmount,
        sessionRate: row.sessionRate,
      });
    }
  }

  const isPerSession =
    effectivePolicy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION;
  const runningByStudent = new Map<string, { teacher: number; center: number }>();
  const projectedByTeacher = new Map<
    string,
    { gross: number; fixedTeacher: number; sessionRate: number }
  >();
  const plannedUpdates: Array<{
    id: string;
    teacherId: string;
    teacherAmount: string | null;
    sessionRate: string | null;
    changed: boolean;
  }> = [];

  for (const row of allocRows) {
    const effectiveTeacherId = row.teacherId ?? primaryTeacherId;

    // Reversed originals keep their recorded values; their reversals cancel them to exact 0.00
    if (reversedOriginalIds.has(row.paymentId)) {
      plannedUpdates.push({
        id: row.id,
        teacherId: effectiveTeacherId,
        teacherAmount: row.teacherAmount,
        sessionRate: row.sessionRate,
        changed: row.teacherId !== effectiveTeacherId,
      });
      continue;
    }

    if (row.reversesPaymentId) {
      const orig = originalByPaymentId.get(row.reversesPaymentId);
      const exactNegTeacher =
        orig?.teacherAmount !== null && orig?.teacherAmount !== undefined
          ? toMoneyString(-parseMoney(orig.teacherAmount))
          : row.teacherAmount;
      const exactSessionRate = orig ? orig.sessionRate : row.sessionRate;
      const reversalTeacherId = orig?.teacherId ?? effectiveTeacherId;
      plannedUpdates.push({
        id: row.id,
        teacherId: reversalTeacherId,
        teacherAmount: exactNegTeacher,
        sessionRate: exactSessionRate,
        changed:
          row.teacherId !== reversalTeacherId ||
          row.teacherAmount !== exactNegTeacher ||
          row.sessionRate !== exactSessionRate,
      });
      continue;
    }

    const amount = parseMoney(row.allocatedAmount);
    const teacherStats = projectedByTeacher.get(effectiveTeacherId) ?? {
      gross: 0,
      fixedTeacher: 0,
      sessionRate: 0,
    };

    if (isPerSession) {
      const nextSessionRate = toMoneyString(effectivePolicy.teacherShare);
      teacherStats.gross = roundMoney(teacherStats.gross + amount);
      teacherStats.sessionRate = Math.max(
        teacherStats.sessionRate,
        effectivePolicy.teacherShare,
      );
      projectedByTeacher.set(effectiveTeacherId, teacherStats);

      plannedUpdates.push({
        id: row.id,
        teacherId: effectiveTeacherId,
        teacherAmount: null,
        sessionRate: nextSessionRate,
        changed:
          row.teacherId !== effectiveTeacherId ||
          row.teacherAmount !== null ||
          row.sessionRate !== nextSessionRate,
      });
    } else {
      const prev = runningByStudent.get(row.studentId) ?? { teacher: 0, center: 0 };
      const newTeacher = calculateReceiptTeacherShare(amount, prev, effectivePolicy);
      const newCenter = roundMoney(amount - newTeacher);
      runningByStudent.set(row.studentId, {
        teacher: roundMoney(prev.teacher + newTeacher),
        center: roundMoney(prev.center + newCenter),
      });

      teacherStats.gross = roundMoney(teacherStats.gross + amount);
      teacherStats.fixedTeacher = roundMoney(teacherStats.fixedTeacher + newTeacher);
      projectedByTeacher.set(effectiveTeacherId, teacherStats);

      const nextTeacherAmount = toMoneyString(newTeacher);
      plannedUpdates.push({
        id: row.id,
        teacherId: effectiveTeacherId,
        teacherAmount: nextTeacherAmount,
        sessionRate: null,
        changed:
          row.teacherId !== effectiveTeacherId ||
          row.teacherAmount !== nextTeacherAmount ||
          row.sessionRate !== null,
      });
    }
  }

  // Guard: ensure no teacher has already been paid out more than their revised dues
  const affectedTeacherIds = Array.from(
    new Set([primaryTeacherId, ...plannedUpdates.map((u) => u.teacherId)]),
  );
  const payoutRows = await tx
    .select({
      teacherId: teacherPayouts.teacherId,
      groupId: teacherPayouts.groupId,
      amount: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)`,
    })
    .from(teacherPayouts)
    .where(
      and(
        eq(teacherPayouts.yearMonth, yearMonth),
        inArray(teacherPayouts.teacherId, affectedTeacherIds),
      ),
    )
    .groupBy(teacherPayouts.teacherId, teacherPayouts.groupId);

  const paidOutTotalByTeacher = new Map<string, number>();
  const paidOutGroupByTeacher = new Map<string, number>();
  for (const p of payoutRows) {
    const amt = parseMoney(p.amount);
    paidOutTotalByTeacher.set(
      p.teacherId,
      roundMoney((paidOutTotalByTeacher.get(p.teacherId) ?? 0) + amt),
    );
    if (p.groupId === groupId) {
      paidOutGroupByTeacher.set(
        p.teacherId,
        roundMoney((paidOutGroupByTeacher.get(p.teacherId) ?? 0) + amt),
      );
    }
  }

  const paidTeacherIds = Array.from(paidOutTotalByTeacher.entries())
    .filter(([, total]) => total > 0.009)
    .map(([tid]) => tid);

  if (paidTeacherIds.length > 0) {
    const monthlyRows = await tx
      .select({
        teacherId: teacherMonthlyRecords.teacherId,
        totalDues: teacherMonthlyRecords.totalDues,
        isClosed: teacherMonthlyRecords.isClosed,
      })
      .from(teacherMonthlyRecords)
      .where(
        and(
          eq(teacherMonthlyRecords.yearMonth, yearMonth),
          inArray(teacherMonthlyRecords.teacherId, paidTeacherIds),
        ),
      );
    const teacherNameRows = await tx
      .select({ id: teachers.id, fullName: teachers.fullName })
      .from(teachers)
      .where(inArray(teachers.id, paidTeacherIds));

    const monthlyByTeacher = new Map(monthlyRows.map((m) => [m.teacherId, m]));
    const nameByTeacher = new Map(teacherNameRows.map((t) => [t.id, t.fullName]));
    const openDueByTeacher = new Map(openGroupDues.map((d) => [d.teacherId, d]));

    for (const teacherId of paidTeacherIds) {
      const existingDue = openDueByTeacher.get(teacherId);
      const stats = projectedByTeacher.get(teacherId) ?? {
        gross: 0,
        fixedTeacher: 0,
        sessionRate: 0,
      };
      const projectedGroupTeacher = isPerSession
        ? roundMoney(
            Math.max(
              0,
              Math.min(
                stats.gross,
                (existingDue?.executedSessionsCount ?? 0) * stats.sessionRate,
              ),
            ),
          )
        : roundMoney(Math.max(0, Math.min(stats.gross, stats.fixedTeacher)));

      const teacherName = nameByTeacher.get(teacherId) ?? 'المدرس';
      const groupPaidOut = paidOutGroupByTeacher.get(teacherId) ?? 0;
      if (groupPaidOut > 0.009 && projectedGroupTeacher < groupPaidOut - 0.009) {
        throw new ConflictException(
          `لا يمكن تطبيق التقسيمة الجديدة على إيصالات شهر ${yearMonth} لأنه تم صرف (${groupPaidOut} ج.م) للمدرس (${teacherName}) على هذه المجموعة، والمستحق الجديد (${projectedGroupTeacher} ج.م) أقل مما تم صرفه بالفعل. يرجى مراجعة أو عكس صرفية المدرس أولاً.`,
        );
      }

      const monthly = monthlyByTeacher.get(teacherId);
      if (monthly?.isClosed) continue;
      const totalPaidOut = paidOutTotalByTeacher.get(teacherId) ?? 0;
      const oldGroupTeacher = parseMoney(existingDue?.teacherAmount);
      const currentTotalDues = parseMoney(monthly?.totalDues);
      const projectedTotalDues = roundMoney(
        Math.max(0, currentTotalDues + (projectedGroupTeacher - oldGroupTeacher)),
      );
      if (totalPaidOut > 0.009 && projectedTotalDues < totalPaidOut - 0.009) {
        throw new ConflictException(
          `لا يمكن تطبيق التقسيمة الجديدة على إيصالات شهر ${yearMonth} لأنه تم صرف (${totalPaidOut} ج.م) للمدرس (${teacherName})، وبعد التعديل ستنخفض إجمالي مستحقاته إلى (${projectedTotalDues} ج.م). يرجى مراجعة أو عكس صرفية المدرس أولاً.`,
        );
      }
    }
  }

  let updatedAllocationsCount = 0;
  for (const update of plannedUpdates) {
    if (!update.changed) continue;
    await tx
      .update(paymentAllocations)
      .set({
        teacherId: update.teacherId,
        teacherAmount: update.teacherAmount,
        sessionRate: update.sessionRate,
      })
      .where(eq(paymentAllocations.id, update.id));
    updatedAllocationsCount += 1;
  }

  return { updatedAllocationsCount };
}
