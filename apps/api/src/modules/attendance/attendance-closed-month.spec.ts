import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceStatus, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';

describe('Attendance Closed-Month Lock Enforcement', () => {
  const actor: AuthenticatedUser = {
    id: 'usr-admin',
    email: 'admin@center.com',
    fullName: 'المدير',
    roleCode: SystemRole.OWNER,
    permissions: [],
  };

  let repository: any;
  let sheetRepository: any;
  let audit: any;
  let cache: any;
  let settlementService: any;
  let attendanceService: AttendanceService;

  beforeEach(() => {
    repository = {
      findGroupById: vi.fn().mockResolvedValue({
        id: 'grp-1',
        primaryTeacherId: 'tch-1',
        defaultClassroomId: 'cls-1',
        scheduleSlots: [],
      }),
      findSessionById: vi.fn().mockResolvedValue({
        id: 'ses-1',
        groupId: 'grp-1',
        yearMonth: '2026-11',
        sessionDate: '2026-11-12',
      }),
      checkSessionConflicts: vi.fn(),
      createSession: vi.fn(),
      findExistingGroupSessionsInMonth: vi.fn(),
      findActiveGroupsWithScheduleSlots: vi.fn().mockResolvedValue([]),
      findExistingSessionsKeysInMonth: vi.fn().mockResolvedValue([]),
      findGroupSessionsOnDate: vi.fn().mockResolvedValue([]),
      insertSessionsBatch: vi.fn().mockResolvedValue([]),
      getGroupMonthSessionProgress: vi.fn().mockResolvedValue({
        monthlySessionsCount: 4,
        completedSessionsInMonth: 1,
        sessionSequenceInMonth: 1,
      }),
    };

    sheetRepository = {
      getSessionSheetStudents: vi.fn().mockResolvedValue([]),
      findExistingAttendanceMap: vi.fn(),
      upsertSessionAttendance: vi.fn().mockResolvedValue(undefined),
      markSessionCompleted: vi.fn().mockResolvedValue({
        id: 'ses-1',
        groupId: 'grp-1',
        yearMonth: '2026-10',
        sessionDate: '2026-10-12',
        status: 'COMPLETED',
      }),
    };

    audit = { record: vi.fn().mockResolvedValue(undefined) };
    cache = { invalidatePrefix: vi.fn().mockResolvedValue(undefined) };
    settlementService = {
      assertMonthOpen: vi.fn().mockImplementation(async (yearMonth: string) => {
        if (yearMonth === '2026-11') {
          throw new ConflictException(`الشهر المالي (${yearMonth}) مغلق`);
        }
      }),
      recalculateMonth: vi.fn(),
    };

    attendanceService = new AttendanceService(
      repository,
      sheetRepository,
      audit,
      cache,
      settlementService,
    );
  });

  it('rejects creating a session in a closed month', async () => {
    await expect(
      attendanceService.createSession(
        {
          groupId: 'grp-1',
          sessionDate: '2026-11-12',
          startTime: '14:00',
          endTime: '16:00',
        },
        actor,
      ),
    ).rejects.toThrow(ConflictException);
    expect(repository.checkSessionConflicts).not.toHaveBeenCalled();
    expect(repository.createSession).not.toHaveBeenCalled();
  });

  it('rejects generating month sessions for a closed month', async () => {
    await expect(
      attendanceService.generateMonthSessions(
        {
          groupId: 'grp-1',
          yearMonth: '2026-11',
        },
        actor,
      ),
    ).rejects.toThrow(ConflictException);
    expect(repository.insertSessionsBatch).not.toHaveBeenCalled();
  });

  it('rejects recording or modifying attendance for a session in a closed month', async () => {
    await expect(
      attendanceService.recordSessionAttendance(
        'ses-1',
        {
          records: [{ studentId: 'stu-1', status: AttendanceStatus.PRESENT }],
        },
        actor,
      ),
    ).rejects.toThrow(ConflictException);
    expect(sheetRepository.upsertSessionAttendance).not.toHaveBeenCalled();
  });

  it('rejects completing a group session in a closed month', async () => {
    await expect(attendanceService.completeGroupSession('ses-1', actor)).rejects.toThrow(
      ConflictException,
    );
    expect(sheetRepository.markSessionCompleted).not.toHaveBeenCalled();
  });

  it('marks an open group session COMPLETED to advance subscription count without creating individual student attendance rows', async () => {
    repository.findSessionById.mockResolvedValueOnce({
      id: 'ses-open',
      groupId: 'grp-1',
      yearMonth: '2026-10',
      sessionDate: '2026-10-12',
      status: 'SCHEDULED',
    });
    sheetRepository.getSessionSheetStudents.mockResolvedValueOnce([
      { studentId: 'stu-1', attendanceId: null, status: null },
      { studentId: 'stu-2', attendanceId: null, status: null },
    ]);

    const result = await attendanceService.completeGroupSession('ses-open', actor);
    expect(sheetRepository.markSessionCompleted).toHaveBeenCalledWith('ses-open');
    expect(sheetRepository.upsertSessionAttendance).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'COMPLETED',
      sessionSequenceInMonth: 1,
      completedSessionsInMonth: 1,
      monthlySessionsCount: 4,
      isExtraSession: false,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'COMPLETE_GROUP_SESSION',
        entityId: 'ses-open',
        beforeData: { status: 'SCHEDULED' },
        afterData: expect.objectContaining({
          status: 'COMPLETED',
          sessionSequenceInMonth: 1,
          completedSessionsInMonth: 1,
          monthlySessionsCount: 4,
        }),
      }),
    );
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-10');
    expect(cache.invalidatePrefix).toHaveBeenCalledWith('dashboard:summary:');
  });

  it('flags extra sessions beyond monthlySessionsCount cleanly while leaving student attendance untouched', async () => {
    repository.findSessionById.mockResolvedValueOnce({
      id: 'ses-extra',
      groupId: 'grp-1',
      yearMonth: '2026-10',
      sessionDate: '2026-10-29',
      status: 'SCHEDULED',
    });
    repository.getGroupMonthSessionProgress.mockResolvedValueOnce({
      monthlySessionsCount: 4,
      completedSessionsInMonth: 5,
      sessionSequenceInMonth: 5,
    });

    const result = await attendanceService.completeGroupSession('ses-extra', actor);

    expect(sheetRepository.markSessionCompleted).toHaveBeenCalledWith('ses-extra');
    expect(sheetRepository.upsertSessionAttendance).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'COMPLETED',
      sessionSequenceInMonth: 5,
      completedSessionsInMonth: 5,
      monthlySessionsCount: 4,
      isExtraSession: true,
    });
    expect(settlementService.recalculateMonth).toHaveBeenCalledWith('2026-10');
  });

  it('rejects recording individual attendance on a CANCELLED session', async () => {
    repository.findSessionById.mockResolvedValueOnce({
      id: 'ses-cancelled',
      groupId: 'grp-1',
      yearMonth: '2026-10',
      sessionDate: '2026-10-12',
      status: 'CANCELLED',
    });

    await expect(
      attendanceService.recordSessionAttendance(
        'ses-cancelled',
        { records: [{ studentId: 'stu-1', status: AttendanceStatus.PRESENT }] },
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(sheetRepository.upsertSessionAttendance).not.toHaveBeenCalled();
  });

  it('auto-generates missing month sessions from active group schedules while skipping existing ones', async () => {
    repository.findActiveGroupsWithScheduleSlots.mockResolvedValueOnce([
      {
        id: 'grp-1',
        primaryTeacherId: 'tch-1',
        defaultClassroomId: 'cls-1',
        scheduleSlots: [{ dayOfWeek: 1, startTime: '16:00', endTime: '18:00', classroomId: null }],
      },
    ]);
    repository.findExistingSessionsKeysInMonth.mockResolvedValueOnce([
      { groupId: 'grp-1', sessionDate: '2026-10-05', startTime: '16:00' },
    ]);
    repository.insertSessionsBatch.mockImplementationOnce(async (rows: any[]) => rows);

    const createdCount = await attendanceService.ensureMonthSessionsForActiveGroups('2026-10');

    // October 2026 Mondays: 5, 12, 19, 26 (5th already exists -> 3 inserted)
    expect(createdCount).toBe(3);
    expect(repository.insertSessionsBatch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ groupId: 'grp-1', sessionDate: '2026-10-12', startTime: '16:00' }),
        expect.objectContaining({ groupId: 'grp-1', sessionDate: '2026-10-19', startTime: '16:00' }),
        expect.objectContaining({ groupId: 'grp-1', sessionDate: '2026-10-26', startTime: '16:00' }),
      ]),
    );
  });

  it('completes a group for today directly via completeGroupForDate without creating student attendance rows', async () => {
    repository.findGroupById.mockResolvedValueOnce({
      id: 'grp-1',
      isActive: true,
      primaryTeacherId: 'tch-1',
      defaultClassroomId: 'cls-1',
      scheduleSlots: [{ dayOfWeek: 1, startTime: '16:00', endTime: '18:00', classroomId: null }],
    });
    repository.findGroupSessionsOnDate.mockResolvedValueOnce([
      {
        id: 'ses-today',
        groupId: 'grp-1',
        sessionDate: '2026-10-12',
        yearMonth: '2026-10',
        startTime: '16:00',
        endTime: '18:00',
        status: 'SCHEDULED',
      },
    ]);
    repository.findSessionById.mockResolvedValueOnce({
      id: 'ses-today',
      groupId: 'grp-1',
      yearMonth: '2026-10',
      sessionDate: '2026-10-12',
      status: 'SCHEDULED',
    });

    const result = await attendanceService.completeGroupForDate(
      { groupId: 'grp-1', sessionDate: '2026-10-12' },
      actor,
    );

    expect(result.status).toBe('COMPLETED');
    expect(result.alreadyCompleted).toBe(false);
    expect(sheetRepository.markSessionCompleted).toHaveBeenCalledWith('ses-today');
    expect(sheetRepository.upsertSessionAttendance).not.toHaveBeenCalled();
  });
});

