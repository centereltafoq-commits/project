import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FullMonthAbsencePolicy,
  GroupRevenueSplitMethod,
  PERMISSIONS,
  SystemRole,
} from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { GroupsService } from './groups.service';

describe('GroupsService - Classroom Unassigned Rule, Conflict Validation & RBAC Masking', () => {
  let service: GroupsService;
  let mockRepo: any;
  let mockMutationRepo: any;
  let mockAudit: any;
  let mockSettlement: any;

  const ownerActor: AuthenticatedUser = {
    id: 'owner-1',
    email: 'owner@center.com',
    fullName: 'Owner',
    roleCode: SystemRole.OWNER,
    permissions: [],
  };

  const samplePolicy = {
    revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
    teacherSharePerStudent: 240,
    centerSharePerStudent: 80,
    teacherPercentage: 75,
    fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
    fullAbsenceFixedFee: 0,
    chargeExcusedAbsence: false,
  };

  beforeEach(() => {
    mockRepo = {
      findByCode: vi.fn().mockResolvedValue(null),
      findActiveGroupsByTeacher: vi.fn().mockResolvedValue([]),
      findPaginated: vi.fn().mockResolvedValue({
        rows: [
          {
            id: 'grp-1',
            name: 'فيزياء 3ث',
            teacherSharePerStudent: '240.00',
            centerSharePerStudent: '80.00',
            teacherPercentage: '75.00',
          },
        ],
        total: 1,
        page: 1,
        limit: 25,
        summary: {
          totalGroups: 10,
          activeGroups: 8,
          inactiveGroups: 2,
          totalActiveEnrollments: 120,
        },
      }),
      findDetailById: vi.fn().mockResolvedValue({
        id: 'grp-1',
        groupCode: 'GRP-1001',
        name: 'فيزياء 3ث',
        primaryTeacherId: 'tch-1',
        defaultClassroomId: null,
        monthlySessionsCount: 8,
        monthlyPrice: '320.00',
        isActive: true,
        scheduleSlots: [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00', classroomId: null }],
        financialPolicy: {
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: '240.00',
          centerSharePerStudent: '80.00',
          teacherPercentage: '75.00',
        },
        assistants: [
          {
            linkId: 'lnk-1',
            assistantId: 'ast-1',
            fullName: 'أحمد المساعد',
            defaultRate: '15.00',
            overrideRateValue: '20.00',
          },
        ],
      }),
      getLookups: vi.fn().mockResolvedValue({
        teachers: [{ id: 'tch-1', fullName: 'د. طارق' }],
        assistants: [{ id: 'ast-1', fullName: 'أحمد', rateValue: '15.00' }],
        students: [{ id: 'std-1', fullName: 'يوسف', studentCode: 'STD-1' }],
      }),
    };

    mockMutationRepo = {
      createWithRelations: vi.fn().mockResolvedValue({ id: 'grp-1' }),
      updateWithRelations: vi.fn().mockResolvedValue({ id: 'grp-1' }),
    };

    mockAudit = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    mockSettlement = {
      recalculateMonth: vi.fn().mockResolvedValue({ updatedCount: 1 }),
    };

    service = new GroupsService(mockRepo, mockMutationRepo, mockAudit, mockSettlement);
  });

  it('never assigns a classroom upon group creation even if classroom IDs are passed in DTO', async () => {
    await service.create(
      {
        name: 'فيزياء 3ث',
        subject: 'فيزياء',
        gradeLevel: 'الثالث الثانوي',
        primaryTeacherId: 'tch-1',
        defaultClassroomId: 'room-should-be-ignored',
        monthlySessionsCount: 8,
        monthlyPrice: 320,
        scheduleSlots: [
          {
            dayOfWeek: 6,
            startTime: '16:00',
            endTime: '18:00',
            classroomId: 'room-should-be-ignored',
          },
        ],
        financialPolicy: samplePolicy,
      },
      ownerActor,
    );

    expect(mockMutationRepo.createWithRelations).toHaveBeenCalledWith(
      expect.objectContaining({
        groupData: expect.objectContaining({
          defaultClassroomId: null,
          scheduleSlots: [
            {
              dayOfWeek: 6,
              startTime: '16:00',
              endTime: '18:00',
              classroomId: null,
            },
          ],
        }),
      }),
    );
  });

  it('rejects invalid slot time range or self-overlapping slots in the same group', async () => {
    await expect(
      service.create(
        {
          name: 'مجموعة وقت خاطئ',
          subject: 'كيمياء',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          monthlySessionsCount: 8,
          monthlyPrice: 320,
          scheduleSlots: [{ dayOfWeek: 0, startTime: '18:00', endTime: '16:00' }],
          financialPolicy: samplePolicy,
        },
        ownerActor,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.create(
        {
          name: 'مجموعة متداخلة ذاتياً',
          subject: 'كيمياء',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          monthlySessionsCount: 8,
          monthlyPrice: 320,
          scheduleSlots: [
            { dayOfWeek: 0, startTime: '15:00', endTime: '17:00' },
            { dayOfWeek: 0, startTime: '16:30', endTime: '18:30' },
          ],
          financialPolicy: samplePolicy,
        },
        ownerActor,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects group creation when primary teacher already has an overlapping active group', async () => {
    mockRepo.findActiveGroupsByTeacher.mockResolvedValueOnce([
      {
        id: 'grp-existing',
        name: 'مجموعة الفيزياء أ',
        defaultClassroomId: 'room-5',
        defaultClassroomName: 'قاعة الهدى',
        scheduleSlots: [
          { dayOfWeek: 6, startTime: '15:00', endTime: '17:00', classroomId: 'room-5' },
        ],
      },
    ]);

    let caughtError: unknown;
    try {
      await service.create(
        {
          name: 'مجموعة الفيزياء ب',
          subject: 'فيزياء',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          monthlySessionsCount: 8,
          monthlyPrice: 320,
          scheduleSlots: [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00' }],
          financialPolicy: samplePolicy,
        },
        ownerActor,
      );
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(ConflictException);
    expect((caughtError as ConflictException).getResponse()).toMatchObject({
      conflictType: 'TEACHER_SCHEDULE_CONFLICT',
      conflictingGroupId: 'grp-existing',
      conflictingGroupName: 'مجموعة الفيزياء أ',
      conflictingClassroomId: 'room-5',
      conflictingClassroomName: 'قاعة الهدى',
      message: expect.stringContaining('قاعة الهدى'),
    });
  });

  it('masks revenue split fields and assistant rates for users without FINANCE_VIEW or GROUPS_MANAGE', async () => {
    const viewOnlyActor: AuthenticatedUser = {
      id: 'emp-1',
      email: 'emp@center.com',
      fullName: 'Attendance Employee',
      roleCode: SystemRole.ATTENDANCE_EMPLOYEE,
      permissions: [PERMISSIONS.GROUPS_VIEW],
    };

    const listResult = await service.list({}, viewOnlyActor);
    expect(listResult.data[0]?.teacherSharePerStudent).toBeNull();
    expect(listResult.data[0]?.centerSharePerStudent).toBeNull();
    expect(listResult.data[0]?.teacherPercentage).toBeNull();

    const detailResult = await service.getById('grp-1', viewOnlyActor);
    expect(detailResult.financialPolicy?.teacherSharePerStudent).toBe('0.00');
    expect(detailResult.assistants[0]?.defaultRate).toBe('0.00');
    expect(detailResult.assistants[0]?.overrideRateValue).toBeNull();

    const lookups = await service.getLookups(viewOnlyActor);
    expect(lookups.teachers).toHaveLength(0);
    expect(lookups.assistants).toHaveLength(0);
    expect(lookups.students).toHaveLength(0);

    const managerActor: AuthenticatedUser = {
      id: 'mgr-1',
      email: 'mgr@center.com',
      fullName: 'Manager',
      roleCode: SystemRole.MANAGER,
      permissions: [PERMISSIONS.GROUPS_VIEW, PERMISSIONS.GROUPS_MANAGE],
    };
    const managerLookups = await service.getLookups(managerActor);
    expect(managerLookups.teachers).toHaveLength(1);
    expect(managerLookups.assistants).toHaveLength(1);
  });

  it('rejects financial policy when teacherSharePerStudent + centerSharePerStudent exceeds monthlyPrice', async () => {
    await expect(
      service.create(
        {
          name: 'مجموعة أنصبة متجاوزة',
          subject: 'كيمياء',
          gradeLevel: 'الثالث الثانوي',
          primaryTeacherId: 'tch-1',
          monthlySessionsCount: 8,
          monthlyPrice: 320,
          scheduleSlots: [{ dayOfWeek: 2, startTime: '14:00', endTime: '16:00' }],
          financialPolicy: {
            ...samplePolicy,
            teacherSharePerStudent: 245,
            centerSharePerStudent: 80,
          },
        },
        ownerActor,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('includes group and enrollment counts summary in list response', async () => {
    const res = await service.list({ page: 1, limit: 25 }, ownerActor);
    expect(res.summary).toEqual({
      totalGroups: 10,
      activeGroups: 8,
      inactiveGroups: 2,
      totalActiveEnrollments: 120,
    });
  });

  it('hard-deletes a group when it has no financial history and records audit log', async () => {
    mockMutationRepo.getDeleteImpact = vi.fn().mockResolvedValue({
      enrollmentsCount: 2,
      activeEnrollmentsCount: 2,
      sessionsCount: 1,
      completedSessionsCount: 0,
      paymentAllocationsCount: 0,
      teacherPayoutsCount: 0,
      closedOrPaidRecordsCount: 0,
      canHardDelete: true,
      reasons: [],
    });
    mockMutationRepo.hardDeleteGroupTx = vi.fn().mockResolvedValue(undefined);

    const res = await service.deleteGroup('grp-1', ownerActor);
    expect(res.deleted).toBe(true);
    expect(mockMutationRepo.hardDeleteGroupTx).toHaveBeenCalledWith('grp-1');
    expect(mockAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE_GROUP', entityId: 'grp-1' }),
    );
  });

  it('blocks hard delete with ConflictException when financial history exists and supports cancelGroup instead', async () => {
    mockMutationRepo.getDeleteImpact = vi.fn().mockResolvedValue({
      enrollmentsCount: 5,
      activeEnrollmentsCount: 5,
      sessionsCount: 4,
      completedSessionsCount: 4,
      paymentAllocationsCount: 3,
      teacherPayoutsCount: 0,
      closedOrPaidRecordsCount: 0,
      canHardDelete: false,
      reasons: ['يوجد 3 إيصال/تخصيص تحصيل مرتبط بهذه المجموعة'],
    });
    mockMutationRepo.hardDeleteGroupTx = vi.fn();
    mockMutationRepo.cancelGroupTx = vi.fn().mockResolvedValue({
      cancelledEnrollmentsCount: 5,
      cancelledSessionsCount: 2,
    });

    await expect(service.deleteGroup('grp-1', ownerActor)).rejects.toThrow(/لا يمكن الحذف النهائي/);
    expect(mockMutationRepo.hardDeleteGroupTx).not.toHaveBeenCalled();

    const cancelled = await service.cancelGroup('grp-1', ownerActor);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.cancelledEnrollmentsCount).toBe(5);
    expect(mockAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CANCEL_GROUP', entityId: 'grp-1' }),
    );
  });

  it('forwards applyPriceToCustomEnrollments and recalculates open months on group price update', async () => {
    mockRepo.findOpenMonthsFrom = vi.fn().mockResolvedValue(['2026-12', '2027-01']);

    await service.update(
      'grp-1',
      {
        monthlyPrice: 240,
        monthlySessionsCount: 4,
        applyPriceToCustomEnrollments: true,
        financialPolicy: {
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 200,
          centerSharePerStudent: 40,
          teacherPercentage: 0,
        },
      },
      ownerActor,
    );

    expect(mockMutationRepo.updateWithRelations).toHaveBeenCalledWith(
      'grp-1',
      expect.objectContaining({
        monthlyPrice: '240.00',
        monthlySessionsCount: 4,
        calculatedSessionPrice: '60.00',
      }),
      expect.anything(),
      undefined,
      undefined,
      undefined,
      expect.objectContaining({
        applyPriceToCustomEnrollments: true,
        actorUserId: 'owner-1',
      }),
    );
    expect(mockSettlement.recalculateMonth).toHaveBeenCalledWith('2026-12');
    expect(mockSettlement.recalculateMonth).toHaveBeenCalledWith('2027-01');
  });

  it('materializes current month before snapshotting and uses next month boundary when priceEffectiveNextMonth is true', async () => {
    const callOrder: string[] = [];
    mockSettlement.recalculateMonth = vi.fn(async (ym: string) => {
      callOrder.push(`recalc:${ym}`);
      return {};
    });
    mockMutationRepo.updateWithRelations = vi.fn(async (...args: unknown[]) => {
      const pricingOpts = args[6] as { currentYm?: string };
      callOrder.push(`update:before=${pricingOpts?.currentYm}`);
    });
    mockRepo.findOpenMonthsFrom = vi.fn(async (_id: string, fromYm: string) => {
      callOrder.push(`findOpenFrom:${fromYm}`);
      return [];
    });

    await service.update(
      'grp-1',
      {
        monthlyPrice: 360,
        monthlySessionsCount: 4,
        priceEffectiveNextMonth: true,
      },
      ownerActor,
    );

    const updateIdx = callOrder.findIndex((c) => c.startsWith('update:'));
    expect(updateIdx).toBeGreaterThan(0);
    expect(callOrder[0]).toMatch(/^recalc:\d{4}-\d{2}$/);
    const findIdx = callOrder.findIndex((c) => c.startsWith('findOpenFrom:'));
    expect(findIdx).toBeGreaterThan(updateIdx);
  });

  it('skips enrollment price sync and prior-month snapshotting when group price and sessions are unchanged', async () => {
    mockRepo.findDetailById = vi.fn().mockResolvedValue({
      id: 'grp-1',
      name: 'فيزياء 3ث',
      primaryTeacherId: 'tea-1',
      monthlyPrice: '320.00',
      monthlySessionsCount: 4,
      calculatedSessionPrice: '80.00',
      isActive: true,
      scheduleSlots: [],
      assistants: [],
      financialPolicy: samplePolicy,
    });

    await service.update(
      'grp-1',
      {
        name: 'فيزياء 3ث — معدل',
        monthlyPrice: 320,
        monthlySessionsCount: 4,
      },
      ownerActor,
    );

    expect(mockMutationRepo.updateWithRelations).toHaveBeenCalledWith(
      'grp-1',
      expect.not.objectContaining({ monthlyPrice: expect.anything() }),
      undefined,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ syncEnrollmentPricing: false }),
    );
    expect(mockSettlement.recalculateMonth).not.toHaveBeenCalled();
  });

  it('defers recalculation to next month even when financialPolicy split shares change alongside priceEffectiveNextMonth', async () => {
    mockRepo.findOpenMonthsFrom = vi.fn().mockResolvedValue(['2027-01']);

    await service.update(
      'grp-1',
      {
        monthlyPrice: 360,
        monthlySessionsCount: 8,
        priceEffectiveNextMonth: true,
        financialPolicy: {
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 270,
          centerSharePerStudent: 90,
          teacherPercentage: 75,
        },
      },
      ownerActor,
    );

    const recalcCalls = mockSettlement.recalculateMonth.mock.calls.map((c: unknown[]) => c[0]);
    expect(recalcCalls).toHaveLength(2);
    // First call materializes current month before snapshotting; second call only recalculates next month
    expect(recalcCalls[1]).toBe('2027-01');
    expect(mockRepo.findOpenMonthsFrom).toHaveBeenCalledWith(
      'grp-1',
      expect.not.stringMatching(new RegExp(`^${recalcCalls[0]}$`)),
    );
  });

  it('keeps priceEffectiveNextMonth deferred when existing policy has fullAbsenceFixedFee and update omits optional absence fields', async () => {
    mockRepo.findDetailById = vi.fn().mockResolvedValue({
      id: 'grp-1',
      groupCode: 'GRP-1001',
      name: 'فيزياء 3ث',
      primaryTeacherId: 'tch-1',
      defaultClassroomId: null,
      monthlySessionsCount: 8,
      monthlyPrice: '320.00',
      isActive: true,
      scheduleSlots: [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00', classroomId: null }],
      financialPolicy: {
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        teacherSharePerStudent: '240.00',
        centerSharePerStudent: '80.00',
        teacherPercentage: '75.00',
        fullMonthAbsencePolicy: FullMonthAbsencePolicy.CHARGE_FIXED_RESERVATION_FEE,
        fullAbsenceFixedFee: '50.00',
        chargeExcusedAbsence: true,
      },
      assistants: [],
    });
    mockRepo.findOpenMonthsFrom = vi.fn().mockResolvedValue(['2027-01']);

    await service.update(
      'grp-1',
      {
        monthlyPrice: 360,
        monthlySessionsCount: 8,
        priceEffectiveNextMonth: true,
        financialPolicy: {
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 270,
          centerSharePerStudent: 90,
        },
      },
      ownerActor,
    );

    const recalcCalls = mockSettlement.recalculateMonth.mock.calls.map((c: unknown[]) => c[0]);
    expect(recalcCalls).toHaveLength(2);
    expect(recalcCalls[1]).toBe('2027-01');
    expect(mockRepo.findOpenMonthsFrom).toHaveBeenCalledWith(
      'grp-1',
      expect.not.stringMatching(new RegExp(`^${recalcCalls[0]}$`)),
    );
  });

  it('forwards resyncCurrentMonthPolicySplits and recalculates current month even when policy values were already saved', async () => {
    mockRepo.findOpenMonthsFrom = vi.fn().mockResolvedValue(['2026-12']);

    await service.update(
      'grp-1',
      {
        applyPolicySplitToCurrentMonthPayments: true,
      },
      ownerActor,
    );

    expect(mockMutationRepo.updateWithRelations).toHaveBeenCalledWith(
      'grp-1',
      expect.any(Object),
      undefined,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({
        resyncCurrentMonthPolicySplits: expect.objectContaining({
          primaryTeacherId: 'tch-1',
          monthlyPrice: 320,
          policy: expect.objectContaining({
            teacherSharePerStudent: 240,
            centerSharePerStudent: 80,
          }),
        }),
      }),
    );
    expect(mockSettlement.recalculateMonth).toHaveBeenCalledWith('2026-12');
  });

  it('rejects conflicting priceEffectiveNextMonth and applyPolicySplitToCurrentMonthPayments flags', async () => {
    await expect(
      service.update(
        'grp-1',
        {
          monthlyPrice: 360,
          priceEffectiveNextMonth: true,
          applyPolicySplitToCurrentMonthPayments: true,
        },
        ownerActor,
      ),
    ).rejects.toThrow(/لا يمكن تفعيل تثبيت الشهر الحالي وإعادة توزيع إيصالاته/);
    expect(mockMutationRepo.updateWithRelations).not.toHaveBeenCalled();
  });
});
