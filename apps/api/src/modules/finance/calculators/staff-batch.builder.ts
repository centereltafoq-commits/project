import {
  AssistantCalculationMethod,
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { calculateAssistantDues } from './assistant-dues.calculator';
import { calculateGroupRevenueSplit } from './revenue-split.calculator';
import { StudentBatchBuildResult } from './student-batch.builder';
import { MonthlySettlementSnapshot } from '../repositories/monthly-settlement-read.repository';
import {
  NewAssistantDueRow,
  NewAssistantMonthlyRow,
  NewTeacherDueRow,
  NewTeacherMonthlyRow,
} from '../repositories/monthly-settlement-write.repository';
import { getAccountingDate, parseMoney, roundMoney, toMoneyString } from '../utils/money.util';

export function computeSessionsHours(
  sessionsList: MonthlySettlementSnapshot['monthSessions'],
): number {
  let totalMinutes = 0;
  for (const s of sessionsList) {
    if (s.startTime && s.endTime) {
      const [sh, sm] = s.startTime.split(':').map(Number);
      const [eh, em] = s.endTime.split(':').map(Number);
      if (!isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) {
        const diff = eh * 60 + em - (sh * 60 + sm);
        if (diff > 0) {
          totalMinutes += diff;
          continue;
        }
      }
    }
    totalMinutes += 120; // Default 2 hours if invalid/missing
  }
  return roundMoney(totalMinutes / 60);
}

export function buildStaffSettlementBatch(
  yearMonth: string,
  snap: MonthlySettlementSnapshot,
  studentBatch: StudentBatchBuildResult,
) {
  const policyByGroup = new Map(snap.allPolicies.map((p) => [p.groupId, p]));
  const groupMonthlyPricingMap = new Map(
    (snap.monthGroupPricings ?? []).map((p) => [p.groupId, p]),
  );
  const existingTeacherDueMap = new Map(
    snap.existingTeacherDues.map((d) => [`${d.teacherId}:${d.groupId}`, d]),
  );
  const existingTeacherMonthlyMap = new Map(
    snap.existingTeacherRecords.map((r) => [r.teacherId, r]),
  );
  const teacherPayoutMap = new Map(
    snap.teacherPayoutsAgg.map((p) => [p.teacherId, parseMoney(p.paidSum)]),
  );

  const teacherDueRows: NewTeacherDueRow[] = [];
  const teacherAgg = new Map<
    string,
    { groupsCount: number; executedSessionsCount: number; totalDues: number }
  >();

  const paymentsByGroup = new Map<string, NonNullable<MonthlySettlementSnapshot['staffPaymentRows']>>();
  for (const payment of snap.staffPaymentRows ?? []) {
    const rows = paymentsByGroup.get(payment.groupId) ?? [];
    rows.push(payment);
    paymentsByGroup.set(payment.groupId, rows);
  }
  const seenDueKeys = new Set<string>();
  const addTeacherDue = (teacherId: string, executedSessionsCount: number, teacherAmount: number) => {
    const previous = teacherAgg.get(teacherId) ?? { groupsCount: 0, executedSessionsCount: 0, totalDues: 0 };
    teacherAgg.set(teacherId, {
      groupsCount: previous.groupsCount + 1,
      executedSessionsCount: previous.executedSessionsCount + executedSessionsCount,
      totalDues: roundMoney(previous.totalDues + teacherAmount),
    });
  };

  for (const grp of snap.allGroups) {
    const sessions = studentBatch.executedSessionsByGroup.get(grp.id) ?? [];
    const enrolledCount = studentBatch.groupEnrolledStudentsMap.get(grp.id) ?? 0;
    const gross = studentBatch.groupRevenueMap.get(grp.id) ?? 0;
    const paymentRows = paymentsByGroup.get(grp.id) ?? [];
    if (!grp.isActive && sessions.length === 0 && enrolledCount === 0 && gross <= 0 && !paymentRows.length) {
      continue;
    }

    const policy = policyByGroup.get(grp.id);
    const monthPricing = groupMonthlyPricingMap.get(grp.id);
    const primaryExistingDue = existingTeacherDueMap.get(`${grp.primaryTeacherId}:${grp.id}`);
    const frozenPolicySnapshot = !monthPricing
      ? ((primaryExistingDue?.settlementPolicy?.frozenForMonth
          ? primaryExistingDue.settlementPolicy
          : undefined) ??
        snap.existingTeacherDues.find(
          (d) => d.groupId === grp.id && d.settlementPolicy?.frozenForMonth,
        )?.settlementPolicy)
      : undefined;

    const monthlyPrice = monthPricing
      ? parseMoney(monthPricing.monthlyPrice)
      : frozenPolicySnapshot?.frozenMonthlyPrice !== undefined
        ? roundMoney(frozenPolicySnapshot.frozenMonthlyPrice)
        : parseMoney(grp.monthlyPrice);
    const teacherSharePerStudent = monthPricing
      ? parseMoney(monthPricing.teacherSharePerStudent)
      : frozenPolicySnapshot
        ? roundMoney(frozenPolicySnapshot.teacherShare)
        : parseMoney(policy?.teacherSharePerStudent);
    const rawCenterShare = monthPricing
      ? parseMoney(monthPricing.centerSharePerStudent)
      : frozenPolicySnapshot
        ? roundMoney(frozenPolicySnapshot.centerShare)
        : parseMoney(policy?.centerSharePerStudent);
    const effectiveCenterShare =
      rawCenterShare > 0
        ? rawCenterShare
        : monthlyPrice > 0
          ? roundMoney(Math.max(0, monthlyPrice - teacherSharePerStudent))
          : 0;
    const splitPolicy = {
      revenueSplitMethod:
        monthPricing?.revenueSplitMethod ??
        frozenPolicySnapshot?.revenueSplitMethod ??
        policy?.revenueSplitMethod ??
        GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      monthlyPrice,
      teacherSharePerStudent,
      centerSharePerStudent: rawCenterShare,
      teacherPercentage: monthPricing
        ? parseMoney(monthPricing.teacherPercentage)
        : frozenPolicySnapshot
          ? roundMoney(frozenPolicySnapshot.teacherPercentage)
          : parseMoney(policy?.teacherPercentage),
    };
    const settlementPolicy = {
      revenueSplitMethod: splitPolicy.revenueSplitMethod,
      teacherShare: splitPolicy.teacherSharePerStudent,
      centerShare: effectiveCenterShare,
      teacherPercentage: splitPolicy.teacherPercentage,
      partialPaymentSplitPriority:
        frozenPolicySnapshot?.partialPaymentSplitPriority ??
        snap.partialPaymentSplitPriority ??
        PartialPaymentSplitPriority.CENTER_FIRST,
      ...(frozenPolicySnapshot?.frozenForMonth
        ? {
            frozenForMonth: true as const,
            ...(frozenPolicySnapshot.frozenMonthlyPrice !== undefined
              ? { frozenMonthlyPrice: frozenPolicySnapshot.frozenMonthlyPrice }
              : {}),
          }
        : {}),
    };
    const isPerSessionMethod =
      splitPolicy.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION;
    const teacherIds = new Set([
      grp.primaryTeacherId,
      ...paymentRows.map((payment) => payment.teacherId ?? grp.primaryTeacherId),
      ...(isPerSessionMethod
        ? sessions.map((session) => session.teacherId).filter(Boolean)
        : []),
    ]);

    if (isPerSessionMethod && teacherIds.size > 1) {
      const totalGroupGross = paymentRows.length
        ? roundMoney(paymentRows.reduce((sum, row) => sum + parseMoney(row.gross), 0))
        : gross;
      const effectiveSessionRate =
        paymentRows
          .filter((row) => parseMoney(row.gross) > 0.009)
          .reduce((max, row) => Math.max(max, parseMoney(row.sessionRate)), 0) ||
        splitPolicy.teacherSharePerStudent;
      const lockedTeacherIds = new Set<string>();
      let lockedPoolUsed = 0;
      let lockedGrossUsed = 0;
      for (const tid of teacherIds) {
        const locked = existingTeacherDueMap.get(`${tid}:${grp.id}`);
        if (locked?.isLocked) {
          lockedTeacherIds.add(tid);
          lockedPoolUsed = roundMoney(lockedPoolUsed + parseMoney(locked.teacherAmount));
          lockedGrossUsed = roundMoney(lockedGrossUsed + parseMoney(locked.grossGroupRevenue));
        }
      }
      const openFixedShares = roundMoney(
        paymentRows
          .filter((row) => !lockedTeacherIds.has(row.teacherId ?? grp.primaryTeacherId))
          .reduce((sum, row) => sum + parseMoney(row.teacherAmount), 0),
      );
      let remainingPool = roundMoney(
        Math.max(0, totalGroupGross - openFixedShares - lockedPoolUsed),
      );
      const nonPrimaryIds = [...teacherIds].filter((tid) => tid !== grp.primaryTeacherId);
      const orderedIds = [grp.primaryTeacherId, ...nonPrimaryIds];
      const computedByTeacher = new Map<
        string,
        {
          teacherSessions: number;
          studentsCount: number;
          grossRevenue: number;
          teacherAmount: number;
          centerAmount: number;
        }
      >();
      let subGrossTotal = 0;

      for (const teacherId of orderedIds) {
        const key = `${teacherId}:${grp.id}`;
        seenDueKeys.add(key);
        const existingDue = existingTeacherDueMap.get(key);
        if (existingDue?.isLocked) {
          addTeacherDue(teacherId, existingDue.executedSessionsCount, parseMoney(existingDue.teacherAmount));
          continue;
        }
        const teacherSessions = sessions.filter((s) => s.teacherId === teacherId).length;
        const rows = paymentRows.filter((p) => (p.teacherId ?? grp.primaryTeacherId) === teacherId);
        const studentPayments = new Map<string, number>();
        for (const row of rows) {
          studentPayments.set(row.studentId, roundMoney((studentPayments.get(row.studentId) ?? 0) + parseMoney(row.gross)));
        }
        const fixedShares = roundMoney(rows.reduce((sum, row) => sum + parseMoney(row.teacherAmount), 0));
        const poolTake = roundMoney(Math.min(remainingPool, teacherSessions * effectiveSessionRate));
        remainingPool = roundMoney(Math.max(0, remainingPool - poolTake));
        const teacherAmount = roundMoney(fixedShares + poolTake);
        const paidStudentsCount = paymentRows.length
          ? [...studentPayments.values()].filter((amount) => amount > 0).length
          : teacherId === grp.primaryTeacherId
            ? (studentBatch.groupStudentPaymentsMap.get(grp.id) ?? []).length
            : 0;

        if (teacherId !== grp.primaryTeacherId) {
          const subGross = teacherAmount;
          subGrossTotal = roundMoney(subGrossTotal + subGross);
          computedByTeacher.set(teacherId, {
            teacherSessions,
            studentsCount: paidStudentsCount,
            grossRevenue: subGross,
            teacherAmount,
            centerAmount: 0,
          });
        } else {
          computedByTeacher.set(teacherId, {
            teacherSessions,
            studentsCount: paidStudentsCount,
            grossRevenue: 0, // resolved below after subGrossTotal
            teacherAmount,
            centerAmount: 0,
          });
        }
      }

      const availableOpenGross = roundMoney(Math.max(0, totalGroupGross - lockedGrossUsed));
      const primaryEntry = computedByTeacher.get(grp.primaryTeacherId);
      if (primaryEntry) {
        const primaryGross = roundMoney(
          Math.max(primaryEntry.teacherAmount, availableOpenGross - subGrossTotal),
        );
        primaryEntry.grossRevenue = primaryGross;
        primaryEntry.centerAmount = roundMoney(Math.max(0, primaryGross - primaryEntry.teacherAmount));
      } else {
        const leftoverSurplus = roundMoney(Math.max(0, availableOpenGross - subGrossTotal));
        const firstOpenNonPrimaryId = nonPrimaryIds.find((tid) => computedByTeacher.has(tid));
        if (leftoverSurplus > 0 && firstOpenNonPrimaryId) {
          const firstEntry = computedByTeacher.get(firstOpenNonPrimaryId)!;
          firstEntry.grossRevenue = roundMoney(firstEntry.grossRevenue + leftoverSurplus);
          firstEntry.centerAmount = roundMoney(Math.max(0, firstEntry.grossRevenue - firstEntry.teacherAmount));
        }
      }

      for (const teacherId of orderedIds) {
        const entry = computedByTeacher.get(teacherId);
        if (!entry) continue;
        teacherDueRows.push({
          teacherId,
          groupId: grp.id,
          yearMonth,
          executedSessionsCount: entry.teacherSessions,
          studentsCount: entry.studentsCount,
          grossGroupRevenue: toMoneyString(entry.grossRevenue),
          teacherAmount: toMoneyString(entry.teacherAmount),
          centerAmount: toMoneyString(entry.centerAmount),
          calculationBreakdown:
            entry.teacherSessions > 0
              ? `مبلغ ثابت لكل حصة (${entry.teacherSessions} حصة × ${effectiveSessionRate} ج.م)`
              : 'مبلغ ثابت لكل حصة (0 حصة منفذة للمدرس)',
          settlementPolicy: { ...settlementPolicy, isPrimaryTeacher: teacherId === grp.primaryTeacherId },
          isLocked: false,
        });
        addTeacherDue(teacherId, entry.teacherSessions, entry.teacherAmount);
      }
      continue;
    }

    for (const teacherId of teacherIds) {
      const key = teacherId + ':' + grp.id;
      seenDueKeys.add(key);
      const existingDue = existingTeacherDueMap.get(key);
      if (existingDue?.isLocked) {
        addTeacherDue(teacherId, existingDue.executedSessionsCount, parseMoney(existingDue.teacherAmount));
        continue;
      }
      const teacherSessions = paymentRows.length
        ? sessions.filter((session) => session.teacherId === teacherId).length
        : sessions.length;
      const rows = paymentRows.filter((payment) => (payment.teacherId ?? grp.primaryTeacherId) === teacherId);
      const studentPayments = new Map<string, number>();
      for (const row of rows) {
        studentPayments.set(row.studentId, roundMoney((studentPayments.get(row.studentId) ?? 0) + parseMoney(row.gross)));
      }
      const grossRevenue = paymentRows.length
        ? roundMoney(rows.reduce((sum, row) => sum + parseMoney(row.gross), 0))
        : gross;
      const paidStudents = paymentRows.length
        ? [...studentPayments.values()].filter((amount) => amount > 0)
        : studentBatch.groupStudentPaymentsMap.get(grp.id) ?? [];
      const split = calculateGroupRevenueSplit({
        policy: splitPolicy,
        grossGroupRevenue: grossRevenue,
        billedStudentsCount: paidStudents.length,
        executedSessionsCount: teacherSessions,
        partialPaymentSplitPriority: snap.partialPaymentSplitPriority,
        studentPaidAmounts: paidStudents,
      });
      if (paymentRows.length) {
        const fixedShares = rows.reduce((sum, row) => sum + parseMoney(row.teacherAmount), 0);
        const perSession = rows.filter((row) => row.sessionRate != null && parseMoney(row.gross) > 0.009);
        const sessionRevenue = perSession.reduce((sum, row) => sum + parseMoney(row.unpricedGross), 0);
        const sessionRate = perSession.reduce((max, row) => Math.max(max, parseMoney(row.sessionRate)), 0);
        const legacy = rows.filter((row) => row.sessionRate == null && parseMoney(row.unpricedGross) > 0);
        const legacyRevenue = legacy.reduce((sum, row) => sum + parseMoney(row.unpricedGross), 0);
        const legacyTeacher = legacyRevenue > 0
          ? calculateGroupRevenueSplit({
              policy: splitPolicy,
              grossGroupRevenue: legacyRevenue,
              billedStudentsCount: legacy.length,
              executedSessionsCount: teacherSessions,
              partialPaymentSplitPriority: snap.partialPaymentSplitPriority,
              studentPaidAmounts: legacy.map((row) => parseMoney(row.unpricedGross)),
            }).teacherAmount
          : 0;
        split.teacherAmount = roundMoney(Math.max(0, Math.min(
          grossRevenue, fixedShares + Math.min(sessionRevenue, teacherSessions * sessionRate) + legacyTeacher,
        )));
        split.centerAmount = roundMoney(grossRevenue - split.teacherAmount);
        split.calculationBreakdown = 'توزيع التحصيل حسب المدرس ونصيبه المثبت على كل دفعة';
      }
      teacherDueRows.push({
        teacherId, groupId: grp.id, yearMonth,
        executedSessionsCount: teacherSessions,
        studentsCount: paidStudents.length,
        grossGroupRevenue: toMoneyString(grossRevenue),
        teacherAmount: toMoneyString(split.teacherAmount),
        centerAmount: toMoneyString(split.centerAmount),
        calculationBreakdown: split.calculationBreakdown,
        settlementPolicy: { ...settlementPolicy, isPrimaryTeacher: teacherId === grp.primaryTeacherId },
        isLocked: false,
      });
      addTeacherDue(teacherId, teacherSessions, split.teacherAmount);
    }
  }

  for (const lockedDue of snap.existingTeacherDues) {
    if (lockedDue.isLocked && !seenDueKeys.has(lockedDue.teacherId + ':' + lockedDue.groupId)) {
      addTeacherDue(lockedDue.teacherId, lockedDue.executedSessionsCount, parseMoney(lockedDue.teacherAmount));
    }
  }

  for (const rec of snap.existingTeacherRecords) {
    if (!rec.isClosed && !teacherAgg.has(rec.teacherId)) {
      teacherAgg.set(rec.teacherId, {
        groupsCount: 0,
        executedSessionsCount: 0,
        totalDues: 0,
      });
    }
  }
  for (const [teacherId] of teacherPayoutMap) {
    if (!teacherAgg.has(teacherId)) {
      teacherAgg.set(teacherId, {
        groupsCount: 0,
        executedSessionsCount: 0,
        totalDues: 0,
      });
    }
  }

  const teacherMonthlyRows: NewTeacherMonthlyRow[] = [];
  for (const [teacherId, agg] of teacherAgg) {
    if (existingTeacherMonthlyMap.get(teacherId)?.isClosed) continue;
    const paidOut = teacherPayoutMap.get(teacherId) ?? 0;
    teacherMonthlyRows.push({
      teacherId,
      yearMonth,
      groupsCount: agg.groupsCount,
      executedSessionsCount: agg.executedSessionsCount,
      totalDues: toMoneyString(agg.totalDues),
      totalPaidOut: toMoneyString(paidOut),
      remainingBalance: toMoneyString(Math.max(0, roundMoney(agg.totalDues - paidOut))),
      isClosed: false,
    });
  }

  const existingAssistantMonthlyMap = new Map(
    snap.existingAssistantRecords.map((r) => [r.assistantId, r]),
  );
  const assistantPayoutMap = new Map(
    snap.assistantPayoutsAgg.map((p) => [p.assistantId, parseMoney(p.paidSum)]),
  );
  const linksByAssistant = new Map<string, typeof snap.allGroupAssistants>();
  for (const ga of snap.allGroupAssistants) {
    const list = linksByAssistant.get(ga.assistantId) ?? [];
    list.push(ga);
    linksByAssistant.set(ga.assistantId, list);
  }

  const openAssistantIdsToRefreshDues: string[] = [];
  const assistantDueRows: NewAssistantDueRow[] = [];
  const assistantMonthlyRows: NewAssistantMonthlyRow[] = [];
  const handledAssistantIds = new Set<string>();

  for (const asst of snap.activeAssistants) {
    handledAssistantIds.add(asst.id);
    if (existingAssistantMonthlyMap.get(asst.id)?.isClosed) continue;

    const lockedAssistantDues = snap.existingAssistantDues.filter(
      (d) => d.assistantId === asst.id && d.isLocked,
    );
    const lockedGroupIds = new Set(
      lockedAssistantDues.map((d) => d.groupId).filter((gid): gid is string => Boolean(gid)),
    );
    const lockedDuesSum = lockedAssistantDues.reduce(
      (acc, d) => roundMoney(acc + parseMoney(d.amount)),
      0,
    );

    const links = linksByAssistant.get(asst.id) ?? [];
    const isBaseMonthlyFlat =
      asst.calculationMethod === AssistantCalculationMethod.FIXED_MONTHLY ||
      asst.calculationMethod === AssistantCalculationMethod.CUSTOM_AGREEMENT;
    const isDynamicMonthly =
      asst.calculationMethod === AssistantCalculationMethod.DYNAMIC_MONTHLY;

    const createdYm =
      asst.createdAt instanceof Date
        ? getAccountingDate(asst.createdAt).slice(0, 7)
        : typeof asst.createdAt === 'string' && asst.createdAt
          ? getAccountingDate(new Date(asst.createdAt)).slice(0, 7)
          : null;
    const hasPriorActivityInMonth =
      lockedAssistantDues.length > 0 ||
      Boolean(existingAssistantMonthlyMap.get(asst.id)) ||
      (assistantPayoutMap.get(asst.id) ?? 0) > 0.009;
    if (
      isBaseMonthlyFlat &&
      createdYm &&
      yearMonth < createdYm &&
      !hasPriorActivityInMonth &&
      links.length === 0
    ) {
      continue;
    }

    openAssistantIdsToRefreshDues.push(asst.id);

    let openDuesSum = 0;
    const breakdownNotes: string[] = lockedAssistantDues
      .map((d) => d.calculationBreakdown?.trim())
      .filter((note): note is string => Boolean(note));
    const nonOverriddenLinks = links.filter(
      (l) => !l.overrideCalculationMethod && l.overrideRateValue === null,
    );
    const overriddenLinks = links.filter(
      (l) => Boolean(l.overrideCalculationMethod) || l.overrideRateValue !== null,
    );

    const hasLockedGlobalDue = snap.existingAssistantDues.some(
      (d) => d.assistantId === asst.id && d.groupId === null && d.isLocked,
    );

    if (isDynamicMonthly && !hasLockedGlobalDue && links.length === 0) {
      breakdownNotes.push('راتب شهري متغير — لم يُحدد لهذا الشهر بعد');
    } else if (
      isBaseMonthlyFlat &&
      (links.length === 0 || nonOverriddenLinks.length > 0) &&
      !hasLockedGlobalDue
    ) {
      const calc = calculateAssistantDues({
        assistant: {
          calculationMethod: asst.calculationMethod,
          rateValue: parseMoney(asst.rateValue),
          customFormulaNote: asst.customFormulaNote,
        },
        metrics: {
          executedSessionsRevenue: 0,
          executedSessionsCount: 0,
          enrolledStudentsCount: 0,
          paidStudentsCount: 0,
          totalAttendancesCount: 0,
        },
      });
      openDuesSum = roundMoney(openDuesSum + calc.amount);
      breakdownNotes.push(calc.calculationBreakdown);
      assistantDueRows.push({
        assistantId: asst.id,
        groupId: null,
        yearMonth,
        calculationMethod: calc.calculationMethod,
        sessionsCount: 0,
        studentsCount: 0,
        amount: toMoneyString(calc.amount),
        calculationBreakdown: calc.calculationBreakdown,
        isLocked: false,
      });
    } else if (
      links.length === 0 &&
      !hasLockedGlobalDue &&
      (asst.calculationMethod === AssistantCalculationMethod.FIXED_PER_STUDENT ||
        asst.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT ||
        asst.calculationMethod === AssistantCalculationMethod.PER_ATTENDING_STUDENT)
    ) {
      const centerEnrolledStudentsCount = Array.from(
        studentBatch.groupEnrolledStudentsMap.values(),
      ).reduce((sum, count) => sum + count, 0);
      const centerPaidStudentsCount = Array.from(
        studentBatch.groupBilledStudentsMap.values(),
      ).reduce((sum, count) => sum + count, 0);
      const centerAttendancesCount = Array.from(
        studentBatch.groupAttendancesCount.values(),
      ).reduce((sum, count) => sum + count, 0);
      const calc = calculateAssistantDues({
        assistant: {
          calculationMethod: asst.calculationMethod,
          rateValue: parseMoney(asst.rateValue),
          customFormulaNote: asst.customFormulaNote,
        },
        metrics: {
          executedSessionsRevenue: 0,
          executedSessionsCount: 0,
          enrolledStudentsCount: centerEnrolledStudentsCount,
          paidStudentsCount: centerPaidStudentsCount,
          totalAttendancesCount: centerAttendancesCount,
        },
      });
      const globalBreakdown =
        asst.calculationMethod === AssistantCalculationMethod.FIXED_PER_STUDENT
          ? `${calc.effectiveRateValue} ج.م × ${centerEnrolledStudentsCount} طالب/اشتراك نشط على مستوى السنتر`
          : asst.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT
            ? `${calc.effectiveRateValue} ج.م × ${centerPaidStudentsCount} طالب/اشتراك مسدّد على مستوى السنتر`
            : `${calc.effectiveRateValue} ج.م × ${centerAttendancesCount} حضور طالب فعلي على مستوى السنتر`;
      openDuesSum = roundMoney(openDuesSum + calc.amount);
      breakdownNotes.push(globalBreakdown);
      assistantDueRows.push({
        assistantId: asst.id,
        groupId: null,
        yearMonth,
        calculationMethod: calc.calculationMethod,
        rateValueSnapshot: calc.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT
          ? toMoneyString(calc.effectiveRateValue)
          : null,
        sessionsCount: 0,
        studentsCount: calc.studentsCount,
        amount: toMoneyString(calc.amount),
        calculationBreakdown: globalBreakdown,
        isLocked: false,
      });
    }

    const linksToProcess = hasLockedGlobalDue
      ? []
      : isBaseMonthlyFlat
        ? overriddenLinks
        : links;

    for (const link of linksToProcess) {
      if (lockedGroupIds.has(link.groupId)) continue;
      const groupSessions = studentBatch.executedSessionsByGroup.get(link.groupId) ?? [];
      const calc = calculateAssistantDues({
        assistant: {
          calculationMethod: asst.calculationMethod,
          rateValue: parseMoney(asst.rateValue),
          customFormulaNote: asst.customFormulaNote,
        },
        groupOverride: {
          overrideCalculationMethod: link.overrideCalculationMethod,
          overrideRateValue:
            link.overrideRateValue !== null ? parseMoney(link.overrideRateValue) : null,
        },
        metrics: {
          executedSessionsRevenue: studentBatch.groupRevenueMap.get(link.groupId) ?? 0,
          executedSessionsCount: groupSessions.length,
          executedHoursCount: computeSessionsHours(groupSessions),
          enrolledStudentsCount:
            studentBatch.groupEnrolledStudentsMap.get(link.groupId) ?? 0,
          paidStudentsCount: studentBatch.groupBilledStudentsMap.get(link.groupId) ?? 0,
          totalAttendancesCount:
            studentBatch.groupAttendancesCount.get(link.groupId) ?? 0,
        },
      });
      openDuesSum = roundMoney(openDuesSum + calc.amount);
      breakdownNotes.push(calc.calculationBreakdown);
      assistantDueRows.push({
        assistantId: asst.id,
        groupId: link.groupId,
        yearMonth,
        calculationMethod: calc.calculationMethod,
        rateValueSnapshot:
          calc.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT ||
          calc.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT
            ? toMoneyString(calc.effectiveRateValue)
            : null,
        sessionsCount: calc.sessionsCount,
        studentsCount: calc.studentsCount,
        amount: toMoneyString(calc.amount),
        calculationBreakdown: calc.calculationBreakdown,
        isLocked: false,
      });
    }

    const totalDues = roundMoney(lockedDuesSum + openDuesSum);
    const paidOut = assistantPayoutMap.get(asst.id) ?? 0;
    assistantMonthlyRows.push({
      assistantId: asst.id,
      yearMonth,
      calculationMethodSnapshot: asst.calculationMethod,
      totalDues: toMoneyString(totalDues),
      totalPaidOut: toMoneyString(paidOut),
      remainingBalance: toMoneyString(Math.max(0, roundMoney(totalDues - paidOut))),
      detailsNote: breakdownNotes.join(' | ') || asst.customFormulaNote || null,
      isClosed: false,
    });
  }

  // Reconcile any deactivated/inactive assistants that still have open monthly records or payouts in this month
  const orphanedAssistantIds = new Set<string>();
  for (const rec of snap.existingAssistantRecords) {
    if (!rec.isClosed && !handledAssistantIds.has(rec.assistantId)) {
      orphanedAssistantIds.add(rec.assistantId);
    }
  }
  for (const [assistantId] of assistantPayoutMap) {
    if (
      !handledAssistantIds.has(assistantId) &&
      !existingAssistantMonthlyMap.get(assistantId)?.isClosed
    ) {
      orphanedAssistantIds.add(assistantId);
    }
  }
  for (const assistantId of orphanedAssistantIds) {
    const existingRec = existingAssistantMonthlyMap.get(assistantId);
    const preservedDues = existingRec
      ? parseMoney(existingRec.totalDues)
      : snap.existingAssistantDues
        .filter((due) => due.assistantId === assistantId)
        .reduce((sum, due) => roundMoney(sum + parseMoney(due.amount)), 0);
    const paidOut = assistantPayoutMap.get(assistantId) ?? 0;
    assistantMonthlyRows.push({
      assistantId,
      yearMonth,
      calculationMethodSnapshot:
        existingRec?.calculationMethodSnapshot ?? AssistantCalculationMethod.FIXED_MONTHLY,
      totalDues: toMoneyString(preservedDues),
      totalPaidOut: toMoneyString(paidOut),
      remainingBalance: toMoneyString(Math.max(0, roundMoney(preservedDues - paidOut))),
      detailsNote: preservedDues > 0 ? existingRec?.detailsNote ?? null : 'مساعد غير نشط — لا مستحقات جارية',
      isClosed: false,
    });
  }

  return {
    teacherDueRows,
    teacherMonthlyRows,
    openAssistantIdsToRefreshDues,
    assistantDueRows,
    assistantMonthlyRows,
  };
}
