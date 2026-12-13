import { GroupRevenueSplitMethod } from '@edu-center/shared';

export interface GroupRevenueCalculationInput {
  activeStudentsCount: number;
  monthlyPrice: string | number;
  monthlySessionsCount: number;
  revenueSplitMethod?: GroupRevenueSplitMethod | string | null;
  teacherSharePerStudent?: string | number | null;
  centerSharePerStudent?: string | number | null;
  teacherPercentage?: string | number | null;
}

export interface GroupRevenueBreakdown {
  activeStudentsCount: number;
  monthlyPrice: number;
  totalRevenue: number;
  teacherShare: number;
  centerShare: number;
  teacherPercentOfTotal: number;
  centerPercentOfTotal: number;
  hasSplitPolicy: boolean;
}

function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Pure, side-effect-free calculator for a group's expected monthly gross revenue
 * and its Teacher / Center split based on the group's financial policy.
 */
export function calculateGroupRevenueBreakdown(
  input: GroupRevenueCalculationInput,
): GroupRevenueBreakdown {
  const activeStudentsCount = Math.max(0, Number(input.activeStudentsCount || 0));
  const monthlyPrice = round2(Math.max(0, Number(input.monthlyPrice || 0)));
  const monthlySessionsCount = Math.max(1, Number(input.monthlySessionsCount || 1));
  const totalRevenue = round2(activeStudentsCount * monthlyPrice);

  const method = input.revenueSplitMethod;
  const teacherUnit = round2(Math.max(0, Number(input.teacherSharePerStudent ?? 0)));
  const centerUnit = round2(Math.max(0, Number(input.centerSharePerStudent ?? 0)));
  const teacherPct = Math.min(100, Math.max(0, round2(Number(input.teacherPercentage ?? 0))));

  const hasSplitPolicy = Boolean(method);

  let teacherShare = 0;
  let centerShare = 0;

  if (totalRevenue > 0 && hasSplitPolicy) {
    switch (method) {
      case GroupRevenueSplitMethod.CUSTOM_PERCENTAGE: {
        teacherShare = round2((totalRevenue * teacherPct) / 100);
        centerShare = round2(Math.max(0, totalRevenue - teacherShare));
        break;
      }

      case GroupRevenueSplitMethod.FIXED_PER_SESSION: {
        teacherShare = Math.min(totalRevenue, round2(monthlySessionsCount * teacherUnit));
        centerShare = round2(Math.max(0, totalRevenue - teacherShare));
        break;
      }

      case GroupRevenueSplitMethod.FIXED_PER_STUDENT: {
        teacherShare = Math.min(totalRevenue, round2(activeStudentsCount * teacherUnit));
        centerShare = round2(Math.max(0, totalRevenue - teacherShare));
        break;
      }

      case GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO:
      default: {
        const sharesSum = round2(teacherUnit + centerUnit);
        const denominator = monthlyPrice > 0 ? monthlyPrice : sharesSum;
        if (denominator > 0) {
          teacherShare = Math.min(totalRevenue, round2((totalRevenue * teacherUnit) / denominator));
          if (centerUnit <= 0 || Math.abs(sharesSum - denominator) < 0.01) {
            centerShare = round2(Math.max(0, totalRevenue - teacherShare));
          } else {
            centerShare = round2((totalRevenue * centerUnit) / denominator);
          }
        } else {
          teacherShare = 0;
          centerShare = totalRevenue;
        }
        break;
      }
    }
  } else if (totalRevenue > 0) {
    centerShare = totalRevenue;
  }

  const denominator = totalRevenue > 0 ? totalRevenue : 1;
  const teacherPercentOfTotal =
    totalRevenue > 0 ? Math.min(100, Math.max(0, Math.round((teacherShare / denominator) * 100))) : 0;
  const centerPercentOfTotal =
    totalRevenue > 0 ? Math.min(100, Math.max(0, 100 - teacherPercentOfTotal)) : 0;

  return {
    activeStudentsCount,
    monthlyPrice,
    totalRevenue,
    teacherShare,
    centerShare,
    teacherPercentOfTotal,
    centerPercentOfTotal,
    hasSplitPolicy,
  };
}
