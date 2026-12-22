import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ClassroomStatus } from '@edu-center/shared';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { CacheService } from '../../common/cache/cache.module';
import { createPaginatedResult } from '../../common/utils/pagination.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  AllocateGroupToClassroomDto,
  AvailableClassroomsQueryDto,
  AvailableSlotsQueryDto,
  ClassroomQueryDto,
  ClassroomScheduleQueryDto,
  CreateClassroomDto,
  CreateMaintenanceDto,
  UpdateClassroomDto,
} from './dto/classroom.dto';
import { computeFreeTimeSlots } from './classroom-slots.calculator';
import { ClassroomsRepository } from './classrooms.repository';
import { ClassroomsAvailabilityRepository } from './classrooms-availability.repository';

@Injectable()
export class ClassroomsService {
  constructor(
    private readonly repository: ClassroomsRepository,
    private readonly availabilityRepository: ClassroomsAvailabilityRepository,
    private readonly audit: AuditLogsService,
    @Optional() private readonly cache?: CacheService,
  ) {}

  private async invalidateCaches() {
    try {
      await Promise.all([
        this.cache?.invalidatePrefix('dashboard:summary:'),
        this.cache?.invalidatePrefix('reports:'),
      ]);
    } catch {}
  }

  async list(query: ClassroomQueryDto) {
    const { rows, total, page, limit } = await this.repository.findPaginated(query);
    return createPaginatedResult(rows, total, page, limit);
  }

  async getById(id: string) {
    const room = await this.repository.findById(id);
    if (!room) {
      throw new NotFoundException('القاعة غير موجودة');
    }
    const maintenances = await this.repository.listMaintenances(id);
    return { ...room, maintenances };
  }

  async findAvailable(query: AvailableClassroomsQueryDto) {
    if (query.startTime >= query.endTime) {
      throw new BadRequestException('وقت النهاية يجب أن يكون بعد وقت البداية');
    }
    return this.availabilityRepository.findAvailable(query);
  }

  async getDailyAvailableSlots(query: AvailableSlotsQueryDto) {
    const workStart = query.workStart || '08:00';
    const workEnd = query.workEnd || '23:00';
    const minDurationMinutes = query.minDurationMinutes ?? 60;

    if (workStart >= workEnd) {
      throw new BadRequestException('نهاية ساعات العمل يجب أن تكون بعد البداية');
    }

    const [qy, qm, qd] = query.date.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(qy!, qm! - 1, qd!)).getUTCDay();
    const board = await this.availabilityRepository.fetchDailySlotsBoard(query);

    const dayStartDate = new Date(`${query.date}T00:00:00`);
    const dayEndDate = new Date(`${query.date}T23:59:59`);

    const rooms = board.classrooms.map((room) => {
      const busySlots: Array<{
        startTime: string;
        endTime: string;
        label: string;
        teacherName?: string;
        type: 'GROUP' | 'SESSION' | 'MAINTENANCE';
      }> = [];

      // 1) Recurring weekly group slots assigned to this room on this day of week
      for (const grp of board.activeGroups) {
        const slots = Array.isArray(grp.scheduleSlots) ? grp.scheduleSlots : [];
        for (const slot of slots as Array<{
          dayOfWeek?: number;
          startTime?: string;
          endTime?: string;
          classroomId?: string | null;
        }>) {
          if (!slot || Number(slot.dayOfWeek) !== dayOfWeek) continue;
          const targetRoomId = slot.classroomId || grp.defaultClassroomId;
          if (targetRoomId !== room.id) continue;
          if (!slot.startTime || !slot.endTime) continue;
          busySlots.push({
            startTime: slot.startTime.slice(0, 5),
            endTime: slot.endTime.slice(0, 5),
            label: grp.name,
            teacherName: grp.teacherName,
            type: 'GROUP',
          });
        }
      }

      // 2) Dated non-cancelled sessions scheduled in this room on this date (avoid exact duplicate of recurring slot)
      for (const sess of board.daySessions) {
        if (sess.classroomId !== room.id) continue;
        const st = String(sess.startTime || '').slice(0, 5);
        const et = String(sess.endTime || '').slice(0, 5);
        const dup = busySlots.some(
          (b) => b.startTime === st && b.endTime === et && b.label === sess.groupName,
        );
        if (!dup) {
          busySlots.push({
            startTime: st,
            endTime: et,
            label: sess.groupName,
            teacherName: sess.teacherName,
            type: 'SESSION',
          });
        }
      }

      // 3) Maintenance windows overlapping this date
      for (const maint of board.dayMaintenances) {
        if (maint.classroomId !== room.id) continue;
        const clampedStart = maint.startAt < dayStartDate ? dayStartDate : maint.startAt;
        const clampedEnd = maint.endAt > dayEndDate ? dayEndDate : maint.endAt;
        const st = `${String(clampedStart.getHours()).padStart(2, '0')}:${String(clampedStart.getMinutes()).padStart(2, '0')}`;
        const et = `${String(clampedEnd.getHours()).padStart(2, '0')}:${String(clampedEnd.getMinutes()).padStart(2, '0')}`;
        busySlots.push({
          startTime: st,
          endTime: et,
          label: `صيانة: ${maint.reason}`,
          type: 'MAINTENANCE',
        });
      }

      busySlots.sort((a, b) => a.startTime.localeCompare(b.startTime));
      const freeSlots = computeFreeTimeSlots(busySlots, workStart, workEnd, minDurationMinutes);
      const totalFreeMinutes = freeSlots.reduce((sum, s) => sum + s.durationMinutes, 0);

      return {
        classroom: {
          id: room.id,
          roomNumber: room.roomNumber,
          name: room.name,
          maxCapacity: room.maxCapacity,
          seatsCount: room.seatsCount,
          equipment: room.equipment,
        },
        freeSlots,
        busySlots,
        totalFreeMinutes,
      };
    });

    return {
      date: query.date,
      dayOfWeek,
      workStart,
      workEnd,
      minDurationMinutes,
      rooms,
    };
  }

  async getSchedule(id: string, query: ClassroomScheduleQueryDto) {
    const classroom = await this.repository.findById(id);
    if (!classroom) {
      throw new NotFoundException('القاعة غير موجودة');
    }
    if (query.from > query.to) {
      throw new BadRequestException('تاريخ النهاية يجب أن يكون بعد أو مساوياً لتاريخ البداية');
    }
    const schedule = await this.availabilityRepository.fetchSchedule(id, query.from, query.to);
    return {
      classroom,
      from: query.from,
      to: query.to,
      ...schedule,
    };
  }

  async create(dto: CreateClassroomDto, actor: AuthenticatedUser) {
    const roomNumber = dto.roomNumber.trim();
    const dup = await this.repository.findByRoomNumber(roomNumber);
    if (dup) {
      throw new ConflictException('رقم القاعة مسجل مسبقاً');
    }

    const created = await this.repository.create({
      roomNumber,
      name: dto.name.trim(),
      maxCapacity: dto.maxCapacity,
      seatsCount: dto.seatsCount,
      equipment: (dto.equipment ?? []).map((e) => e.trim()).filter(Boolean),
      status: dto.status ?? ClassroomStatus.AVAILABLE,
      notes: dto.notes ?? null,
    });

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CREATE_CLASSROOM',
      entityType: 'CLASSROOM',
      entityId: created.id,
      afterData: created,
    });

    await this.invalidateCaches();
    return created;
  }

  async update(id: string, dto: UpdateClassroomDto, actor: AuthenticatedUser) {
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException('القاعة غير موجودة');
    }

    if (dto.roomNumber && dto.roomNumber.trim() !== existing.roomNumber) {
      const dup = await this.repository.findByRoomNumber(dto.roomNumber.trim());
      if (dup && dup.id !== id) {
        throw new ConflictException('رقم القاعة مسجل لقاعة أخرى');
      }
    }

    const updated = await this.repository.update(id, {
      ...(dto.roomNumber !== undefined ? { roomNumber: dto.roomNumber.trim() } : {}),
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.maxCapacity !== undefined ? { maxCapacity: dto.maxCapacity } : {}),
      ...(dto.seatsCount !== undefined ? { seatsCount: dto.seatsCount } : {}),
      ...(dto.equipment !== undefined
        ? { equipment: dto.equipment.map((e) => e.trim()).filter(Boolean) }
        : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
    });

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'UPDATE_CLASSROOM',
      entityType: 'CLASSROOM',
      entityId: id,
      beforeData: existing,
      afterData: updated,
    });

    await this.invalidateCaches();
    return updated;
  }

  async addMaintenance(classroomId: string, dto: CreateMaintenanceDto, actor: AuthenticatedUser) {
    const room = await this.repository.findById(classroomId);
    if (!room) {
      throw new NotFoundException('القاعة غير موجودة');
    }
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    if (startAt >= endAt) {
      throw new BadRequestException('وقت انتهاء الصيانة يجب أن يكون بعد وقت البداية');
    }

    const created = await this.repository.createMaintenance(
      classroomId,
      startAt,
      endAt,
      dto.reason.trim(),
    );

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'CREATE_CLASSROOM_MAINTENANCE',
      entityType: 'CLASSROOM_MAINTENANCE',
      entityId: created.id,
      afterData: created,
    });

    await this.invalidateCaches();
    return created;
  }

  async removeMaintenance(maintId: string, actor: AuthenticatedUser) {
    const deleted = await this.repository.deleteMaintenance(maintId);
    if (!deleted) {
      throw new NotFoundException('سجل الصيانة غير موجود');
    }

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'DELETE_CLASSROOM_MAINTENANCE',
      entityType: 'CLASSROOM_MAINTENANCE',
      entityId: maintId,
      beforeData: deleted,
    });

    await this.invalidateCaches();
    return { success: true };
  }

  async getAllocatedGroups(classroomId: string) {
    const room = await this.repository.findById(classroomId);
    if (!room) {
      throw new NotFoundException('القاعة غير موجودة');
    }
    const allocated = await this.repository.findAllocatedGroups(classroomId);
    return {
      classroom: room,
      groups: allocated.map((g) => ({
        ...g,
        isOverCapacity: g.enrolledCount > room.maxCapacity || g.maxStudents > room.maxCapacity,
      })),
    };
  }

  async getUnallocatedGroups(includeAll: boolean = false) {
    if (includeAll) {
      return this.repository.findAllActiveGroups();
    }
    return this.repository.findUnallocatedGroups();
  }

  async allocateGroup(
    classroomId: string,
    dto: AllocateGroupToClassroomDto,
    actor: AuthenticatedUser,
  ) {
    const room = await this.repository.findById(classroomId);
    if (!room) {
      throw new NotFoundException('القاعة غير موجودة');
    }

    if (room.status !== ClassroomStatus.AVAILABLE) {
      const statusLabel =
        room.status === ClassroomStatus.MAINTENANCE ? 'تحت الصيانة' : 'غير مفعلة';
      throw new ConflictException(
        `لا يمكن تسكين مجموعة في القاعة (${room.name}) لأنها ${statusLabel}`,
      );
    }

    const group = await this.repository.findGroupById(dto.groupId);
    if (!group) {
      throw new NotFoundException('المجموعة المطلوبة غير موجودة');
    }

    const enrolledCount = await this.repository.getGroupActiveEnrollmentCount(dto.groupId);
    if (enrolledCount > room.maxCapacity && !dto.allowOverCapacity) {
      throw new ConflictException(
        `عدد طلاب المجموعة المسجلين (${enrolledCount}) يتجاوز السعة القصوى للقاعة (${room.maxCapacity} طالب). يرجى اختيار قاعة بسعة أكبر أو تفعيل خيار تجاوز السعة`,
      );
    }

    // Weekly recurring schedule conflict check
    const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const existingAllocated = await this.repository.findAllocatedGroups(classroomId);
    const otherGroups = existingAllocated.filter((g) => g.id !== dto.groupId);

    const targetSlots = dto.slots ?? group.scheduleSlots ?? [];
    for (let i = 0; i < targetSlots.length; i++) {
      const slotA = targetSlots[i]!;
      if (slotA.startTime >= slotA.endTime) {
        throw new BadRequestException('وقت نهاية الحصة يجب أن يكون بعد وقت البداية');
      }
      for (let j = i + 1; j < targetSlots.length; j++) {
        const slotB = targetSlots[j]!;
        if (
          Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
          slotA.startTime < slotB.endTime &&
          slotA.endTime > slotB.startTime
        ) {
          throw new BadRequestException('يوجد تداخل بين مواعيد نفس المجموعة في نفس اليوم');
        }
      }
    }

    // Only verify slots intended for THIS classroom
    const slotsForThisRoom = targetSlots.filter(
      (s) => !s.classroomId || s.classroomId === classroomId,
    );

    for (const slotA of slotsForThisRoom) {
      const slotAStart = slotA.startTime.slice(0, 5);
      const slotAEnd = slotA.endTime.slice(0, 5);
      for (const other of otherGroups) {
        for (const slotB of other.slotsForThisRoom) {
          const slotBStart = slotB.startTime.slice(0, 5);
          const slotBEnd = slotB.endTime.slice(0, 5);
          if (
            Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
            slotAStart < slotBEnd &&
            slotAEnd > slotBStart
          ) {
            const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
            throw new ConflictException({
              message: `تعارض في جدول القاعة: القاعة (${room.name}) مشغولة بالفعل بالمجموعة (${other.name}) يوم (${dayName}) من ${slotBStart} إلى ${slotBEnd}`,
              conflictType: 'CLASSROOM_SCHEDULE_CONFLICT',
              conflictingGroupId: other.id,
              conflictingGroupName: other.name,
              conflictingClassroomId: classroomId,
              conflictingClassroomName: room.name,
            });
          }
        }
      }
    }

    const allActiveGroups = (await this.repository.findAllActiveGroups?.()) ?? [];
    const otherTeacherGroups = allActiveGroups.filter(
      (g) => g.id !== dto.groupId && g.primaryTeacherId === group.primaryTeacherId,
    );
    const classroomNameById = new Map<string, string>([[classroomId, room.name]]);
    for (const activeGroup of allActiveGroups) {
      if (activeGroup.defaultClassroomId && activeGroup.defaultClassroomName) {
        classroomNameById.set(activeGroup.defaultClassroomId, activeGroup.defaultClassroomName);
      }
    }

    for (const slotA of targetSlots) {
      const slotAStart = slotA.startTime.slice(0, 5);
      const slotAEnd = slotA.endTime.slice(0, 5);
      for (const other of otherTeacherGroups) {
        for (const slotB of other.scheduleSlots ?? []) {
          const slotBStart = slotB.startTime.slice(0, 5);
          const slotBEnd = slotB.endTime.slice(0, 5);
          if (
            Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
            slotAStart < slotBEnd &&
            slotAEnd > slotBStart
          ) {
            const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
            const rawSlotRoomId =
              typeof slotB.classroomId === 'string' && slotB.classroomId.trim().length > 0
                ? slotB.classroomId.trim()
                : null;
            const effectiveClassroomId = rawSlotRoomId ?? other.defaultClassroomId ?? null;
            let effectiveClassroomName: string | null = null;
            if (effectiveClassroomId) {
              effectiveClassroomName = classroomNameById.get(effectiveClassroomId) ?? null;
              if (!effectiveClassroomName) {
                const conflictRoom = await this.repository.findById(effectiveClassroomId);
                effectiveClassroomName = conflictRoom?.name ?? null;
              }
            }
            const locationLabel = effectiveClassroomId
              ? effectiveClassroomName
                ? `في قاعة (${effectiveClassroomName})`
                : 'في قاعة أخرى'
              : '(بدون قاعة مسكنة)';

            throw new ConflictException({
              message: `تعارض في جدول المدرس: المدرس مرتبط بالفعل بالمجموعة (${other.name}) ${locationLabel} يوم (${dayName}) من ${slotBStart} إلى ${slotBEnd}`,
              conflictType: 'TEACHER_SCHEDULE_CONFLICT',
              conflictingGroupId: other.id,
              conflictingGroupName: other.name,
              conflictingClassroomId: effectiveClassroomId,
              conflictingClassroomName: effectiveClassroomName,
            });
          }
        }
      }
    }

    const updated = await this.repository.allocateGroup(
      classroomId,
      dto.groupId,
      dto.slots,
      dto.updateUpcomingSessions ?? true,
    );

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'ALLOCATE_GROUP_TO_CLASSROOM',
      entityType: 'CLASSROOM',
      entityId: classroomId,
      afterData: {
        classroomId,
        groupId: dto.groupId,
        enrolledCount,
        slots: targetSlots,
        updateUpcomingSessions: dto.updateUpcomingSessions ?? true,
      },
    });

    await this.invalidateCaches();

    return {
      success: true,
      group: updated,
      enrolledCount,
    };
  }

  async releaseGroup(classroomId: string, groupId: string, actor: AuthenticatedUser) {
    const room = await this.repository.findById(classroomId);
    if (!room) {
      throw new NotFoundException('القاعة غير موجودة');
    }

    const group = await this.repository.findGroupById(groupId);
    if (!group) {
      throw new NotFoundException('المجموعة المطلوبة غير موجودة');
    }

    const releaseResult = await this.repository.releaseGroup(classroomId, groupId, true);
    if (!releaseResult?.group || !releaseResult.wasLinked) {
      throw new ConflictException('هذه المجموعة غير مسكنة في هذه القاعة بالفعل');
    }

    await this.audit.record({
      actorUserId: actor.id,
      actorName: actor.fullName,
      action: 'RELEASE_GROUP_FROM_CLASSROOM',
      entityType: 'CLASSROOM',
      entityId: classroomId,
      beforeData: {
        classroomId,
        groupId,
      },
      afterData: {
        classroomId,
        groupId,
        clearedSessionsCount: releaseResult.clearedSessionsCount,
      },
    });

    await this.invalidateCaches();

    return {
      success: true,
      clearedSessionsCount: releaseResult.clearedSessionsCount,
    };
  }
}
