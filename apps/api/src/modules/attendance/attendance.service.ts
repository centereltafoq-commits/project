import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AttendanceStatus,
  PERMISSIONS,
  SessionStatus,
  SystemRole,
} from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { MonthlySettlementService } from '../finance/monthly-settlement.service';
import { getAccountingDate } from '../finance/utils/money.util';
import { ParentNotificationsService } from '../parent-notifications/parent-notifications.service';
import { WhatsappAutoHooksService } from '../whatsapp/whatsapp-auto-hooks.service';
import { AttendanceRepository } from './attendance.repository';
import { RecordSessionAttendanceDto } from './dto/attendance-record.dto';
import {
  CompleteGroupForDateDto,
  CreateSessionDto,
  GenerateMonthSessionsDto,
  SessionQueryDto,
} from './dto/session.dto';
import { SessionSheetRepository } from './session-sheet.repository';
import {
  assertValidTimeRange,
  buildMonthSessionDates,
  normalizeAttendanceItems,
} from './validators/session-schedule.validator';

@Injectable()
export class AttendanceService {
  private readonly inFlightMonthSync = new Map<string, Promise<number>>();

  constructor(
    private readonly repository: AttendanceRepository,
    private readonly sheetRepository: SessionSheetRepository,
    private readonly audit: AuditLogsService,
    private readonly cache: CacheService,
    @Optional() private readonly settlementService?: MonthlySettlementService,
    @Optional() private readonly parentNotifications?: ParentNotificationsService,
    @Optional() private readonly whatsappAutoHooks?: WhatsappAutoHooksService,
  ) {}

  async getLookups(actor?: AuthenticatedUser) {
    const lookups = await this.repository.getLookups();
    const isOwner = !actor || actor.roleCode === SystemRole.OWNER;
    const perms = actor?.permissions ?? [];

    const canSeeTeachers =
      isOwner ||
      perms.includes(PERMISSIONS.TEACHERS_VIEW) ||
      perms.includes(PERMISSIONS.TEACHERS_MANAGE) ||
      perms.includes(PERMISSIONS.SESSIONS_MANAGE);

    const canSeeClassrooms =
      isOwner ||
      perms.includes(PERMISSIONS.CLASSROOMS_VIEW) ||
      perms.includes(PERMISSIONS.CLASSROOMS_MANAGE) ||
      perms.includes(PERMISSIONS.SESSIONS_MANAGE);

    const canSeeStudents =
      isOwner ||
      perms.includes(PERMISSIONS.STUDENTS_VIEW) ||
      perms.includes(PERMISSIONS.ATTENDANCE_RECORD);

    return {
      groups: lookups.groups,
      teachers: canSeeTeachers ? lookups.teachers : [],
      classrooms: canSeeClassrooms ? lookups.classrooms : [],
      students: canSeeStudents ? lookups.students : [],
    };
  }

  async ensureMonthSessionsForActiveGroups(yearMonth: string, groupId?: string): Promise<number> {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
      return 0;
    }

    const lockKey = `${yearMonth}|${groupId ?? 'ALL'}`;
    const existingTask = this.inFlightMonthSync.get(lockKey);
    if (existingTask) {
      return existingTask;
    }

    const task = this.runEnsureMonthSessions(yearMonth, groupId).finally(() => {
      this.inFlightMonthSync.delete(lockKey);
    });
    this.inFlightMonthSync.set(lockKey, task);
    return task;
  }

  private async runEnsureMonthSessions(yearMonth: string, groupId?: string): Promise<number> {
    if (this.settlementService?.isMonthClosed) {
      const closed = await this.settlementService.isMonthClosed(yearMonth);
      if (closed) return 0;
    }

    if (!this.repository.findActiveGroupsWithScheduleSlots || !this.repository.findExistingSessionsKeysInMonth) {
      return 0;
    }

    const activeGroups = await this.repository.findActiveGroupsWithScheduleSlots(groupId);
    const scheduledGroups = activeGroups.filter(
      (g) => Array.isArray(g.scheduleSlots) && g.scheduleSlots.length > 0,
    );
    if (scheduledGroups.length === 0) return 0;

    const groupIds = scheduledGroups.map((g) => g.id);
    const existing = await this.repository.findExistingSessionsKeysInMonth(yearMonth, groupIds);
    const existingKeys = new Set(
      existing.map((s) => `${s.groupId}|${s.sessionDate}|${s.startTime.slice(0, 5)}`),
    );

    const rowsToInsert: Array<{
      groupId: string;
      teacherId: string;
      classroomId: string | null;
      sessionDate: string;
      yearMonth: string;
      startTime: string;
      endTime: string;
      status: SessionStatus;
    }> = [];

    for (const group of scheduledGroups) {
      const groupCreatedAt = (group as { createdAt?: Date | string | null }).createdAt;
      if (groupCreatedAt) {
        const createdDate =
          groupCreatedAt instanceof Date ? groupCreatedAt : new Date(groupCreatedAt);
        if (!Number.isNaN(createdDate.getTime())) {
          const createdYm = getAccountingDate(createdDate).slice(0, 7);
          if (yearMonth < createdYm) {
            continue;
          }
        }
      }

      let candidates;
      try {
        candidates = buildMonthSessionDates(yearMonth, group.scheduleSlots);
      } catch {
        continue;
      }

      for (const slot of candidates) {
        const key = `${group.id}|${slot.sessionDate}|${slot.startTime.slice(0, 5)}`;
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        rowsToInsert.push({
          groupId: group.id,
          teacherId: group.primaryTeacherId,
          classroomId: slot.classroomId ?? group.defaultClassroomId ?? null,
          sessionDate: slot.sessionDate,
          yearMonth: slot.yearMonth,
          startTime: slot.startTime,
          endTime: slot.endTime,
          status: SessionStatus.SCHEDULED,
        });
      }
    }

    if (rowsToInsert.length === 0) return 0;

    const inserted = await this.repository.insertSessionsBatch(rowsToInsert);
    return inserted.length;
  }

  async listSessions(query: SessionQueryDto) {
    const targetYearMonth = query.sessionDate
      ? query.sessionDate.slice(0, 7)
      : query.yearMonth;
    if (targetYearMonth) {
      await this.ensureMonthSessionsForActiveGroups(targetYearMonth, query.groupId);
    }

    const { rows, total, page, limit } = await this.repository.findSessionsPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async createSession(dto: CreateSessionDto, actor: AuthenticatedUser) {
    assertValidTimeRange(dto.startTime, dto.endTime);

    const group = await this.repository.findGroupById(dto.groupId);
    if (!group) {
      throw new NotFoundException('المجموعة المطلوبة غير موجودة');
    }

    const yearMonth = dto.sessionDate.slice(0, 7);
    if (this.settlementService) {
      await this.settlementService.assertMonthOpen(yearMonth);
    }

    const targetClassroomId = dto.classroomId ?? group.defaultClassroomId ?? null;
    const targetTeacherId = dto.teacherId ?? group.primaryTeacherId;

    const conflict = await this.repository.checkSessionConflicts({
      date: dto.sessionDate,
      startTime: dto.startTime,
      endTime: dto.endTime,
      teacherId: targetTeacherId,
      classroomId: targetClassroomId,
    });

    if (conflict.hasConflict) {
      throw new ConflictException(conflict.message);
    }

    const created = await this.repository.createSession({
      groupId: dto.groupId,
      teacherId: targetTeacherId,
      classroomId: targetClassroomId,
      sessionDate: dto.sessionDate,
      yearMonth,
      startTime: dto.startTime,
      endTime: dto.endTime,
      status: SessionStatus.SCHEDULED,
      topic: dto.topic ?? null,
      notes: dto.notes ?? null,
    });

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CREATE_SESSION',
      entityType: 'SESSION',
      entityId: created.id,
      afterData: created,
    });

    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return created;
  }

  async generateMonthSessions(dto: GenerateMonthSessionsDto, actor: AuthenticatedUser) {
    const group = await this.repository.findGroupById(dto.groupId);
    if (!group) {
      throw new NotFoundException('المجموعة المطلوبة غير موجودة');
    }

    if (this.settlementService) {
      await this.settlementService.assertMonthOpen(dto.yearMonth);
    }

    const candidateDates = buildMonthSessionDates(dto.yearMonth, group.scheduleSlots);
    const existing = await this.repository.findExistingGroupSessionsInMonth(
      dto.groupId,
      dto.yearMonth,
    );
    const existingKeys = new Set(existing.map((s) => `${s.sessionDate}|${s.startTime}`));

    const rowsToInsert = candidateDates
      .filter((slot) => !existingKeys.has(`${slot.sessionDate}|${slot.startTime}`))
      .map((slot) => ({
        groupId: group.id,
        teacherId: group.primaryTeacherId,
        classroomId: slot.classroomId ?? group.defaultClassroomId ?? null,
        sessionDate: slot.sessionDate,
        yearMonth: slot.yearMonth,
        startTime: slot.startTime,
        endTime: slot.endTime,
        status: SessionStatus.SCHEDULED,
      }));

    const inserted = await this.repository.insertSessionsBatch(rowsToInsert);

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'GENERATE_MONTH_SESSIONS',
      entityType: 'GROUP',
      entityId: group.id,
      afterData: {
        yearMonth: dto.yearMonth,
        createdCount: inserted.length,
        skippedCount: candidateDates.length - rowsToInsert.length,
      },
    });

    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return {
      yearMonth: dto.yearMonth,
      groupId: group.id,
      createdCount: inserted.length,
      skippedCount: candidateDates.length - rowsToInsert.length,
      sessions: inserted,
    };
  }

  async getSessionSheet(sessionId: string) {
    const session = await this.repository.findSessionById(sessionId);
    if (!session) {
      throw new NotFoundException('الحصة المطلوبة غير موجودة');
    }

    const students = await this.sheetRepository.getSessionSheetStudents(
      sessionId,
      session.groupId,
      session.sessionDate,
    );

    const summary = {
      totalStudents: students.length,
      presentCount: students.filter((s) => s.status === AttendanceStatus.PRESENT).length,
      absentCount: students.filter((s) => s.status === AttendanceStatus.ABSENT).length,
      excusedCount: students.filter((s) => s.status === AttendanceStatus.EXCUSED).length,
      unrecordedCount: students.filter((s) => !s.status).length,
    };

    const isMonthClosed = this.settlementService?.isMonthClosed
      ? await this.settlementService.isMonthClosed(session.yearMonth)
      : false;

    return { session, summary, students, isMonthClosed };
  }

  async recordSessionAttendance(
    sessionId: string,
    dto: RecordSessionAttendanceDto,
    actor: AuthenticatedUser,
  ) {
    const session = await this.repository.findSessionById(sessionId);
    if (!session) {
      throw new NotFoundException('الحصة المطلوبة غير موجودة');
    }

    if (session.status === SessionStatus.CANCELLED) {
      throw new BadRequestException('لا يمكن تسجيل أو تعديل الحضور لحصة ملغاة');
    }

    if (this.settlementService) {
      await this.settlementService.assertMonthOpen(session.yearMonth);
    }

    const items = normalizeAttendanceItems(dto);
    const existingMap = await this.sheetRepository.findExistingAttendanceMap(sessionId);
    const canOverride =
      actor.roleCode === SystemRole.OWNER ||
      actor.permissions.includes(PERMISSIONS.ATTENDANCE_OVERRIDE);

    const inserts: Array<{ studentId: string; status: string; notes: string | null }> = [];
    const updates: Array<{ studentId: string; status: string; notes: string | null }> = [];
    const beforeUpdates: Array<{ studentId: string; status: string; notes: string | null }> = [];

    for (const item of items) {
      const normalizedNotes =
        item.notes !== undefined ? item.notes.trim() || null : undefined;
      const prev = existingMap.get(item.studentId);
      if (!prev) {
        inserts.push({
          studentId: item.studentId,
          status: item.status,
          notes: normalizedNotes ?? null,
        });
        continue;
      }

      const prevNormalizedNotes = prev.notes?.trim() || null;
      const statusChanged = prev.status !== item.status;
      const notesChanged =
        normalizedNotes !== undefined && normalizedNotes !== prevNormalizedNotes;

      if (statusChanged && !canOverride) {
        throw new ForbiddenException('تعديل الحضور المسجل مسبقاً يتطلب صلاحية إدارية');
      }

      if (statusChanged || notesChanged) {
        beforeUpdates.push({
          studentId: prev.studentId,
          status: prev.status,
          notes: prev.notes,
        });
        updates.push({
          studentId: item.studentId,
          status: item.status,
          notes: normalizedNotes !== undefined ? normalizedNotes : prevNormalizedNotes,
        });
      }
    }

    const normalizedTopic =
      dto.topic !== undefined ? dto.topic.trim() || null : undefined;

    await this.sheetRepository.upsertSessionAttendance({
      sessionId,
      actorUserId: actor.id,
      topic: normalizedTopic,
      inserts,
      updates,
    });

    const changedEntries = [
      ...inserts.map((i) => ({ studentId: i.studentId, status: i.status })),
      ...updates.map((u) => ({ studentId: u.studentId, status: u.status })),
    ];
    if (changedEntries.length > 0) {
      void this.parentNotifications?.notifyAttendanceRecorded({
        sessionId,
        groupName: session.groupName || 'الحصة الدراسية',
        sessionDate: session.sessionDate,
        yearMonth: session.yearMonth,
        entries: changedEntries,
      });

      void this.whatsappAutoHooks?.onAttendanceRecorded({
        sessionId,
        groupId: session.groupId,
        groupName: session.groupName || 'الحصة الدراسية',
        sessionDate: session.sessionDate,
        entries: changedEntries,
        actorUserId: actor.id,
        sendAbsenceOverride: dto.sendWhatsappAbsence,
        sendAttendanceOverride: dto.sendWhatsappAttendance,
      });
    }

    if (updates.length > 0) {
      await this.audit.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'OVERRIDE_ATTENDANCE',
        entityType: 'SESSION',
        entityId: sessionId,
        beforeData: beforeUpdates,
        afterData: updates,
      });
    } else if (inserts.length > 0) {
      await this.audit.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'RECORD_ATTENDANCE',
        entityType: 'SESSION',
        entityId: sessionId,
        afterData: { insertedCount: inserts.length },
      });
    }

    if (this.settlementService) {
      await this.settlementService.recalculateMonth(session.yearMonth);
    }

    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return this.getSessionSheet(sessionId);
  }

  /**
   * Marks the group session as COMPLETED to advance the group's monthly subscription session
   * counter (e.g., 1 of 4 or 8) without touching individual student attendance sheets.
   */
  async completeGroupSession(sessionId: string, actor: AuthenticatedUser) {
    const session = await this.repository.findSessionById(sessionId);
    if (!session) {
      throw new NotFoundException('الحصة المطلوبة غير موجودة');
    }

    if (session.status === SessionStatus.CANCELLED) {
      throw new BadRequestException('لا يمكن تسجيل حضور مجموعة لحصة ملغاة');
    }

    if (this.settlementService) {
      await this.settlementService.assertMonthOpen(session.yearMonth);
    }

    const wasNotCompleted = session.status !== SessionStatus.COMPLETED;
    if (wasNotCompleted) {
      await this.sheetRepository.markSessionCompleted(sessionId);
    }

    const progress = this.repository.getGroupMonthSessionProgress
      ? await this.repository.getGroupMonthSessionProgress(
          session.groupId,
          session.yearMonth,
          sessionId,
        )
      : {
          monthlySessionsCount: 4,
          completedSessionsInMonth: 1,
          sessionSequenceInMonth: 1,
        };

    if (wasNotCompleted) {
      await this.audit.record({
        actorUserId: actor.id,
        actorName: actor.fullName,
        action: 'COMPLETE_GROUP_SESSION',
        entityType: 'SESSION',
        entityId: sessionId,
        beforeData: {
          status: session.status,
        },
        afterData: {
          status: SessionStatus.COMPLETED,
          groupId: session.groupId,
          yearMonth: session.yearMonth,
          sessionDate: session.sessionDate,
          sessionSequenceInMonth: progress.sessionSequenceInMonth,
          completedSessionsInMonth: progress.completedSessionsInMonth,
          monthlySessionsCount: progress.monthlySessionsCount,
        },
      });
    }

    if (this.settlementService) {
      await this.settlementService.recalculateMonth(session.yearMonth);
    }

    try {
      await Promise.all([
        this.cache.invalidatePrefix('dashboard:summary:'),
        this.cache.invalidatePrefix('reports:'),
        this.cache.invalidatePrefix('finance:auto-synced:'),
      ]);
    } catch {}

    return {
      ...session,
      status: SessionStatus.COMPLETED,
      sessionSequenceInMonth: progress.sessionSequenceInMonth,
      completedSessionsInMonth: progress.completedSessionsInMonth,
      monthlySessionsCount: progress.monthlySessionsCount,
      isExtraSession:
        progress.sessionSequenceInMonth !== null &&
        progress.sessionSequenceInMonth > progress.monthlySessionsCount,
    };
  }

  /**
   * 1-step group attendance by group + date (defaults to today):
   * finds or creates the group's session for that date and marks it COMPLETED
   * without touching individual student attendance records.
   */
  async completeGroupForDate(dto: CompleteGroupForDateDto, actor: AuthenticatedUser) {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const sessionDate = dto.sessionDate || todayIso;
    const yearMonth = sessionDate.slice(0, 7);

    const group = await this.repository.findGroupById(dto.groupId);
    if (!group) {
      throw new NotFoundException('المجموعة المطلوبة غير موجودة');
    }
    if (!group.isActive) {
      throw new BadRequestException('لا يمكن تسجيل حضور لمجموعة غير نشطة');
    }

    if (this.settlementService) {
      await this.settlementService.assertMonthOpen(yearMonth);
    }

    await this.ensureMonthSessionsForActiveGroups(yearMonth, dto.groupId);

    const existingSessions = await this.repository.findGroupSessionsOnDate(
      dto.groupId,
      sessionDate,
    );

    const scheduledSession = existingSessions.find((s) => s.status === SessionStatus.SCHEDULED);
    if (scheduledSession) {
      const completed = await this.completeGroupSession(scheduledSession.id, actor);
      return { ...completed, alreadyCompleted: false };
    }

    const alreadyCompletedSession = existingSessions.find(
      (s) => s.status === SessionStatus.COMPLETED,
    );
    if (alreadyCompletedSession) {
      const completed = await this.completeGroupSession(alreadyCompletedSession.id, actor);
      return { ...completed, alreadyCompleted: true };
    }

    const [y, m, d] = sessionDate.split('-').map(Number);
    const dayOfWeek = new Date(y!, m! - 1, d!).getDay();
    const slots = group.scheduleSlots ?? [];
    const matchingSlot =
      slots.find((s) => Number(s.dayOfWeek) === dayOfWeek) ?? slots[0];
    const startTime = matchingSlot?.startTime ?? '16:00';
    const endTime = matchingSlot?.endTime ?? '18:00';
    const classroomId = matchingSlot?.classroomId ?? group.defaultClassroomId ?? null;

    const created = await this.repository.createSession({
      groupId: group.id,
      teacherId: group.primaryTeacherId,
      classroomId,
      sessionDate,
      yearMonth,
      startTime,
      endTime,
      status: SessionStatus.SCHEDULED,
      topic: null,
      notes: 'حصة إضافية — تحضير مجموعة مباشر',
    });

    const completed = await this.completeGroupSession(created.id, actor);
    return { ...completed, alreadyCompleted: false };
  }
}
