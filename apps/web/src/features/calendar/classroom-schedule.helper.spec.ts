import { describe, expect, it } from 'vitest';
import {
  buildAllClassroomsDaySchedule,
  buildClassroomDaySchedule,
  ClassroomScheduleRoom,
  computeCenterOccupancy,
  formatDurationAr,
  formatHoursCompactAr,
  mergeIntervalMinutes,
} from './classroom-schedule.helper';
import { UnifiedCalendarEvent } from './calendar.types';

function makeEvent(
  overrides: Partial<UnifiedCalendarEvent>,
): UnifiedCalendarEvent {
  return {
    id: overrides.id ?? 'ev-1',
    sourceId: overrides.sourceId ?? 'src-1',
    category: overrides.category ?? 'GROUP_SESSION',
    date: overrides.date ?? '2026-12-04',
    startTime: overrides.startTime ?? '14:00',
    endTime: overrides.endTime ?? '16:00',
    title: overrides.title ?? 'مجموعة الفيزياء',
    subtitle: overrides.subtitle ?? 'ثالثة ثانوي',
    status: overrides.status ?? 'SCHEDULED',
    classroomId: overrides.classroomId ?? 'room-1',
    groupName: overrides.groupName ?? 'مجموعة الفيزياء',
    ...overrides,
  };
}

const roomA: ClassroomScheduleRoom = {
  id: 'room-1',
  roomNumber: '101',
  name: 'قاعة النيل',
  maxCapacity: 30,
  status: 'ACTIVE',
};

const roomMaint: ClassroomScheduleRoom = {
  id: 'room-2',
  roomNumber: '102',
  name: 'قاعة الهرم',
  maxCapacity: 25,
  status: 'MAINTENANCE',
};

describe('classroom-schedule.helper', () => {
  it('returns one full FREE segment when room has no events', () => {
    const result = buildClassroomDaySchedule({
      room: roomA,
      dayEvents: [],
    });

    expect(result.isUnavailable).toBe(false);
    expect(result.occupiedCount).toBe(0);
    expect(result.freeSlotsCount).toBe(1);
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]).toEqual({
      kind: 'FREE',
      startTime: '08:00',
      endTime: '23:00',
      durationMinutes: 15 * 60,
    });
  });

  it('interleaves FREE, OCCUPIED, and MAINTENANCE segments chronologically', () => {
    const events: UnifiedCalendarEvent[] = [
      makeEvent({
        id: 'ev-2',
        startTime: '18:00',
        endTime: '19:30',
        category: 'CLASSROOM_MAINTENANCE',
        title: 'صيانة التكييف',
      }),
      makeEvent({
        id: 'ev-1',
        startTime: '14:00',
        endTime: '16:00',
        category: 'GROUP_SESSION',
        groupName: 'كيمياء 3 ثانوي',
      }),
    ];

    const result = buildClassroomDaySchedule({
      room: roomA,
      dayEvents: events,
    });

    expect(result.occupiedCount).toBe(1);
    expect(result.maintenanceCount).toBe(1);
    expect(result.freeSlotsCount).toBe(3);
    expect(result.segments.map((s) => `${s.kind}:${s.startTime}-${s.endTime}`)).toEqual([
      'FREE:08:00-14:00',
      'OCCUPIED:14:00-16:00',
      'FREE:16:00-18:00',
      'MAINTENANCE:18:00-19:30',
      'FREE:19:30-23:00',
    ]);
  });

  it('does not insert zero-minute FREE gaps between back-to-back sessions', () => {
    const events: UnifiedCalendarEvent[] = [
      makeEvent({ id: 'ev-1', startTime: '12:00', endTime: '14:00' }),
      makeEvent({ id: 'ev-2', startTime: '14:00', endTime: '16:00' }),
    ];

    const result = buildClassroomDaySchedule({
      room: roomA,
      dayEvents: events,
    });

    expect(result.segments.map((s) => `${s.kind}:${s.startTime}-${s.endTime}`)).toEqual([
      'FREE:08:00-12:00',
      'OCCUPIED:12:00-14:00',
      'OCCUPIED:14:00-16:00',
      'FREE:16:00-23:00',
    ]);
  });

  it('marks MAINTENANCE rooms as unavailable without generating FREE slots', () => {
    const result = buildClassroomDaySchedule({
      room: roomMaint,
      dayEvents: [],
    });

    expect(result.isUnavailable).toBe(true);
    expect(result.unavailableReason).toBe('قيد الصيانة العامة');
    expect(result.freeSlotsCount).toBe(0);
    expect(result.segments).toHaveLength(0);
  });

  it('collects unassigned group sessions separately and filters rooms by classroomFilterId', () => {
    const events: UnifiedCalendarEvent[] = [
      makeEvent({ id: 'ev-assigned', classroomId: 'room-1' }),
      makeEvent({
        id: 'ev-unassigned',
        classroomId: null,
        startTime: '10:00',
        endTime: '11:30',
      }),
    ];

    const { schedules, unassignedEvents } = buildAllClassroomsDaySchedule({
      rooms: [roomA, roomMaint],
      dayEvents: events,
      classroomFilterId: 'room-1',
    });

    expect(schedules).toHaveLength(1);
    expect(schedules[0].room.id).toBe('room-1');
    expect(unassignedEvents).toHaveLength(1);
    expect(unassignedEvents[0].id).toBe('ev-unassigned');
  });

  it('formats Arabic durations cleanly', () => {
    expect(formatDurationAr(45)).toBe('45 دقيقة');
    expect(formatDurationAr(60)).toBe('ساعة');
    expect(formatDurationAr(120)).toBe('ساعتان');
    expect(formatDurationAr(90)).toBe('ساعة و 30 دقيقة');
    expect(formatDurationAr(180)).toBe('3 ساعات');
    expect(formatHoursCompactAr(0)).toBe('0 ساعة');
    expect(formatHoursCompactAr(60)).toBe('ساعة واحدة');
    expect(formatHoursCompactAr(120)).toBe('ساعتان');
    expect(formatHoursCompactAr(150)).toBe('2.5 ساعة');
  });

  it('merges overlapping intervals accurately', () => {
    expect(
      mergeIntervalMinutes([
        { start: 600, end: 720 }, // 10:00-12:00 (2h)
        { start: 660, end: 780 }, // 11:00-13:00 (overlaps -> 10:00-13:00 = 3h)
        { start: 840, end: 900 }, // 14:00-15:00 (1h)
      ]),
    ).toBe(240);
  });

  it('computes center room-hours vs wall-clock hours and per-classroom occupancy across multiple days', () => {
    const roomB: ClassroomScheduleRoom = {
      id: 'room-b',
      roomNumber: '103',
      name: 'قاعة السلام',
      maxCapacity: 20,
      status: 'ACTIVE',
    };

    const events: UnifiedCalendarEvent[] = [
      // Day 1: Room A (14:00-16:00, 2h) & Room B (14:00-16:00, 2h) concurrently -> roomHours=4h, wallClock=2h
      makeEvent({
        id: 'd1-a',
        date: '2026-12-04',
        classroomId: 'room-1',
        startTime: '14:00',
        endTime: '16:00',
        status: 'COMPLETED',
      }),
      makeEvent({
        id: 'd1-b',
        date: '2026-12-04',
        classroomId: 'room-b',
        startTime: '14:00',
        endTime: '16:00',
        status: 'SCHEDULED',
      }),
      // Day 2: Room A (16:00-19:00, 3h)
      makeEvent({
        id: 'd2-a',
        date: '2026-12-05',
        classroomId: 'room-1',
        startTime: '16:00',
        endTime: '19:00',
        status: 'SCHEDULED',
      }),
      // Cancelled session & maintenance should be ignored in operating hours
      makeEvent({
        id: 'd2-cancelled',
        date: '2026-12-05',
        classroomId: 'room-b',
        startTime: '10:00',
        endTime: '12:00',
        status: 'CANCELLED',
      }),
      makeEvent({
        id: 'd2-maint',
        date: '2026-12-05',
        classroomId: 'room-b',
        category: 'CLASSROOM_MAINTENANCE',
        startTime: '12:00',
        endTime: '13:00',
        status: 'SCHEDULED',
      }),
      // Unassigned session on Day 2 (10:00-11:00, 1h)
      makeEvent({
        id: 'd2-unassigned',
        date: '2026-12-05',
        classroomId: null,
        startTime: '10:00',
        endTime: '11:00',
        status: 'SCHEDULED',
      }),
    ];

    const summary = computeCenterOccupancy({
      rooms: [roomA, roomB],
      events,
    });

    // Room A: 2h + 3h = 5h (300 min), Room B: 2h (120 min) => totalRoomMinutes = 420
    expect(summary.totalRoomMinutes).toBe(420);
    // Wall clock: Day 1 = 2h (120), Day 2 = 1h (10-11) + 3h (16-19) = 4h (240) => 360 min
    expect(summary.centerWallClockMinutes).toBe(360);
    expect(summary.unassignedMinutes).toBe(60);
    expect(summary.totalSessionsCount).toBe(4);
    expect(summary.completedSessionsCount).toBe(1);

    // Sorted by most occupied room first
    expect(summary.rooms[0].room.id).toBe('room-1');
    expect(summary.rooms[0].totalOccupiedMinutes).toBe(300);
    expect(summary.rooms[0].completedMinutes).toBe(120);
    expect(summary.rooms[0].sessionsCount).toBe(2);
    expect(summary.rooms[0].activeDaysCount).toBe(2);
    expect(summary.rooms[0].sharePercent).toBe(71);

    expect(summary.rooms[1].room.id).toBe('room-b');
    expect(summary.rooms[1].totalOccupiedMinutes).toBe(120);
    expect(summary.rooms[1].sessionsCount).toBe(1);
    expect(summary.rooms[1].activeDaysCount).toBe(1);
    expect(summary.rooms[1].sharePercent).toBe(29);
  });
});
