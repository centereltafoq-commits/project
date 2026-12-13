import { GroupRevenueSplitMethod, SessionStatus } from '@edu-center/shared';
import { TeachersProfileRepository } from './teachers-profile.repository';
import { calculateGroupRevenueSplit } from '../finance/calculators/revenue-split.calculator';
import { roundMoney } from '../finance/utils/money.util';

export interface TeacherGroupMonthlyItem {
  groupId: string;
  groupName: string;
  executedSessionsCount: number;
  studentsCount: number;
  grossRevenue: number;
  teacherShare: number;
  centerShare: number;
  paidOut: number;
  remainingBalance: number;
  revenueSplitMethod: string;
  isLocked: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeTeacherMonthlySummary(
  yearMonth: string,
  bundle: Awaited<ReturnType<TeachersProfileRepository['fetchProfileBundle']>>,
) {
  const profileTeacherId = (bundle as { teacherId?: string }).teacherId;
  const storedByGroup = new Map(bundle.storedDues.map((d) => [d.groupId, d]));
  const presentByGroup = new Map(
    bundle.monthAttendanceCounts.map((a) => [a.groupId, Number(a.presentEntries || 0)]),
  );
  const sessionsWithAttendance = new Set(
    (bundle.allAttendanceCountsBySession ?? [])
      .filter((r) => r.yearMonth === yearMonth)
      .map((r) => r.sessionId),
  );
  const hasCollectedPaymentsSource = Array.isArray(bundle.allGroupStudentPayments);
  const paidByGroup = new Map<string, number>();
  for (const p of bundle.payouts) {
    if (p.yearMonth === yearMonth && (p as any).groupId) {
      const gid = String((p as any).groupId);
      paidByGroup.set(gid, round2((paidByGroup.get(gid) ?? 0) + Number(p.amount || 0)));
    }
  }

  const groupsBreakdown: TeacherGroupMonthlyItem[] = [];

  const monthlyPricingByGroup = new Map(
    ((bundle as { allGroupMonthlyPricings?: Array<any> }).allGroupMonthlyPricings ?? [])
      .filter((p) => p.yearMonth === yearMonth)
      .map((p) => [p.groupId as string, p]),
  );

  for (const grp of bundle.assignedGroups) {
    const monthPricing = monthlyPricingByGroup.get(grp.id);
    const method =
      monthPricing?.revenueSplitMethod ||
      grp.revenueSplitMethod ||
      GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO;
    const grpPrimaryTeacherId = (grp as { primaryTeacherId?: string }).primaryTeacherId;
    const isPrimaryTeacher =
      !profileTeacherId || !grpPrimaryTeacherId || grpPrimaryTeacherId === profileTeacherId;

    const grpSessions = bundle.monthSessions.filter((s) => s.groupId === grp.id);
    const executedGrpSessions = grpSessions.filter(
      (s) =>
        s.status === SessionStatus.COMPLETED ||
        (hasCollectedPaymentsSource && sessionsWithAttendance.has(s.id)),
    );
    const executedSessionsCount =
      profileTeacherId &&
      (method === GroupRevenueSplitMethod.FIXED_PER_SESSION || !isPrimaryTeacher)
        ? executedGrpSessions.filter((s) => s.teacherId === profileTeacherId).length
        : executedGrpSessions.length;

    const stored = storedByGroup.get(grp.id);
    if (
      stored &&
      (stored.isLocked ||
        (!hasCollectedPaymentsSource && stored.executedSessionsCount === executedSessionsCount))
    ) {
      const teacherShare = Number(stored.teacherAmount);
      const groupPaidOut = paidByGroup.get(grp.id) ?? 0;
      groupsBreakdown.push({
        groupId: grp.id,
        groupName: stored.groupName,
        executedSessionsCount: stored.executedSessionsCount,
        studentsCount: stored.studentsCount,
        grossRevenue: Number(stored.grossGroupRevenue),
        teacherShare,
        centerShare: Number(stored.centerAmount),
        paidOut: groupPaidOut,
        remainingBalance: Math.max(0, round2(teacherShare - groupPaidOut)),
        revenueSplitMethod: method,
        isLocked: stored.isLocked,
      });
      continue;
    }

    const allGroupRows = hasCollectedPaymentsSource
      ? (bundle.allGroupStudentPayments ?? []).filter(
          (r) => r.yearMonth === yearMonth && r.groupId === grp.id,
        )
      : [];
    const teacherRows = profileTeacherId
      ? allGroupRows.filter((r) => {
          const rowTeacherId =
            (r as { teacherId?: string | null }).teacherId ??
            grpPrimaryTeacherId ??
            profileTeacherId;
          return rowTeacherId === profileTeacherId;
        })
      : allGroupRows;

    if (!grp.isActive && !stored && teacherRows.length === 0) continue;

    const studentsCount = Number(grp.activeStudentsCount || 0);
    const monthlySessionsCount = Math.max(
      1,
      Number(monthPricing?.monthlySessionsCount ?? grp.monthlySessionsCount ?? 1),
    );
    const sessionPrice = Number(
      monthPricing?.calculatedSessionPrice ?? grp.calculatedSessionPrice ?? 0,
    );
    const monthlyPrice = Number(monthPricing?.monthlyPrice ?? grp.monthlyPrice ?? 0);
    const teacherSharePerStudent = Number(
      monthPricing?.teacherSharePerStudent ?? grp.teacherSharePerStudent ?? 0,
    );
    const centerSharePerStudent = Number(
      monthPricing?.centerSharePerStudent ?? grp.centerSharePerStudent ?? 0,
    );
    const teacherPct = Number(monthPricing?.teacherPercentage ?? grp.teacherPercentage ?? 0);

    let grossRevenue = 0;
    let billedStudentsCount = studentsCount;
    let studentPaidAmounts: number[] | undefined;
    let teacherShare = 0;
    let centerShare = 0;

    if (hasCollectedPaymentsSource) {
      if (
        method === GroupRevenueSplitMethod.FIXED_PER_SESSION &&
        profileTeacherId &&
        !isPrimaryTeacher &&
        teacherRows.length === 0 &&
        allGroupRows.length > 0
      ) {
        const groupTotalGross = roundMoney(
          allGroupRows.reduce((sum, r) => sum + Number(r.paidSum || 0), 0),
        );
        const groupFixedShares = roundMoney(
          allGroupRows.reduce(
            (sum, r) => sum + Number((r as { teacherAmountSum?: string | number }).teacherAmountSum ?? 0),
            0,
          ),
        );
        const groupSessionRate =
          allGroupRows
            .filter((r) => Number(r.paidSum || 0) > 0.009)
            .reduce(
              (max, r) =>
                Math.max(max, Number((r as { sessionRate?: string | number | null }).sessionRate ?? 0)),
              0,
            ) || teacherSharePerStudent;
        const orderedTeacherIds = Array.from(
          new Set([
            ...(grpPrimaryTeacherId ? [grpPrimaryTeacherId] : []),
            ...allGroupRows
              .map((r) => (r as { teacherId?: string | null }).teacherId)
              .filter((id): id is string => Boolean(id)),
            ...executedGrpSessions
              .map((s) => s.teacherId)
              .filter((id): id is string => Boolean(id)),
          ]),
        );
        let remainingPool = roundMoney(Math.max(0, groupTotalGross - groupFixedShares));
        let subDue = 0;
        for (const tid of orderedTeacherIds) {
          const tidSessions = executedGrpSessions.filter((s) => s.teacherId === tid).length;
          const take = roundMoney(Math.min(remainingPool, tidSessions * groupSessionRate));
          remainingPool = roundMoney(Math.max(0, remainingPool - take));
          if (tid === profileTeacherId) {
            subDue = take;
            break;
          }
        }
        grossRevenue = subDue;
        teacherShare = subDue;
        centerShare = 0;
        billedStudentsCount = 0;
      } else {
        const studentTotals = new Map<string, number>();
        for (const r of teacherRows) {
          studentTotals.set(
            r.studentId,
            roundMoney((studentTotals.get(r.studentId) ?? 0) + Number(r.paidSum || 0)),
          );
        }
        studentPaidAmounts = Array.from(studentTotals.values()).filter((v) => v > 0);
        grossRevenue = roundMoney(studentPaidAmounts.reduce((sum, v) => sum + v, 0));
        billedStudentsCount = studentPaidAmounts.length;

        const hasAllocationSplits = teacherRows.some(
          (r) =>
            (r as { teacherAmountSum?: string | number }).teacherAmountSum !== undefined ||
            (r as { unpricedGross?: string | number }).unpricedGross !== undefined,
        );

        if (teacherRows.length > 0 && hasAllocationSplits) {
          const fixedShares = teacherRows.reduce(
            (sum, r) =>
              sum + Number((r as { teacherAmountSum?: string | number }).teacherAmountSum ?? 0),
            0,
          );
          const perSessionRows = teacherRows.filter(
            (r) =>
              (r as { sessionRate?: string | number | null }).sessionRate != null &&
              Number(r.paidSum || 0) > 0.009,
          );
          const sessionRevenue = perSessionRows.reduce(
            (sum, r) => sum + Number((r as { unpricedGross?: string | number }).unpricedGross ?? 0),
            0,
          );
          const sessionRate = perSessionRows.reduce(
            (max, r) =>
              Math.max(max, Number((r as { sessionRate?: string | number | null }).sessionRate ?? 0)),
            0,
          );
          const legacyRows = teacherRows.filter(
            (r) =>
              (r as { sessionRate?: string | number | null }).sessionRate == null &&
              Number((r as { unpricedGross?: string | number }).unpricedGross ?? 0) > 0,
          );
          const legacyRevenue = roundMoney(
            legacyRows.reduce(
              (sum, r) => sum + Number((r as { unpricedGross?: string | number }).unpricedGross ?? 0),
              0,
            ),
          );
          const legacyTeacher =
            legacyRevenue > 0
              ? calculateGroupRevenueSplit({
                  policy: {
                    revenueSplitMethod: method,
                    monthlyPrice,
                    teacherSharePerStudent,
                    centerSharePerStudent,
                    teacherPercentage: teacherPct,
                  },
                  grossGroupRevenue: legacyRevenue,
                  billedStudentsCount: legacyRows.length,
                  executedSessionsCount,
                  partialPaymentSplitPriority: bundle.partialPaymentSplitPriority,
                  studentPaidAmounts: legacyRows.map((r) =>
                    Number((r as { unpricedGross?: string | number }).unpricedGross ?? 0),
                  ),
                }).teacherAmount
              : 0;

          if (method === GroupRevenueSplitMethod.FIXED_PER_SESSION && profileTeacherId && isPrimaryTeacher) {
            const effectiveRate = sessionRate || teacherSharePerStudent;
            const subSessionsCount = executedGrpSessions.filter(
              (s) => s.teacherId && s.teacherId !== profileTeacherId,
            ).length;
            const primaryTeacherAmt = roundMoney(
              Math.max(
                0,
                Math.min(
                  grossRevenue,
                  fixedShares + Math.min(sessionRevenue, executedSessionsCount * effectiveRate) + legacyTeacher,
                ),
              ),
            );
            const remainingForSubs = roundMoney(Math.max(0, grossRevenue - primaryTeacherAmt));
            const subTaken = roundMoney(Math.min(remainingForSubs, subSessionsCount * effectiveRate));
            grossRevenue = roundMoney(Math.max(0, grossRevenue - subTaken));
            teacherShare = primaryTeacherAmt;
            centerShare = roundMoney(Math.max(0, grossRevenue - teacherShare));
          } else {
            const effectiveRate = sessionRate || teacherSharePerStudent;
            teacherShare = roundMoney(
              Math.max(
                0,
                Math.min(
                  grossRevenue,
                  fixedShares + Math.min(sessionRevenue, executedSessionsCount * effectiveRate) + legacyTeacher,
                ),
              ),
            );
            centerShare = roundMoney(grossRevenue - teacherShare);
          }
        } else {
          const split = calculateGroupRevenueSplit({
            policy: {
              revenueSplitMethod: method,
              monthlyPrice,
              teacherSharePerStudent,
              centerSharePerStudent,
              teacherPercentage: teacherPct,
            },
            grossGroupRevenue: grossRevenue,
            billedStudentsCount,
            executedSessionsCount,
            partialPaymentSplitPriority: bundle.partialPaymentSplitPriority,
            studentPaidAmounts,
          });
          teacherShare = split.teacherAmount;
          centerShare = split.centerAmount;
        }
      }
    } else {
      if (
        executedSessionsCount > 0 &&
        (isPrimaryTeacher || method === GroupRevenueSplitMethod.FIXED_PER_SESSION)
      ) {
        const presentEntries = presentByGroup.get(grp.id) ?? 0;
        if (presentEntries > 0 && sessionPrice > 0) {
          grossRevenue = roundMoney(presentEntries * sessionPrice);
        } else if (studentsCount > 0 && sessionPrice > 0) {
          grossRevenue = roundMoney(studentsCount * executedSessionsCount * sessionPrice);
        } else if (studentsCount > 0 && monthlyPrice > 0) {
          const ratio = executedSessionsCount / monthlySessionsCount;
          grossRevenue = roundMoney(studentsCount * monthlyPrice * ratio);
        }
      }
      const split = calculateGroupRevenueSplit({
        policy: {
          revenueSplitMethod: method,
          monthlyPrice,
          teacherSharePerStudent,
          centerSharePerStudent,
          teacherPercentage: teacherPct,
        },
        grossGroupRevenue: grossRevenue,
        billedStudentsCount,
        executedSessionsCount,
        partialPaymentSplitPriority: bundle.partialPaymentSplitPriority,
        studentPaidAmounts,
      });
      teacherShare = split.teacherAmount;
      centerShare = split.centerAmount;
    }

    const groupPaidOut = paidByGroup.get(grp.id) ?? 0;

    groupsBreakdown.push({
      groupId: grp.id,
      groupName: grp.name,
      executedSessionsCount,
      studentsCount: hasCollectedPaymentsSource ? billedStudentsCount : studentsCount,
      grossRevenue,
      teacherShare,
      centerShare,
      paidOut: groupPaidOut,
      remainingBalance: Math.max(0, round2(teacherShare - groupPaidOut)),
      revenueSplitMethod: method,
      isLocked: false,
    });
  }

  const visitedGroupIds = new Set(groupsBreakdown.map((g) => g.groupId));
  for (const stored of bundle.storedDues) {
    if (visitedGroupIds.has(stored.groupId)) continue;
    const teacherShare = Number(stored.teacherAmount);
    const groupPaidOut = paidByGroup.get(stored.groupId) ?? 0;
    groupsBreakdown.push({
      groupId: stored.groupId,
      groupName: stored.groupName,
      executedSessionsCount: stored.executedSessionsCount,
      studentsCount: stored.studentsCount,
      grossRevenue: Number(stored.grossGroupRevenue),
      teacherShare,
      centerShare: Number(stored.centerAmount),
      paidOut: groupPaidOut,
      remainingBalance: Math.max(0, round2(teacherShare - groupPaidOut)),
      revenueSplitMethod:
        (stored as { settlementPolicy?: { revenueSplitMethod?: string } | null }).settlementPolicy
          ?.revenueSplitMethod ?? GroupRevenueSplitMethod.FIXED_PER_SESSION,
      isLocked: stored.isLocked,
    });
  }

  const monthPayoutsTotal = round2(
    bundle.payouts
      .filter((p) => p.yearMonth === yearMonth)
      .reduce((sum, p) => sum + Number(p.amount || 0), 0),
  );

  const liveTotalDues = round2(groupsBreakdown.reduce((s, g) => s + g.teacherShare, 0));
  const executedSessionsTotal = groupsBreakdown.reduce((s, g) => s + g.executedSessionsCount, 0);

  const totalDues = bundle.storedMonthlyRecord?.isClosed
    ? Number(bundle.storedMonthlyRecord.totalDues)
    : liveTotalDues;
  const totalPayouts = bundle.storedMonthlyRecord?.isClosed
    ? Number(bundle.storedMonthlyRecord.totalPaidOut)
    : monthPayoutsTotal;
  const remainingBalance = Math.max(0, round2(totalDues - totalPayouts));

  const generalPayoutsTotal = round2(
    bundle.payouts
      .filter((p) => p.yearMonth === yearMonth && !(p as any).groupId)
      .reduce((sum, p) => sum + Number(p.amount || 0), 0),
  );

  if (generalPayoutsTotal > 0.009) {
    for (const grp of groupsBreakdown) {
      grp.remainingBalance = Math.min(grp.remainingBalance, remainingBalance);
    }
  }

  return {
    groups: groupsBreakdown,
    totals: {
      groupsCount: groupsBreakdown.length,
      executedSessionsCount: executedSessionsTotal,
      totalDues,
      totalPayouts,
      remainingBalance,
      isClosed: bundle.storedMonthlyRecord?.isClosed ?? false,
    },
  };
}

export {
  buildTeacherMonthsOverview,
  buildTeacherMonthSessions,
  classifyTeacherPayoutStatus,
  collectTeacherYearMonths,
  type TeacherMonthOverviewItem,
  type TeacherMonthSessionItem,
  type TeacherPayoutStatus,
} from './teachers-months-overview.builder';

