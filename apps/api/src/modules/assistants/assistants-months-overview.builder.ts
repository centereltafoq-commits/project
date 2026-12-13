import { AssistantCalculationMethod } from '@edu-center/shared';
import { getAccountingDate } from '../finance/utils/money.util';
import { AssistantsProfileRepository } from './assistants-profile.repository';

export type AssistantPayoutStatus = 'PAID' | 'PARTIAL' | 'UNPAID' | 'NO_DUES';

export interface AssistantMonthOverviewItem {
  yearMonth: string;
  payoutStatus: AssistantPayoutStatus;
  groupsCount: number;
  executedSessionsCount: number;
  totalDues: number;
  totalPayouts: number;
  remainingBalance: number;
  payoutsCount: number;
  isClosed: boolean;
}

export interface AssistantMonthlyBreakdownResult {
  groupDues: Array<{
    groupId: string;
    groupName: string;
    calculationMethod: string;
    rateValue: number;
    sessionsCount: number;
    studentsCount: number;
    amount: number;
    isLocked: boolean;
  }>;
  baseGlobalDue: number;
  baseGlobalBreakdown?: string | null;
  totalDues: number;
  totalPayouts: number;
  remainingBalance: number;
  isClosed: boolean;
}

type AssistantBundle = Awaited<ReturnType<AssistantsProfileRepository['fetchProfileBundle']>>;

interface AssistantRateInput {
  calculationMethod: AssistantCalculationMethod | string;
  rateValue: string | number;
  createdAt?: Date | string | null;
}

const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function toMonthIndex(yearMonth: string): number | null {
  if (!YEAR_MONTH_REGEX.test(yearMonth)) return null;
  const [y, m] = yearMonth.split('-').map(Number);
  return y! * 12 + (m! - 1);
}

function fromMonthIndex(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function classifyAssistantPayoutStatus(
  totalDues: number,
  totalPayouts: number,
  remainingBalance: number,
): AssistantPayoutStatus {
  if (totalDues <= 0.009) {
    return 'NO_DUES';
  }
  if (remainingBalance <= 0.009) {
    return 'PAID';
  }
  if (totalPayouts > 0.009) {
    return 'PARTIAL';
  }
  return 'UNPAID';
}

export function computeAssistantMonthlyBreakdown(params: {
  yearMonth: string;
  assistant: AssistantRateInput;
  linkedGroups: AssistantBundle['linkedGroups'];
  storedDues: AssistantBundle['storedDues'];
  storedMonthlyRecord: AssistantBundle['storedMonthlyRecord'];
  payouts: AssistantBundle['payouts'];
  sessionCounts: Array<{ groupId: string; executedCount: number; executedMinutes?: number }>;
  attendanceCounts: Array<{ groupId: string; presentEntries: number }>;
  groupCollectedRevenue?: Array<{ groupId: string; collectedSum: string | number }>;
  groupPaidStudents?: Array<{ groupId: string; paidStudentsCount: number }>;
  groupEnrolledStudents?: Array<{ groupId: string; enrolledStudentsCount: number }>;
  centerPaidStudentsCount?: number;
  centerEnrolledStudentsCount?: number;
  centerAttendancesCount?: number;
}): AssistantMonthlyBreakdownResult {
  const {
    yearMonth,
    assistant,
    linkedGroups,
    storedDues,
    storedMonthlyRecord,
    payouts,
    sessionCounts,
    attendanceCounts,
    groupCollectedRevenue,
    groupPaidStudents,
    groupEnrolledStudents,
    centerPaidStudentsCount,
    centerEnrolledStudentsCount,
    centerAttendancesCount,
  } = params;

  const execByGroup = new Map(sessionCounts.map((s) => [s.groupId, Number(s.executedCount || 0)]));
  const hoursByGroup = new Map(
    sessionCounts.map((s) => [s.groupId, round2(Number(s.executedMinutes || 0) / 60)]),
  );
  const presentByGroup = new Map(
    attendanceCounts.map((a) => [a.groupId, Number(a.presentEntries || 0)]),
  );
  const hasCollectedRevenueSource = Array.isArray(groupCollectedRevenue);
  const collectedByGroup = new Map(
    (groupCollectedRevenue ?? []).map((r) => [r.groupId, round2(Number(r.collectedSum || 0))]),
  );
  const hasPaidStudentsSource = Array.isArray(groupPaidStudents);
  const paidStudentsByGroup = new Map(
    (groupPaidStudents ?? []).map((r) => [r.groupId, Math.max(0, Math.trunc(Number(r.paidStudentsCount || 0)))]),
  );
  const hasEnrolledStudentsSource = Array.isArray(groupEnrolledStudents);
  const enrolledStudentsByGroup = new Map(
    (groupEnrolledStudents ?? []).map((r) => [
      r.groupId,
      Math.max(0, Math.trunc(Number(r.enrolledStudentsCount || 0))),
    ]),
  );
  const storedByGroup = new Map(storedDues.filter((d) => d.groupId).map((d) => [d.groupId!, d]));
  const globalStoredDue = storedDues.find((d) => !d.groupId);
  const hasLockedGlobalDue = Boolean(globalStoredDue?.isLocked);

  const groupDues = linkedGroups.flatMap((grp) => {
    const stored = storedByGroup.get(grp.groupId);
    if (hasLockedGlobalDue && !stored?.isLocked) {
      return [];
    }
    const sessionsCount = execByGroup.get(grp.groupId) ?? 0;
    const method = (grp.overrideCalculationMethod ||
      assistant.calculationMethod) as AssistantCalculationMethod;
    const paidCount = paidStudentsByGroup.get(grp.groupId) ?? 0;
    const presentEntries = presentByGroup.get(grp.groupId) ?? 0;
    const activeStudentsCount = hasEnrolledStudentsSource
      ? (enrolledStudentsByGroup.get(grp.groupId) ?? 0)
      : Number(grp.activeStudentsCount || 0);
    const rate = Number(grp.overrideRateValue ?? assistant.rateValue ?? 0);
    const expectedCommission = round2(
      ((collectedByGroup.get(grp.groupId) ?? 0) * Math.min(100, Math.max(0, rate))) / 100,
    );
    const isStoredFresh =
      stored &&
      (stored.isLocked ||
        (stored.calculationMethod === method &&
          stored.sessionsCount === sessionsCount &&
          (method !== AssistantCalculationMethod.PER_PAID_STUDENT ||
            !hasPaidStudentsSource ||
            stored.studentsCount === paidCount) &&
          (method !== AssistantCalculationMethod.FIXED_PER_STUDENT ||
            stored.studentsCount === activeStudentsCount) &&
          (method !== AssistantCalculationMethod.PER_ATTENDING_STUDENT ||
            stored.studentsCount === presentEntries) &&
          (method !== AssistantCalculationMethod.SESSION_COMMISSION_PERCENT ||
            !hasCollectedRevenueSource ||
            Math.abs(Number(stored.amount) - expectedCommission) < 0.01)));
    if (isStoredFresh) {
      return [{
        groupId: grp.groupId,
        groupName: grp.groupName,
        calculationMethod: stored.calculationMethod,
        rateValue: Number(grp.overrideRateValue ?? assistant.rateValue),
        sessionsCount: stored.sessionsCount,
        studentsCount: stored.studentsCount,
        amount: Number(stored.amount),
        isLocked: stored.isLocked,
      }];
    }

    const hoursCount = hoursByGroup.get(grp.groupId) ?? sessionsCount * 2;
    const studentsCount =
      method === AssistantCalculationMethod.PER_PAID_STUDENT
        ? paidCount
        : method === AssistantCalculationMethod.PER_ATTENDING_STUDENT
          ? presentEntries
          : activeStudentsCount;
    const sessionPrice = Number(grp.calculatedSessionPrice || 0);

    let amount = 0;
    if (method === AssistantCalculationMethod.FIXED_PER_STUDENT) {
      amount = studentsCount * rate;
    } else if (method === AssistantCalculationMethod.PER_PAID_STUDENT) {
      amount = paidCount * rate;
    } else if (method === AssistantCalculationMethod.PER_ATTENDING_STUDENT) {
      amount = presentEntries * rate;
    } else if (method === AssistantCalculationMethod.FIXED_PER_SESSION) {
      amount = sessionsCount * rate;
    } else if (method === AssistantCalculationMethod.HOURLY) {
      amount = (hoursCount > 0 ? hoursCount : sessionsCount * 2) * rate;
    } else if (method === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT) {
      const clampedRate = Math.min(100, Math.max(0, rate));
      const rev = hasCollectedRevenueSource
        ? (collectedByGroup.get(grp.groupId) ?? 0)
        : presentEntries > 0
          ? presentEntries * sessionPrice
          : studentsCount * sessionsCount * sessionPrice;
      amount = (rev * clampedRate) / 100;
    } else if (method === AssistantCalculationMethod.FIXED_MONTHLY) {
      amount = grp.overrideRateValue !== null ? rate : 0;
    } else {
      amount = grp.overrideRateValue !== null ? rate : 0;
    }

    return [{
      groupId: grp.groupId,
      groupName: grp.groupName,
      calculationMethod: method,
      rateValue: rate,
      sessionsCount,
      studentsCount,
      amount: round2(amount),
      isLocked: false,
    }];
  });

  const hasNonOverriddenOrNoLinks =
    linkedGroups.length === 0 ||
    linkedGroups.some((g) => !g.overrideCalculationMethod && g.overrideRateValue === null);

  let baseGlobalDue = 0;
  let baseGlobalBreakdown: string | null = null;
  if (globalStoredDue?.isLocked) {
    baseGlobalDue = Number(globalStoredDue.amount);
    baseGlobalBreakdown = globalStoredDue.calculationBreakdown ?? null;
  } else if (
    assistant.calculationMethod === AssistantCalculationMethod.FIXED_PER_STUDENT &&
    linkedGroups.length === 0
  ) {
    const rate = round2(Number(assistant.rateValue || 0));
    if (centerEnrolledStudentsCount !== undefined) {
      const cleanEnrolled = Math.max(0, Math.trunc(centerEnrolledStudentsCount));
      baseGlobalDue = round2(rate * cleanEnrolled);
      baseGlobalBreakdown = `${rate} ج.م × ${cleanEnrolled} طالب/اشتراك نشط على مستوى السنتر`;
    } else if (globalStoredDue) {
      baseGlobalDue = Number(globalStoredDue.amount);
      baseGlobalBreakdown = globalStoredDue.calculationBreakdown ?? null;
    }
  } else if (
    assistant.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT &&
    linkedGroups.length === 0
  ) {
    const rate = round2(Number(assistant.rateValue || 0));
    if (centerPaidStudentsCount !== undefined) {
      const cleanPaid = Math.max(0, Math.trunc(centerPaidStudentsCount));
      baseGlobalDue = round2(rate * cleanPaid);
      baseGlobalBreakdown = `${rate} ج.م × ${cleanPaid} طالب/اشتراك مسدّد على مستوى السنتر`;
    } else if (globalStoredDue) {
      baseGlobalDue = Number(globalStoredDue.amount);
      baseGlobalBreakdown = globalStoredDue.calculationBreakdown ?? null;
    }
  } else if (
    assistant.calculationMethod === AssistantCalculationMethod.PER_ATTENDING_STUDENT &&
    linkedGroups.length === 0
  ) {
    const rate = round2(Number(assistant.rateValue || 0));
    if (centerAttendancesCount !== undefined) {
      const cleanAttendances = Math.max(0, Math.trunc(centerAttendancesCount));
      baseGlobalDue = round2(rate * cleanAttendances);
      baseGlobalBreakdown = `${rate} ج.م × ${cleanAttendances} حضور طالب فعلي على مستوى السنتر`;
    } else if (globalStoredDue) {
      baseGlobalDue = Number(globalStoredDue.amount);
      baseGlobalBreakdown = globalStoredDue.calculationBreakdown ?? null;
    }
  } else if (globalStoredDue) {
    baseGlobalDue = Number(globalStoredDue.amount);
    baseGlobalBreakdown = globalStoredDue.calculationBreakdown ?? null;
  } else if (
    (assistant.calculationMethod === AssistantCalculationMethod.FIXED_MONTHLY ||
      assistant.calculationMethod === AssistantCalculationMethod.CUSTOM_AGREEMENT) &&
    hasNonOverriddenOrNoLinks
  ) {
    baseGlobalDue = round2(Number(assistant.rateValue || 0));
    baseGlobalBreakdown =
      assistant.calculationMethod === AssistantCalculationMethod.FIXED_MONTHLY
        ? `مرتب شهري ثابت (${baseGlobalDue} ج.م)`
        : `اتفاق مخصص (${baseGlobalDue} ج.م)`;
  }

  const liveTotalDues = round2(groupDues.reduce((s, d) => s + d.amount, 0) + baseGlobalDue);
  const monthPayoutsTotal = round2(
    payouts
      .filter((p) => p.yearMonth === yearMonth)
      .reduce((s, p) => s + Number(p.amount || 0), 0),
  );

  const totalDues = storedMonthlyRecord?.isClosed
    ? Number(storedMonthlyRecord.totalDues)
    : liveTotalDues;
  const totalPayouts = storedMonthlyRecord?.isClosed
    ? Number(storedMonthlyRecord.totalPaidOut)
    : monthPayoutsTotal;
  const remainingBalance = Math.max(0, round2(totalDues - totalPayouts));

  return {
    groupDues,
    baseGlobalDue,
    baseGlobalBreakdown,
    totalDues,
    totalPayouts,
    remainingBalance,
    isClosed: storedMonthlyRecord?.isClosed ?? false,
  };
}

function toCreatedYearMonth(createdAt?: Date | string | null): string | null {
  if (!createdAt) return null;
  const dateObj = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(dateObj.getTime())) {
    const ym = String(createdAt).slice(0, 7);
    return YEAR_MONTH_REGEX.test(ym) ? ym : null;
  }
  const ym = getAccountingDate(dateObj).slice(0, 7);
  return YEAR_MONTH_REGEX.test(ym) ? ym : null;
}

export function collectAssistantYearMonths(params: {
  requestedYearMonth: string;
  currentYearMonth?: string;
  createdAt?: Date | string | null;
  bundle: Partial<AssistantBundle>;
}): string[] {
  const currentYm = params.currentYearMonth || getAccountingDate().slice(0, 7);
  const months = new Set<string>();

  const addIfValid = (ym?: string | null) => {
    if (ym && YEAR_MONTH_REGEX.test(ym)) {
      months.add(ym);
    }
  };

  addIfValid(params.requestedYearMonth);
  addIfValid(currentYm);

  for (const r of params.bundle.allStoredMonthlyRecords ?? []) {
    addIfValid(r.yearMonth);
  }
  for (const d of params.bundle.allStoredDues ?? []) {
    addIfValid(d.yearMonth);
  }
  for (const p of params.bundle.payouts ?? []) {
    addIfValid(p.yearMonth);
  }
  for (const s of params.bundle.allSessionCounts ?? []) {
    addIfValid(s.yearMonth);
  }
  for (const p of params.bundle.allGroupPaidStudents ?? []) {
    addIfValid(p.yearMonth);
  }
  if ((params.bundle.linkedGroups?.length ?? 0) === 0) {
    for (const c of params.bundle.allCenterPaidStudents ?? []) {
      addIfValid(c.yearMonth);
    }
    for (const e of params.bundle.allCenterEnrolledStudents ?? []) {
      addIfValid(e.yearMonth);
    }
    for (const a of params.bundle.allCenterAttendances ?? []) {
      addIfValid(a.yearMonth);
    }
  }

  const currentIdx = toMonthIndex(currentYm);
  const createdYm = toCreatedYearMonth(params.createdAt);
  const createdIdx = createdYm ? toMonthIndex(createdYm) : null;

  if (currentIdx !== null && createdIdx !== null && createdIdx <= currentIdx) {
    const startIdx = Math.max(createdIdx, currentIdx - 11);
    for (let idx = startIdx; idx <= currentIdx; idx++) {
      months.add(fromMonthIndex(idx));
    }
  }

  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

export function buildAssistantMonthsOverview(params: {
  requestedYearMonth: string;
  currentYearMonth?: string;
  assistant: AssistantRateInput;
  bundle: AssistantBundle;
}): AssistantMonthOverviewItem[] {
  const { bundle, assistant, requestedYearMonth } = params;
  const yearMonths = collectAssistantYearMonths({
    requestedYearMonth,
    currentYearMonth: params.currentYearMonth,
    createdAt: assistant.createdAt,
    bundle,
  });

  const createdYm = toCreatedYearMonth(assistant.createdAt);

  return yearMonths.map((ym) => {
    const storedDues = bundle.allStoredDues
      ? bundle.allStoredDues.filter((d) => d.yearMonth === ym)
      : ym === requestedYearMonth
        ? bundle.storedDues
        : [];
    const storedMonthlyRecord = bundle.allStoredMonthlyRecords
      ? (bundle.allStoredMonthlyRecords.find((r) => r.yearMonth === ym) ?? null)
      : ym === requestedYearMonth
        ? bundle.storedMonthlyRecord
        : null;
    const sessionCounts = bundle.allSessionCounts
      ? bundle.allSessionCounts.filter((s) => s.yearMonth === ym)
      : ym === requestedYearMonth
        ? bundle.sessionCounts
        : [];
    const attendanceCounts = bundle.allAttendanceCounts
      ? bundle.allAttendanceCounts.filter((a) => a.yearMonth === ym)
      : ym === requestedYearMonth
        ? bundle.attendanceCounts
        : [];

    const payoutsInMonth = (bundle.payouts ?? []).filter((p) => p.yearMonth === ym);
    const executedSessionsCount = sessionCounts.reduce(
      (sum, s) => sum + Number(s.executedCount || 0),
      0,
    );

    const isBeforeCreation = Boolean(createdYm && ym < createdYm);
    const hasActivity =
      storedDues.length > 0 ||
      Boolean(storedMonthlyRecord) ||
      payoutsInMonth.length > 0 ||
      executedSessionsCount > 0;

    if (isBeforeCreation && !hasActivity) {
      return {
        yearMonth: ym,
        payoutStatus: 'NO_DUES',
        groupsCount: bundle.linkedGroups.filter((g) => g.isActive).length,
        executedSessionsCount: 0,
        totalDues: 0,
        totalPayouts: 0,
        remainingBalance: 0,
        payoutsCount: 0,
        isClosed: false,
      };
    }

    const groupCollectedRevenue = bundle.allGroupCollectedRevenue
      ? bundle.allGroupCollectedRevenue.filter((r) => r.yearMonth === ym)
      : ym === requestedYearMonth && bundle.groupCollectedRevenue
        ? bundle.groupCollectedRevenue
        : undefined;
    const groupPaidStudents = bundle.allGroupPaidStudents
      ? bundle.allGroupPaidStudents.filter((r) => r.yearMonth === ym)
      : ym === requestedYearMonth && bundle.groupPaidStudents
        ? bundle.groupPaidStudents
        : undefined;
    const groupEnrolledStudents = bundle.allGroupEnrolledStudents
      ? bundle.allGroupEnrolledStudents.filter((r) => r.yearMonth === ym)
      : ym === requestedYearMonth && bundle.groupEnrolledStudents
        ? bundle.groupEnrolledStudents
        : undefined;
    const centerPaidStudentsCount = bundle.allCenterPaidStudents
      ? (bundle.allCenterPaidStudents.find((r) => r.yearMonth === ym)?.paidStudentsCount ?? 0)
      : ym === requestedYearMonth
        ? bundle.centerPaidStudentsCount
        : undefined;
    const centerEnrolledStudentsCount = bundle.allCenterEnrolledStudents
      ? (bundle.allCenterEnrolledStudents.find((r) => r.yearMonth === ym)?.enrolledStudentsCount ?? 0)
      : ym === requestedYearMonth
        ? bundle.centerEnrolledStudentsCount
        : undefined;
    const centerAttendancesCount = bundle.allCenterAttendances
      ? (bundle.allCenterAttendances.find((r) => r.yearMonth === ym)?.presentEntries ?? 0)
      : ym === requestedYearMonth
        ? bundle.centerAttendancesCount
        : undefined;

    const breakdown = computeAssistantMonthlyBreakdown({
      yearMonth: ym,
      assistant,
      linkedGroups: bundle.linkedGroups,
      storedDues,
      storedMonthlyRecord,
      payouts: bundle.payouts,
      sessionCounts,
      attendanceCounts,
      groupCollectedRevenue,
      groupPaidStudents,
      groupEnrolledStudents,
      centerPaidStudentsCount,
      centerEnrolledStudentsCount,
      centerAttendancesCount,
    });

    return {
      yearMonth: ym,
      payoutStatus: classifyAssistantPayoutStatus(
        breakdown.totalDues,
        breakdown.totalPayouts,
        breakdown.remainingBalance,
      ),
      groupsCount: bundle.linkedGroups.filter((g) => g.isActive).length,
      executedSessionsCount,
      totalDues: breakdown.totalDues,
      totalPayouts: breakdown.totalPayouts,
      remainingBalance: breakdown.remainingBalance,
      payoutsCount: payoutsInMonth.length,
      isClosed: breakdown.isClosed,
    };
  });
}
