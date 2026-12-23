import {
  GroupRevenueSplitMethod,
  PartialPaymentSplitPriority,
} from '@edu-center/shared';
import { describe, expect, it } from 'vitest';
import { computeStudentRecordShare } from './student-record-shares.helper';

describe('computeStudentRecordShare', () => {
  it('returns actual recorded teacher/center share when student has paid', () => {
    const res = computeStudentRecordShare({
      totalDue: 200,
      totalPaid: 200,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        teacherShare: 160,
        centerShare: 40,
        teacherPercentage: 0,
        partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      },
      allocation: {
        paidGross: 200,
        recordedTeacherAmount: 160,
        hasRecordedTeacherShare: true,
        hasPerSessionAlloc: false,
        maxSessionRate: null,
      },
    });

    expect(res).toEqual({
      teacherAmount: 160,
      centerAmount: 40,
      shareSource: 'ACTUAL',
      sessionRate: null,
      isPerSessionSplit: false,
    });
  });

  it('computes expected teacher/center share on totalDue for unpaid rows (e.g. 1600 EGP due, 0 paid)', () => {
    const res = computeStudentRecordShare({
      totalDue: 1600,
      totalPaid: 0,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_STUDENT,
        teacherShare: 1200,
        centerShare: 400,
        teacherPercentage: 0,
        partialPaymentSplitPriority: PartialPaymentSplitPriority.TEACHER_FIRST,
      },
    });

    expect(res).toEqual({
      teacherAmount: 1200,
      centerAmount: 400,
      shareSource: 'EXPECTED',
      sessionRate: null,
      isPerSessionSplit: false,
    });
  });

  it('computes percentage split cleanly for unpaid rows under CUSTOM_PERCENTAGE', () => {
    const res = computeStudentRecordShare({
      totalDue: 1600,
      totalPaid: 0,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
        teacherShare: 0,
        centerShare: 0,
        teacherPercentage: 75,
        partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      },
    });

    expect(res).toEqual({
      teacherAmount: 1200,
      centerAmount: 400,
      shareSource: 'EXPECTED',
      sessionRate: null,
      isPerSessionSplit: false,
    });
  });

  it('flags FIXED_PER_SESSION groups as PER_SESSION with sessionRate instead of misleading per-student amounts', () => {
    const res = computeStudentRecordShare({
      totalDue: 300,
      totalPaid: 300,
      policy: {
        revenueSplitMethod: GroupRevenueSplitMethod.FIXED_PER_SESSION,
        teacherShare: 500,
        centerShare: 0,
        teacherPercentage: 0,
        partialPaymentSplitPriority: PartialPaymentSplitPriority.CENTER_FIRST,
      },
    });

    expect(res).toEqual({
      teacherAmount: null,
      centerAmount: null,
      shareSource: 'PER_SESSION',
      sessionRate: 500,
      isPerSessionSplit: true,
    });
  });
});
