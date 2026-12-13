import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';

export interface GroupPolicyPreviewSource {
  monthlyPrice?: string | number | null;
  revenueSplitMethod?: string | null;
  teacherSharePerStudent?: string | number | null;
  centerSharePerStudent?: string | number | null;
  teacherPercentage?: string | number | null;
}

export interface PaymentSplitPreviewResult {
  teacherAmount: number;
  centerAmount: number;
  isPerSession: boolean;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function computeCumulativePrioritySplit(
  cumulativePaid: number,
  teacherShare: number,
  centerShare: number,
  priority: PartialPaymentSplitPriority | string,
): { teacher: number; center: number } {
  const paid = Math.max(0, round2(cumulativePaid));
  if (paid <= 0) return { teacher: 0, center: 0 };

  if (priority === PartialPaymentSplitPriority.TEACHER_FIRST) {
    const teacher = Math.min(paid, round2(teacherShare));
    const center = round2(Math.max(0, paid - teacher));
    return { teacher, center };
  }

  const center = Math.min(paid, round2(centerShare));
  const teacher = round2(Math.max(0, paid - center));
  return { teacher, center };
}

export function computePaymentSplitPreview(
  rawAmount: number,
  policy: GroupPolicyPreviewSource | null | undefined,
  priority: PartialPaymentSplitPriority | string = PartialPaymentSplitPriority.CENTER_FIRST,
  alreadyPaidInGroup = 0,
  allocatedTeacherAmount?: number,
): PaymentSplitPreviewResult | null {
  if (!policy) return null;
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? round2(rawAmount) : 0;
  const method = policy.revenueSplitMethod || GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO;

  if (method === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
    return { teacherAmount: 0, centerAmount: 0, isPerSession: true };
  }

  if (method === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
    const pct = Math.min(100, Math.max(0, Number(policy.teacherPercentage ?? 0)));
    const before = round2((alreadyPaidInGroup * pct) / 100);
    const after = round2(((alreadyPaidInGroup + amount) * pct) / 100);
    const teacherAmount = round2(after - before);
    const centerAmount = round2(amount - teacherAmount);
    return { teacherAmount, centerAmount, isPerSession: false };
  }

  const teacherShare = Math.max(0, Number(policy.teacherSharePerStudent ?? 0));
  const monthlyPrice = Math.max(0, Number(policy.monthlyPrice ?? 0));
  const rawCenterShare = Math.max(0, Number(policy.centerSharePerStudent ?? 0));
  const centerShare =
    rawCenterShare > 0
      ? rawCenterShare
      : monthlyPrice > 0
        ? round2(Math.max(0, monthlyPrice - teacherShare))
        : 0;
  const priorPaid =
    Number.isFinite(alreadyPaidInGroup) && alreadyPaidInGroup > 0
      ? round2(alreadyPaidInGroup)
      : 0;

  if (
    method === GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO &&
    priority !== PartialPaymentSplitPriority.CENTER_FIRST &&
    priority !== PartialPaymentSplitPriority.TEACHER_FIRST
  ) {
    const sharesSum = round2(teacherShare + rawCenterShare);
    const denominator = monthlyPrice > 0 ? monthlyPrice : sharesSum;
    if (denominator <= 0 || amount <= 0) {
      return { teacherAmount: 0, centerAmount: 0, isPerSession: false };
    }
    const teacherAmount = Math.min(amount, round2((amount * teacherShare) / denominator));
    const centerAmount = round2(Math.max(0, amount - teacherAmount));
    return { teacherAmount, centerAmount, isPerSession: false };
  }

  if (allocatedTeacherAmount !== undefined) {
    const priorCenter = Math.max(0, round2(priorPaid - allocatedTeacherAmount));
    const teacherAmount = priority === PartialPaymentSplitPriority.TEACHER_FIRST
      ? Math.min(amount, Math.max(0, round2(teacherShare - allocatedTeacherAmount)))
      : round2(amount - Math.min(amount, Math.max(0, round2(centerShare - priorCenter))));
    return { teacherAmount, centerAmount: round2(Math.max(0, amount - teacherAmount)), isPerSession: false };
  }

  const before = computeCumulativePrioritySplit(priorPaid, teacherShare, centerShare, priority);
  const after = computeCumulativePrioritySplit(
    priorPaid + amount,
    teacherShare,
    centerShare,
    priority,
  );

  const teacherAmount = round2(Math.max(0, after.teacher - before.teacher));
  const centerAmount = round2(Math.max(0, amount - teacherAmount));
  return { teacherAmount, centerAmount, isPerSession: false };
}
