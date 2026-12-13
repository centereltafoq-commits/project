import { describe, expect, it } from 'vitest';
import {
  AttendanceStatus,
  EnrollmentStatus,
  FullMonthAbsencePolicy,
  GroupRevenueSplitMethod,
  SessionStatus,
} from '@edu-center/shared';
import { buildStaffSettlementBatch } from './staff-batch.builder';
import { buildStudentSettlementBatch } from './student-batch.builder';
import { MonthlySettlementSnapshot } from '../repositories/monthly-settlement-read.repository';

function createBaseSnapshot(
  overrides: Partial<MonthlySettlementSnapshot> = {},
): MonthlySettlementSnapshot {
  return {
    allGroups: [],
    allPolicies: [],
    allGroupAssistants: [],
    monthEnrollments: [],
    monthExplicitBillings: [],
    monthSessions: [],
    sessionAttendances: [],
    activeAssistants: [],
    existingStudentRecords: [],
    existingTeacherDues: [],
    existingTeacherRecords: [],
    existingAssistantDues: [],
    existingAssistantRecords: [],
    allocationsAgg: [],
    teacherPayoutsAgg: [],
    assistantPayoutsAgg: [],
    ...overrides,
  };
}

describe('buildStudentSettlementBatch — automatic monthly billing & exit rules', () => {
  it('immediately generates full monthly due row for an active enrollment even with zero executed sessions', () => {
    const snap = createBaseSnapshot({
      allGroups: [
        {
          id: 'grp-1',
          groupCode: 'GRP-1001',
          name: 'فيزياء 3ث',
          subject: 'فيزياء',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          defaultClassroomId: null,
          monthlyPrice: '100.00',
          monthlySessionsCount: 4,
          calculatedSessionPrice: '25.00',
          maxStudents: 30,
          scheduleSlots: [],
          isActive: true,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      monthEnrollments: [
        {
          id: 'enr-1',
          studentId: 'stu-1',
          groupId: 'grp-1',
          startDate: '2026-11-19',
          endDate: null,
          agreedMonthlyPrice: '100.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '25.00',
          status: EnrollmentStatus.ACTIVE,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const batch = buildStudentSettlementBatch('2026-11', snap);
    expect(batch.studentRows).toHaveLength(1);
    expect(batch.studentRows[0]).toMatchObject({
      studentId: 'stu-1',
      groupId: 'grp-1',
      yearMonth: '2026-11',
      totalDue: '100.00',
      totalPaid: '0.00',
      remainingBalance: '100.00',
      isClosed: false,
    });
    expect(batch.groupRevenueMap.get('grp-1') ?? 0).toBe(0);
    expect(batch.groupEnrolledStudentsMap.get('grp-1')).toBe(1);
  });

  it('clears the current month fee when a student exits (CANCELLED) during that same month', () => {
    const snap = createBaseSnapshot({
      monthEnrollments: [
        {
          id: 'enr-1',
          studentId: 'stu-1',
          groupId: 'grp-1',
          startDate: '2026-11-01',
          endDate: '2026-11-19',
          agreedMonthlyPrice: '100.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '25.00',
          status: EnrollmentStatus.CANCELLED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      existingStudentRecords: [
        {
          id: 'rec-1',
          studentId: 'stu-1',
          groupId: 'grp-1',
          yearMonth: '2026-11',
          totalGroupSessions: 0,
          eligibleSessions: 0,
          presentCount: 0,
          absentCount: 0,
          excusedCount: 0,
          makeupAttendedCount: 0,
          sessionPriceSnapshot: '25.00',
          extraMakeupFees: '0.00',
          totalDue: '100.00',
          totalPaid: '0.00',
          remainingBalance: '100.00',
          isClosed: false,
          closedAt: null,
          updatedAt: new Date(),
        },
      ],
      monthSessions: [
        {
          id: 'ses-1',
          groupId: 'grp-1',
          teacherId: 'tch-1',
          classroomId: null,
          sessionDate: '2026-11-05',
          yearMonth: '2026-11',
          startTime: '14:00',
          endTime: '16:00',
          status: SessionStatus.COMPLETED,
          topic: null,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      sessionAttendances: [
        {
          id: 'att-1',
          sessionId: 'ses-1',
          studentId: 'stu-1',
          status: AttendanceStatus.PRESENT,
          notes: null,
          recordedByUserId: 'usr-1',
          updatedByUserId: null,
          recordedAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const batch = buildStudentSettlementBatch('2026-11', snap);
    expect(batch.studentRows).toHaveLength(1);
    expect(batch.studentRows[0]).toMatchObject({
      studentId: 'stu-1',
      totalDue: '0.00',
      totalPaid: '0.00',
      remainingBalance: '0.00',
      presentCount: 1,
    });
    expect(batch.groupRevenueMap.get('grp-1') ?? 0).toBe(0);
  });

  it('preserves month 11 due when student leaves in month 12, while clearing month 12 fee', () => {
    const enrollment = {
      id: 'enr-1',
      studentId: 'stu-2',
      groupId: 'grp-1',
      startDate: '2026-11-01',
      endDate: '2026-12-04',
      agreedMonthlyPrice: '100.00',
      agreedSessionsCount: 4,
      agreedSessionPrice: '25.00',
      status: EnrollmentStatus.CANCELLED,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const novBatch = buildStudentSettlementBatch(
      '2026-11',
      createBaseSnapshot({ monthEnrollments: [enrollment] }),
    );
    expect(novBatch.studentRows).toHaveLength(1);
    expect(novBatch.studentRows[0]).toMatchObject({
      yearMonth: '2026-11',
      totalDue: '100.00',
      remainingBalance: '100.00',
    });

    const decBatch = buildStudentSettlementBatch(
      '2026-12',
      createBaseSnapshot({ monthEnrollments: [enrollment] }),
    );
    expect(decBatch.studentRows).toHaveLength(0);
    expect(decBatch.groupRevenueMap.get('grp-1') ?? 0).toBe(0);
  });

  it('preserves paid balance for cancelled enrollment when prior payment exists', () => {
    const snap = createBaseSnapshot({
      monthEnrollments: [
        {
          id: 'enr-1',
          studentId: 'stu-3',
          groupId: 'grp-1',
          startDate: '2026-11-01',
          endDate: '2026-11-10',
          agreedMonthlyPrice: '320.00',
          agreedSessionsCount: 8,
          agreedSessionPrice: '40.00',
          status: EnrollmentStatus.CANCELLED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      allocationsAgg: [
        {
          studentId: 'stu-3',
          groupId: 'grp-1',
          paidSum: '10.00',
        },
      ],
    });

    const batch = buildStudentSettlementBatch('2026-11', snap);
    expect(batch.studentRows).toHaveLength(1);
    expect(batch.studentRows[0]).toMatchObject({
      totalDue: '0.00',
      totalPaid: '10.00',
      remainingBalance: '0.00',
    });
  });

  it('prefers active enrollment when both cancelled and active enrollments exist in same month', () => {
    const snap = createBaseSnapshot({
      monthEnrollments: [
        {
          id: 'enr-old',
          studentId: 'stu-4',
          groupId: 'grp-1',
          startDate: '2026-11-01',
          endDate: '2026-11-03',
          agreedMonthlyPrice: '200.00',
          agreedSessionsCount: 8,
          agreedSessionPrice: '25.00',
          status: EnrollmentStatus.CANCELLED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-new',
          studentId: 'stu-4',
          groupId: 'grp-1',
          startDate: '2026-11-05',
          endDate: null,
          agreedMonthlyPrice: '320.00',
          agreedSessionsCount: 8,
          agreedSessionPrice: '40.00',
          status: EnrollmentStatus.ACTIVE,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      monthSessions: [
        {
          id: 'ses-2',
          groupId: 'grp-1',
          teacherId: 'tch-1',
          classroomId: null,
          sessionDate: '2026-11-06',
          yearMonth: '2026-11',
          startTime: '14:00',
          endTime: '16:00',
          status: SessionStatus.COMPLETED,
          topic: null,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      sessionAttendances: [
        {
          id: 'att-2',
          sessionId: 'ses-2',
          studentId: 'stu-4',
          status: AttendanceStatus.PRESENT,
          notes: null,
          recordedByUserId: 'usr-1',
          updatedByUserId: null,
          recordedAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const batch = buildStudentSettlementBatch('2026-11', snap);
    expect(batch.studentRows[0]).toMatchObject({
      sessionPriceSnapshot: '40.00',
      totalDue: '320.00',
      presentCount: 1,
    });
  });

  it('computes exact student dues, teacher share, and center share for an explicitly activated past month (Oct from Dec) with zero Nov spillover and clean undo', () => {
    const groupRow = {
      id: 'grp-oct',
      groupCode: 'GRP-OCT',
      name: 'كيمياء 3ث',
      subject: 'كيمياء',
      gradeLevel: 'الثالث الثانوي',
      primaryTeacherId: 'tch-oct',
      defaultClassroomId: null,
      monthlyPrice: '200.00',
      monthlySessionsCount: 8,
      calculatedSessionPrice: '25.00',
      maxStudents: 30,
      scheduleSlots: [],
      isActive: true,
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const policyRow = {
      id: 'pol-oct',
      groupId: 'grp-oct',
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: '120.00',
      centerSharePerStudent: '80.00',
      teacherPercentage: '0.00',
      fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
      fullAbsenceFixedFee: '0.00',
      chargeExcusedAbsence: false,
      updatedAt: new Date(),
    };
    const decEnrollments = [
      {
        id: 'enr-oct-1',
        studentId: 'stu-oct-1',
        groupId: 'grp-oct',
        startDate: '2026-12-01',
        endDate: null,
        agreedMonthlyPrice: '200.00',
        agreedSessionsCount: 8,
        agreedSessionPrice: '25.00',
        status: EnrollmentStatus.ACTIVE,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'enr-oct-2',
        studentId: 'stu-oct-2',
        groupId: 'grp-oct',
        startDate: '2026-12-01',
        endDate: null,
        agreedMonthlyPrice: '200.00',
        agreedSessionsCount: 8,
        agreedSessionPrice: '25.00',
        status: EnrollmentStatus.ACTIVE,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];

    const octSnap = createBaseSnapshot({
      allGroups: [groupRow],
      allPolicies: [policyRow],
      monthEnrollments: decEnrollments,
      monthExplicitBillings: [
        {
          id: 'mb-1',
          studentId: 'stu-oct-1',
          groupId: 'grp-oct',
          yearMonth: '2026-10',
          amount: '200.00',
          notes: null,
          createdByUserId: 'usr-1',
          createdAt: new Date(),
        },
        {
          id: 'mb-2',
          studentId: 'stu-oct-2',
          groupId: 'grp-oct',
          yearMonth: '2026-10',
          amount: '200.00',
          notes: null,
          createdByUserId: 'usr-1',
          createdAt: new Date(),
        },
      ],
      allocationsAgg: [
        { studentId: 'stu-oct-1', groupId: 'grp-oct', paidSum: '200.00' },
        { studentId: 'stu-oct-2', groupId: 'grp-oct', paidSum: '200.00' },
      ],
    });

    const octStudentBatch = buildStudentSettlementBatch('2026-10', octSnap);
    const octStaffBatch = buildStaffSettlementBatch('2026-10', octSnap, octStudentBatch);

    expect(octStudentBatch.studentRows).toHaveLength(2);
    expect(octStudentBatch.groupRevenueMap.get('grp-oct')).toBe(400);
    expect(octStudentBatch.groupBilledStudentsMap.get('grp-oct')).toBe(2);

    expect(octStaffBatch.teacherDueRows[0]).toMatchObject({
      teacherId: 'tch-oct',
      groupId: 'grp-oct',
      yearMonth: '2026-10',
      studentsCount: 2,
      grossGroupRevenue: '400.00',
      teacherAmount: '240.00',
      centerAmount: '160.00',
    });
    expect(octStaffBatch.teacherMonthlyRows[0]).toMatchObject({
      teacherId: 'tch-oct',
      yearMonth: '2026-10',
      totalDues: '240.00',
      remainingBalance: '240.00',
    });

    // November must remain completely unaffected (0 dues, 0 teacher share, 0 center share)
    const novSnap = createBaseSnapshot({
      allGroups: [groupRow],
      allPolicies: [policyRow],
      monthEnrollments: [],
      monthExplicitBillings: [],
    });
    const novStudentBatch = buildStudentSettlementBatch('2026-11', novSnap);
    const novStaffBatch = buildStaffSettlementBatch('2026-11', novSnap, novStudentBatch);
    expect(novStudentBatch.studentRows).toHaveLength(0);
    expect(novStaffBatch.teacherDueRows[0]).toMatchObject({
      grossGroupRevenue: '0.00',
      teacherAmount: '0.00',
      centerAmount: '0.00',
    });

    // Deactivating October resets student dues, teacher share, and center share cleanly back to 0.00
    const undoneOctSnap = createBaseSnapshot({
      allGroups: [groupRow],
      allPolicies: [policyRow],
      monthEnrollments: [],
      monthExplicitBillings: [],
      existingStudentRecords: octStudentBatch.studentRows.map((r, i) => ({
        id: `rec-${i}`,
        studentId: r.studentId,
        groupId: r.groupId,
        yearMonth: r.yearMonth,
        totalGroupSessions: 0,
        eligibleSessions: 0,
        presentCount: 0,
        absentCount: 0,
        excusedCount: 0,
        makeupAttendedCount: 0,
        sessionPriceSnapshot: '25.00',
        extraMakeupFees: '0.00',
        totalDue: '200.00',
        totalPaid: '0.00',
        remainingBalance: '200.00',
        isClosed: false,
        closedAt: null,
        updatedAt: new Date(),
      })),
    });
    const undoneStudentBatch = buildStudentSettlementBatch('2026-10', undoneOctSnap);
    const undoneStaffBatch = buildStaffSettlementBatch('2026-10', undoneOctSnap, undoneStudentBatch);
    expect(undoneStudentBatch.studentRows.every((r) => r.totalDue === '0.00')).toBe(true);
    expect(undoneStaffBatch.teacherDueRows[0]).toMatchObject({
      grossGroupRevenue: '0.00',
      teacherAmount: '0.00',
      centerAmount: '0.00',
    });
  });

  it('prioritizes ACTIVE and PAUSED over COMPLETED when duplicate student+group rows appear', () => {
    const snap = createBaseSnapshot({
      monthEnrollments: [
        {
          id: 'enr-completed',
          studentId: 'stu-dup',
          groupId: 'grp-1',
          startDate: '2026-11-01',
          endDate: '2026-11-10',
          agreedMonthlyPrice: '200.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '50.00',
          status: EnrollmentStatus.COMPLETED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-active',
          studentId: 'stu-dup',
          groupId: 'grp-1',
          startDate: '2026-11-11',
          endDate: null,
          agreedMonthlyPrice: '320.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '80.00',
          status: EnrollmentStatus.ACTIVE,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-completed-2',
          studentId: 'stu-dup2',
          groupId: 'grp-1',
          startDate: '2026-11-01',
          endDate: '2026-11-10',
          agreedMonthlyPrice: '200.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '50.00',
          status: EnrollmentStatus.COMPLETED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-paused-2',
          studentId: 'stu-dup2',
          groupId: 'grp-1',
          startDate: '2026-11-11',
          endDate: '2026-11-15',
          agreedMonthlyPrice: '200.00',
          agreedSessionsCount: 4,
          agreedSessionPrice: '50.00',
          status: EnrollmentStatus.PAUSED,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    });

    const batch = buildStudentSettlementBatch('2026-11', snap);
    const activeRow = batch.studentRows.find((r) => r.studentId === 'stu-dup')!;
    const pausedRow = batch.studentRows.find((r) => r.studentId === 'stu-dup2');
    expect(activeRow.totalDue).toBe('320.00');
    // PAUSED in same month waives current-month fee instead of falling back to COMPLETED
    expect(pausedRow).toBeUndefined();
  });

  it('applies group_monthly_pricings for standard enrollments while preserving custom student pricing and explicit billings, and applies monthly split policy to staff dues', () => {
    const snap = createBaseSnapshot({
      allGroups: [
        {
          id: 'grp-1',
          groupCode: 'GRP-1',
          name: 'رياضيات',
          subject: 'رياضيات',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          defaultClassroomId: null,
          monthlyPrice: '200.00',
          monthlySessionsCount: 4,
          calculatedSessionPrice: '50.00',
          maxStudents: 30,
          scheduleSlots: [],
          isActive: true,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      allPolicies: [
        {
          id: 'pol-1',
          groupId: 'grp-1',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '150.00',
          centerSharePerStudent: '50.00',
          teacherPercentage: '0.00',
          fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
          fullAbsenceFixedFee: '0.00',
          chargeExcusedAbsence: false,
          updatedAt: new Date(),
        },
      ],
      monthGroupPricings: [
        {
          id: 'gmp-mar',
          groupId: 'grp-1',
          yearMonth: '2026-03',
          monthlyPrice: '300.00',
          monthlySessionsCount: 6,
          calculatedSessionPrice: '50.00',
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '210.00',
          centerSharePerStudent: '90.00',
          teacherPercentage: '0.00',
          notes: 'مراجعة مارس',
          updatedByUserId: 'usr-1',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      monthEnrollments: [
        {
          id: 'enr-std',
          studentId: 'stu-std',
          groupId: 'grp-1',
          startDate: '2026-01-01',
          endDate: null,
          agreedMonthlyPrice: '200.00',
          hasCustomPricing: false,
          agreedSessionsCount: 4,
          agreedSessionPrice: '50.00',
          status: EnrollmentStatus.ACTIVE,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-custom',
          studentId: 'stu-custom',
          groupId: 'grp-1',
          startDate: '2026-01-01',
          endDate: null,
          agreedMonthlyPrice: '150.00',
          hasCustomPricing: true,
          agreedSessionsCount: 4,
          agreedSessionPrice: '37.50',
          status: EnrollmentStatus.ACTIVE,
          notes: 'خصم أخوة',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'enr-explicit',
          studentId: 'stu-explicit',
          groupId: 'grp-1',
          startDate: '2026-01-01',
          endDate: null,
          agreedMonthlyPrice: '200.00',
          hasCustomPricing: false,
          agreedSessionsCount: 4,
          agreedSessionPrice: '50.00',
          status: EnrollmentStatus.ACTIVE,
          notes: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      monthExplicitBillings: [
        {
          id: 'emb-1',
          studentId: 'stu-explicit',
          groupId: 'grp-1',
          yearMonth: '2026-03',
          amount: '120.00',
          notes: 'فاتورة صريحة',
          createdByUserId: 'usr-1',
          createdAt: new Date(),
        },
      ],
      allocationsAgg: [
        { studentId: 'stu-std', groupId: 'grp-1', paidSum: '300.00' },
      ],
    });

    const studentBatch = buildStudentSettlementBatch('2026-03', snap);
    const stdRow = studentBatch.studentRows.find((r) => r.studentId === 'stu-std')!;
    const customRow = studentBatch.studentRows.find((r) => r.studentId === 'stu-custom')!;
    const explicitRow = studentBatch.studentRows.find((r) => r.studentId === 'stu-explicit')!;

    expect(stdRow.totalDue).toBe('300.00');
    expect(customRow.totalDue).toBe('150.00');
    expect(explicitRow.totalDue).toBe('120.00');

    const staffBatch = buildStaffSettlementBatch('2026-03', snap, studentBatch);
    expect(staffBatch.teacherDueRows[0]).toMatchObject({
      grossGroupRevenue: '300.00',
      teacherAmount: '210.00',
      centerAmount: '90.00',
    });
  });
});
