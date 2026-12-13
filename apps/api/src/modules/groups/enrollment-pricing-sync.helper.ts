import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import {
  financialPolicies,
  studentMonthBillings,
  studentMonthlyRecords,
  systemSettings,
  teacherDues,
  TeacherSettlementPolicy,
} from '../../database/schemas';
import { DrizzleDatabase } from '../../database/database.module';
import { parseMoney, roundMoney } from '../finance/utils/money.util';

type DbTransaction = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

export function hasCustomPricingMismatch(params: {
  agreedMonthlyPrice: number;
  agreedSessionsCount: number;
  agreedSessionPrice?: number;
  groupMonthlyPrice: number;
  groupSessionsCount: number;
  groupCalculatedSessionPrice?: number;
}): boolean {
  const {
    agreedMonthlyPrice,
    agreedSessionsCount,
    agreedSessionPrice,
    groupMonthlyPrice,
    groupSessionsCount,
    groupCalculatedSessionPrice,
  } = params;

  if (Math.abs(Math.round(agreedMonthlyPrice * 100) - Math.round(groupMonthlyPrice * 100)) > 1) {
    return true;
  }
  if (Math.trunc(agreedSessionsCount) !== Math.trunc(groupSessionsCount)) {
    return true;
  }
  if (agreedSessionPrice !== undefined) {
    const expectedSessionPrice =
      groupCalculatedSessionPrice !== undefined && Number.isFinite(groupCalculatedSessionPrice)
        ? groupCalculatedSessionPrice
        : groupMonthlyPrice / Math.max(1, groupSessionsCount);
    if (Math.abs(Math.round(agreedSessionPrice * 100) - Math.round(expectedSessionPrice * 100)) > 1) {
      return true;
    }
  }
  return false;
}

/**
 * Snapshots any open prior month (`yearMonth < beforeYearMonth`) that has billed
 * dues or collected payments (`totalDue > 0` or `totalPaid > 0`) into
 * `student_month_billings` using its current `totalDue` before updating
 * enrollment prices, preventing retroactive price changes on both paid and unpaid months.
 */
export async function preservePriorPaidMonthsInTx(
  tx: DbTransaction,
  params: {
    groupId: string;
    studentIds: string[];
    beforeYearMonth: string;
    actorUserId?: string;
    notes?: string;
  },
): Promise<number> {
  const uniqueIds = Array.from(new Set(params.studentIds)).filter(Boolean);
  if (uniqueIds.length === 0 || !params.beforeYearMonth) {
    return 0;
  }

  const priorBilledRows = await tx
    .select({
      studentId: studentMonthlyRecords.studentId,
      groupId: studentMonthlyRecords.groupId,
      yearMonth: studentMonthlyRecords.yearMonth,
      totalDue: studentMonthlyRecords.totalDue,
    })
    .from(studentMonthlyRecords)
    .where(
      and(
        eq(studentMonthlyRecords.groupId, params.groupId),
        inArray(studentMonthlyRecords.studentId, uniqueIds),
        lt(studentMonthlyRecords.yearMonth, params.beforeYearMonth),
        eq(studentMonthlyRecords.isClosed, false),
        sql`(CAST(${studentMonthlyRecords.totalDue} AS numeric) > 0 OR CAST(${studentMonthlyRecords.totalPaid} AS numeric) > 0)`,
      ),
    );

  if (priorBilledRows.length === 0) {
    return 0;
  }

  await tx
    .insert(studentMonthBillings)
    .values(
      priorBilledRows.map((r) => ({
        studentId: r.studentId,
        groupId: r.groupId,
        yearMonth: r.yearMonth,
        amount: r.totalDue,
        notes:
          params.notes ??
          'تثبيت مستحق الشهر السابق تلقائياً قبل تعديل سعر الاشتراك',
        createdByUserId: params.actorUserId ?? null,
      })),
    )
    .onConflictDoNothing({
      target: [
        studentMonthBillings.studentId,
        studentMonthBillings.groupId,
        studentMonthBillings.yearMonth,
      ],
    });

  return priorBilledRows.length;
}

/**
 * Freezes the group's existing teacher/center split policy and monthly price onto
 * open `teacher_dues` rows strictly before `beforeYearMonth` (including ensuring a
 * frozen row exists for `ensureMonthYm`, e.g. the current month when
 * `priceEffectiveNextMonth` is enabled), so payments and late enrollments in the
 * current month continue using the pre-change split and monthly price.
 */
export async function preservePriorGroupPolicyInTx(
  tx: DbTransaction,
  params: {
    groupId: string;
    primaryTeacherId: string;
    oldMonthlyPrice: number;
    beforeYearMonth: string;
    ensureMonthYm?: string;
  },
): Promise<void> {
  const { groupId, primaryTeacherId, oldMonthlyPrice, beforeYearMonth, ensureMonthYm } = params;
  if (!beforeYearMonth) return;

  const [existingPol] = await tx
    .select()
    .from(financialPolicies)
    .where(eq(financialPolicies.groupId, groupId))
    .limit(1);
  const [settings] = await tx
    .select({ priority: systemSettings.partialPaymentSplitPriority })
    .from(systemSettings)
    .where(eq(systemSettings.id, 'default'))
    .limit(1);

  const teacherShare = parseMoney(existingPol?.teacherSharePerStudent);
  const rawCenter = parseMoney(existingPol?.centerSharePerStudent);
  const cleanMonthlyPrice = roundMoney(Math.max(0, oldMonthlyPrice));
  const effectiveCenterShare =
    rawCenter > 0
      ? rawCenter
      : cleanMonthlyPrice > 0
        ? roundMoney(Math.max(0, cleanMonthlyPrice - teacherShare))
        : 0;

  const frozenPolicy: TeacherSettlementPolicy = {
    revenueSplitMethod:
      existingPol?.revenueSplitMethod ?? GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
    teacherShare,
    centerShare: effectiveCenterShare,
    teacherPercentage: parseMoney(existingPol?.teacherPercentage),
    partialPaymentSplitPriority:
      settings?.priority ?? PartialPaymentSplitPriority.CENTER_FIRST,
    isPrimaryTeacher: true,
    frozenForMonth: true,
    frozenMonthlyPrice: cleanMonthlyPrice,
  };

  // Freeze any existing open teacher_dues strictly before beforeYearMonth that aren't already frozen
  const openPriorDues = await tx
    .select({
      id: teacherDues.id,
      teacherId: teacherDues.teacherId,
      yearMonth: teacherDues.yearMonth,
      settlementPolicy: teacherDues.settlementPolicy,
    })
    .from(teacherDues)
    .where(
      and(
        eq(teacherDues.groupId, groupId),
        lt(teacherDues.yearMonth, beforeYearMonth),
        eq(teacherDues.isLocked, false),
      ),
    );

  const now = new Date();
  let ensuredRowExists = false;
  for (const row of openPriorDues) {
    if (ensureMonthYm && row.yearMonth === ensureMonthYm && row.teacherId === primaryTeacherId) {
      ensuredRowExists = true;
    }
    if (row.settlementPolicy?.frozenForMonth) {
      continue;
    }
    const basePol = row.settlementPolicy ?? frozenPolicy;
    await tx
      .update(teacherDues)
      .set({
        settlementPolicy: {
          ...basePol,
          isPrimaryTeacher: row.teacherId === primaryTeacherId,
          frozenForMonth: true,
          frozenMonthlyPrice: basePol.frozenMonthlyPrice ?? cleanMonthlyPrice,
        },
        updatedAt: now,
      })
      .where(eq(teacherDues.id, row.id));
  }

  if (ensureMonthYm && ensureMonthYm < beforeYearMonth && !ensuredRowExists) {
    await tx
      .insert(teacherDues)
      .values({
        teacherId: primaryTeacherId,
        groupId,
        yearMonth: ensureMonthYm,
        executedSessionsCount: 0,
        studentsCount: 0,
        grossGroupRevenue: '0.00',
        teacherAmount: '0.00',
        centerAmount: '0.00',
        calculationBreakdown: 'تثبيت سياسة التوزيع والسعر للشهر الحالي قبل تطبيق السعر الجديد',
        settlementPolicy: frozenPolicy,
        isLocked: false,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [teacherDues.teacherId, teacherDues.groupId, teacherDues.yearMonth],
      });
  }
}
