import { describe, expect, it } from 'vitest';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { calculateGroupRevenueBreakdown } from './group-revenue.helper';

describe('calculateGroupRevenueBreakdown', () => {
  it('calculates total revenue, teacher share, and center share for ACTUAL_ATTENDANCE_RATIO', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 10,
      monthlyPrice: '320.00',
      monthlySessionsCount: 8,
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: '240.00',
      centerSharePerStudent: '80.00',
    });

    expect(res.totalRevenue).toBe(3200);
    expect(res.teacherShare).toBe(2400);
    expect(res.centerShare).toBe(800);
    expect(res.teacherPercentOfTotal).toBe(75);
    expect(res.centerPercentOfTotal).toBe(25);
  });

  it('calculates CUSTOM_PERCENTAGE split accurately', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 15,
      monthlyPrice: 400,
      monthlySessionsCount: 4,
      revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
      teacherPercentage: 70,
    });

    expect(res.totalRevenue).toBe(6000);
    expect(res.teacherShare).toBe(4200);
    expect(res.centerShare).toBe(1800);
  });

  it('calculates FIXED_PER_SESSION split capped at total revenue', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 20,
      monthlyPrice: 200,
      monthlySessionsCount: 8,
      revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
      teacherSharePerStudent: 300,
    });

    expect(res.totalRevenue).toBe(4000);
    expect(res.teacherShare).toBe(2400);
    expect(res.centerShare).toBe(1600);
  });

  it('returns zeros when activeStudentsCount is 0', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 0,
      monthlyPrice: 300,
      monthlySessionsCount: 4,
      revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
      teacherSharePerStudent: 200,
      centerSharePerStudent: 100,
    });

    expect(res.totalRevenue).toBe(0);
    expect(res.teacherShare).toBe(0);
    expect(res.centerShare).toBe(0);
  });

  it('aligns ACTUAL_ATTENDANCE_RATIO with monthlyPrice denominator when centerSharePerStudent is omitted', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 2,
      monthlyPrice: 500,
      monthlySessionsCount: 4,
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: 350,
      centerSharePerStudent: 0,
    });

    // Matches server revenue-split.calculator.ts: 1000 * 350 / 500 = 700 teacher, 300 center
    expect(res.totalRevenue).toBe(1000);
    expect(res.teacherShare).toBe(700);
    expect(res.centerShare).toBe(300);
  });

  it('caps FIXED_PER_STUDENT teacher share at totalRevenue and assigns remainder to center', () => {
    const res = calculateGroupRevenueBreakdown({
      activeStudentsCount: 2,
      monthlyPrice: 100,
      monthlySessionsCount: 4,
      revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
      teacherSharePerStudent: 120,
      centerSharePerStudent: 0,
    });

    expect(res.totalRevenue).toBe(200);
    expect(res.teacherShare).toBe(200);
    expect(res.centerShare).toBe(0);
  });
});
