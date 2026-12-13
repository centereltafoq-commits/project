import { describe, expect, it } from 'vitest';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import { calculateGroupRevenueSplit } from './revenue-split.calculator';

describe('calculateGroupRevenueSplit', () => {
  it('applies CENTER_FIRST priority on partial payments with zero decimals and per-student isolation', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 150,
        teacherSharePerStudent: 110,
        centerSharePerStudent: 40,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 270, // Student A paid 100, Student B paid 150, Student C paid 20
      billedStudentsCount: 3,
      executedSessionsCount: 4,
      partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      studentPaidAmounts: [100, 150, 20],
    });

    // A: 40 center / 60 teacher; B: 40 center / 110 teacher; C: 20 center / 0 teacher => 100 center / 170 teacher
    expect(result.centerAmount).toBe(100);
    expect(result.teacherAmount).toBe(170);
    expect(result.teacherAmount + result.centerAmount).toBe(270);
  });

  it('applies TEACHER_FIRST priority on partial payments with zero decimals (100 of 150 with 30 teacher / 120 center)', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 150,
        teacherSharePerStudent: 30,
        centerSharePerStudent: 120,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 100,
      billedStudentsCount: 1,
      executedSessionsCount: 4,
      partialPaymentSplitPriority: PartialPaymentSplitPriority.TEACHER_FIRST,
      studentPaidAmounts: [100],
    });

    expect(result.teacherAmount).toBe(30);
    expect(result.centerAmount).toBe(70);
    expect(result.teacherAmount + result.centerAmount).toBe(100);
  });
  it('splits ACTUAL_ATTENDANCE_RATIO proportionally (7/10 sessions = 126 EGP -> 70 teacher / 56 center)', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 180,
        teacherSharePerStudent: 100,
        centerSharePerStudent: 80,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 126,
      billedStudentsCount: 1,
      executedSessionsCount: 10,
    });

    expect(result.teacherAmount).toBe(70);
    expect(result.centerAmount).toBe(56);
    expect(result.teacherAmount + result.centerAmount).toBe(126);
  });

  it('splits FIXED_PER_STUDENT by billedStudentsCount capped to actual collected cash', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        monthlyPrice: 180,
        teacherSharePerStudent: 100,
        centerSharePerStudent: 80,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 2700,
      billedStudentsCount: 15,
      executedSessionsCount: 8,
    });

    expect(result.teacherAmount).toBe(1500);
    expect(result.centerAmount).toBe(1200);
    expect(result.teacherAmount + result.centerAmount).toBe(2700);
  });

  it('splits CUSTOM_PERCENTAGE cleanly to 2 decimal places without penny drift', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
        monthlyPrice: 200,
        teacherSharePerStudent: 0,
        centerSharePerStudent: 0,
        teacherPercentage: 65.5,
      },
      grossGroupRevenue: 1333.33,
      billedStudentsCount: 8,
      executedSessionsCount: 8,
    });

    expect(result.teacherAmount).toBe(873.33);
    expect(result.centerAmount).toBe(460);
    expect(Number((result.teacherAmount + result.centerAmount).toFixed(2))).toBe(1333.33);
  });

  it('preserves locked historical figures when existingDue.isLocked === true', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
        monthlyPrice: 300,
        teacherSharePerStudent: 200,
        centerSharePerStudent: 100,
        teacherPercentage: 80,
      },
      grossGroupRevenue: 5000,
      billedStudentsCount: 20,
      executedSessionsCount: 10,
      existingDue: {
        isLocked: true,
        executedSessionsCount: 8,
        studentsCount: 12,
        grossGroupRevenue: 2160,
        teacherAmount: 1200,
        centerAmount: 960,
        calculationBreakdown: 'Frozen split',
      },
    });

    expect(result.isLocked).toBe(true);
    expect(result.teacherAmount).toBe(1200);
    expect(result.centerAmount).toBe(960);
    expect(result.grossGroupRevenue).toBe(2160);
  });

  it('calculates teacher and center shares accurately even when executedSessionsCount is 0 for billed monthly revenue', () => {
    const fixedStudent = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        monthlyPrice: 200,
        teacherSharePerStudent: 120,
        centerSharePerStudent: 80,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 2400,
      billedStudentsCount: 12,
      executedSessionsCount: 0,
    });
    expect(fixedStudent.teacherAmount).toBe(1440);
    expect(fixedStudent.centerAmount).toBe(960);
    expect(fixedStudent.teacherAmount + fixedStudent.centerAmount).toBe(2400);

    const ratio = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 200,
        teacherSharePerStudent: 120,
        centerSharePerStudent: 80,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 1000,
      billedStudentsCount: 5,
      executedSessionsCount: 0,
    });
    expect(ratio.teacherAmount).toBe(600);
    expect(ratio.centerAmount).toBe(400);
    expect(ratio.teacherAmount + ratio.centerAmount).toBe(1000);

    const customPct = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
        monthlyPrice: 200,
        teacherSharePerStudent: 0,
        centerSharePerStudent: 0,
        teacherPercentage: 70,
      },
      grossGroupRevenue: 3000,
      billedStudentsCount: 15,
      executedSessionsCount: 0,
    });
    expect(customPct.teacherAmount).toBe(2100);
    expect(customPct.centerAmount).toBe(900);

    const perSession = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
        monthlyPrice: 200,
        teacherSharePerStudent: 250,
        centerSharePerStudent: 0,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 1500,
      billedStudentsCount: 10,
      executedSessionsCount: 0,
    });
    expect(perSession.teacherAmount).toBe(0);
    expect(perSession.centerAmount).toBe(1500);
  });

  it('calculates FIXED_PER_SESSION and leaves remainder of revenue to the center', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
        monthlyPrice: 200,
        teacherSharePerStudent: 250, // 250 EGP per session
        centerSharePerStudent: 0,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 1500,
      billedStudentsCount: 10,
      executedSessionsCount: 4,
    });

    // 4 sessions * 250 EGP = 1000 EGP to teacher; 1500 - 1000 = 500 EGP to center
    expect(result.teacherAmount).toBe(1000);
    expect(result.centerAmount).toBe(500);
    expect(result.teacherAmount + result.centerAmount).toBe(1500);
  });

  it('safely handles zero denominator and negative gross inputs without throwing or NaN', () => {
    const result = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 0,
        teacherSharePerStudent: 0,
        centerSharePerStudent: 0,
        teacherPercentage: 0,
      },
      grossGroupRevenue: -100,
      billedStudentsCount: 0,
      executedSessionsCount: 0,
    });

    expect(result.teacherAmount).toBe(0);
    expect(result.centerAmount).toBe(0);
    expect(result.grossGroupRevenue).toBe(0);
  });

  it('allocates remainder cleanly to the center when centerShare is omitted in FIXED_PER_STUDENT or ACTUAL_ATTENDANCE_RATIO', () => {
    const fixedStudentOmittedCenter = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        monthlyPrice: 200,
        teacherSharePerStudent: 120,
        centerSharePerStudent: 0, // Admin omitted explicit center share
        teacherPercentage: 0,
      },
      grossGroupRevenue: 2000,
      billedStudentsCount: 10,
      executedSessionsCount: 4,
    });
    // Teacher gets 10 * 120 = 1200 EGP; Center gets remainder 2000 - 1200 = 800 EGP
    expect(fixedStudentOmittedCenter.teacherAmount).toBe(1200);
    expect(fixedStudentOmittedCenter.centerAmount).toBe(800);
    expect(fixedStudentOmittedCenter.teacherAmount + fixedStudentOmittedCenter.centerAmount).toBe(2000);

    const ratioOmittedCenter = calculateGroupRevenueSplit({
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        monthlyPrice: 500,
        teacherSharePerStudent: 350,
        centerSharePerStudent: 0,
        teacherPercentage: 0,
      },
      grossGroupRevenue: 1000,
      billedStudentsCount: 2,
      executedSessionsCount: 4,
    });
    // Teacher gets (1000 * 350) / 500 = 700 EGP; Center gets remainder 1000 - 700 = 300 EGP
    expect(ratioOmittedCenter.teacherAmount).toBe(700);
    expect(ratioOmittedCenter.centerAmount).toBe(300);
    expect(ratioOmittedCenter.teacherAmount + ratioOmittedCenter.centerAmount).toBe(1000);
  });
});

it('accounts for advance revenue when the teacher is paid per executed session', () => {
  const split = calculateGroupRevenueSplit({
    policy: {
      revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
      monthlyPrice: 200,
      teacherSharePerStudent: 40,
      centerSharePerStudent: 0,
      teacherPercentage: 0,
    },
    grossGroupRevenue: 200, billedStudentsCount: 1, executedSessionsCount: 0,
  });
  expect([split.teacherAmount, split.centerAmount]).toEqual([0, 200]);
});

it('derives effectiveCenterShare from monthlyPrice - teacherShare under CENTER_FIRST when centerSharePerStudent is 0', () => {
  const split = calculateGroupRevenueSplit({
    policy: {
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      monthlyPrice: 150,
      teacherSharePerStudent: 100,
      centerSharePerStudent: 0,
      teacherPercentage: 0,
    },
    grossGroupRevenue: 80,
    billedStudentsCount: 1,
    executedSessionsCount: 2,
    partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
    studentPaidAmounts: [80],
  });
  // Derived centerShare = 150 - 100 = 50 -> Center 50, Teacher 30
  expect(split.centerAmount).toBe(50);
  expect(split.teacherAmount).toBe(30);
});
