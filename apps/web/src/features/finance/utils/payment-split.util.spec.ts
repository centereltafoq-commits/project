import { describe, expect, it } from 'vitest';
import { GroupRevenueSplitMethod, PartialPaymentSplitPriority } from '@edu-center/shared';
import { computePaymentSplitPreview } from './payment-split.util';

describe('computePaymentSplitPreview', () => {
  it('derives centerShare from monthlyPrice - teacherShare under CENTER_FIRST when centerSharePerStudent is 0', () => {
    // monthlyPrice = 150, teacherShare = 100, centerShare = 0 (derived 50).
    // Payment = 80 -> Center takes 50 first, Teacher takes 30.
    const res = computePaymentSplitPreview(
      80,
      {
        monthlyPrice: '150.00',
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        teacherSharePerStudent: '100.00',
        centerSharePerStudent: '0.00',
      },
      PartialPaymentSplitPriority.CENTER_FIRST,
      0,
    );

    expect(res).toEqual({
      teacherAmount: 30,
      centerAmount: 50,
      isPerSession: false,
    });
  });

  it('respects alreadyPaidInGroup and allocatedTeacherAmount on second installment with derived centerShare', () => {
    const res = computePaymentSplitPreview(
      70,
      {
        monthlyPrice: 150,
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        teacherSharePerStudent: 100,
        centerSharePerStudent: 0,
      },
      PartialPaymentSplitPriority.CENTER_FIRST,
      80,
      30,
    );

    expect(res).toEqual({
      teacherAmount: 70,
      centerAmount: 0,
      isPerSession: false,
    });
  });

  it('handles proportional ACTUAL_ATTENDANCE_RATIO fallback when priority is non-priority mode', () => {
    const res = computePaymentSplitPreview(
      126,
      {
        monthlyPrice: 180,
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        teacherSharePerStudent: 100,
        centerSharePerStudent: 80,
      },
      'PROPORTIONAL',
    );

    expect(res).toEqual({
      teacherAmount: 70,
      centerAmount: 56,
      isPerSession: false,
    });
  });
});
