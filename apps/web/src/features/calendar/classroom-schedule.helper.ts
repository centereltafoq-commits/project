import { UnifiedCalendarEvent } from './calendar.types';

export interface ClassroomScheduleRoom {
  id: string;
  roomNumber: string;
  name: string;
  maxCapacity: number;
  status: string;
}

export type ClassroomTimelineSegment =
  | {
      kind: 'FREE';
      startTime: string;
      endTime: string;
      durationMinutes: number;
    }
  | {
      kind: 'OCCUPIED';
      startTime: string;
      endTime: string;
      durationMinutes: number;
      event: UnifiedCalendarEvent;
    }
  | {
      kind: 'MAINTENANCE';
      startTime: string;
      endTime: string;
      durationMinutes: number;
      event: UnifiedCalendarEvent;
    };

export interface ClassroomDaySchedule {
  room: ClassroomScheduleRoom;
  isUnavailable: boolean;
  unavailableReason: string | null;
  segments: ClassroomTimelineSegment[];
  occupiedCount: number;
  maintenanceCount: number;
  freeSlotsCount: number;
  totalOccupiedMinutes: number;
  totalFreeMinutes: number;
}

export const DEFAULT_CLASSROOM_DAY_START = '08:00';
export const DEFAULT_CLASSROOM_DAY_END = '23:00';

export function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDurationAr(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;

  if (hours === 0) {
    return `${mins} دقيقة`;
  }

  const hourLabel =
    hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتان' : `${hours} ساعات`;

  if (mins === 0) {
    return hourLabel;
  }

  return `${hourLabel} و ${mins} دقيقة`;
}

export function buildClassroomDaySchedule(params: {
  room: ClassroomScheduleRoom;
  dayEvents: UnifiedCalendarEvent[];
  dayStart?: string;
  dayEnd?: string;
}): ClassroomDaySchedule {
  const {
    room,
    dayEvents,
    dayStart = DEFAULT_CLASSROOM_DAY_START,
    dayEnd = DEFAULT_CLASSROOM_DAY_END,
  } = params;

  const roomEvents = dayEvents
    .filter((ev) => ev.classroomId === room.id && ev.status !== 'CANCELLED')
    .slice()
    .sort(
      (a, b) =>
        timeToMinutes(a.startTime) - timeToMinutes(b.startTime) ||
        timeToMinutes(a.endTime) - timeToMinutes(b.endTime),
    );

  const isUnavailable =
    room.status === 'MAINTENANCE' || room.status === 'INACTIVE';
  const unavailableReason =
    room.status === 'MAINTENANCE'
      ? 'قيد الصيانة العامة'
      : room.status === 'INACTIVE'
        ? 'غير مفعلة'
        : null;

  if (isUnavailable) {
    const segments: ClassroomTimelineSegment[] = roomEvents.map((ev) => {
      const dur = Math.max(
        0,
        timeToMinutes(ev.endTime) - timeToMinutes(ev.startTime),
      );
      return {
        kind:
          ev.category === 'CLASSROOM_MAINTENANCE' ? 'MAINTENANCE' : 'OCCUPIED',
        startTime: ev.startTime,
        endTime: ev.endTime,
        durationMinutes: dur,
        event: ev,
      };
    });

    const occupiedCount = segments.filter((s) => s.kind === 'OCCUPIED').length;
    const maintenanceCount = segments.filter(
      (s) => s.kind === 'MAINTENANCE',
    ).length;

    return {
      room,
      isUnavailable: true,
      unavailableReason,
      segments,
      occupiedCount,
      maintenanceCount,
      freeSlotsCount: 0,
      totalOccupiedMinutes: segments.reduce((sum, s) => sum + s.durationMinutes, 0),
      totalFreeMinutes: 0,
    };
  }

  let windowStart = timeToMinutes(dayStart);
  let windowEnd = timeToMinutes(dayEnd);

  for (const ev of roomEvents) {
    const evStart = timeToMinutes(ev.startTime);
    const evEnd = timeToMinutes(ev.endTime);
    if (evStart < windowStart) windowStart = evStart;
    if (evEnd > windowEnd) windowEnd = evEnd;
  }

  const segments: ClassroomTimelineSegment[] = [];
  let cursor = windowStart;
  let occupiedCount = 0;
  let maintenanceCount = 0;
  let freeSlotsCount = 0;
  let totalOccupiedMinutes = 0;
  let totalFreeMinutes = 0;

  for (const ev of roomEvents) {
    const evStart = timeToMinutes(ev.startTime);
    const evEnd = Math.max(evStart, timeToMinutes(ev.endTime));

    if (evStart > cursor) {
      const gap = evStart - cursor;
      segments.push({
        kind: 'FREE',
        startTime: minutesToTime(cursor),
        endTime: minutesToTime(evStart),
        durationMinutes: gap,
      });
      freeSlotsCount += 1;
      totalFreeMinutes += gap;
    }

    const dur = evEnd - evStart;
    if (ev.category === 'CLASSROOM_MAINTENANCE') {
      segments.push({
        kind: 'MAINTENANCE',
        startTime: ev.startTime,
        endTime: ev.endTime,
        durationMinutes: dur,
        event: ev,
      });
      maintenanceCount += 1;
    } else {
      segments.push({
        kind: 'OCCUPIED',
        startTime: ev.startTime,
        endTime: ev.endTime,
        durationMinutes: dur,
        event: ev,
      });
      occupiedCount += 1;
    }
    totalOccupiedMinutes += dur;

    if (evEnd > cursor) {
      cursor = evEnd;
    }
  }

  if (cursor < windowEnd) {
    const tailGap = windowEnd - cursor;
    segments.push({
      kind: 'FREE',
      startTime: minutesToTime(cursor),
      endTime: minutesToTime(windowEnd),
      durationMinutes: tailGap,
    });
    freeSlotsCount += 1;
    totalFreeMinutes += tailGap;
  }

  return {
    room,
    isUnavailable: false,
    unavailableReason: null,
    segments,
    occupiedCount,
    maintenanceCount,
    freeSlotsCount,
    totalOccupiedMinutes,
    totalFreeMinutes,
  };
}

export interface ClassroomRangeOccupancy {
  room: ClassroomScheduleRoom;
  totalOccupiedMinutes: number;
  completedMinutes: number;
  sessionsCount: number;
  activeDaysCount: number;
  sharePercent: number;
}

export interface CenterOccupancySummary {
  totalRoomMinutes: number;
  unassignedMinutes: number;
  centerWallClockMinutes: number;
  totalSessionsCount: number;
  completedSessionsCount: number;
  rooms: ClassroomRangeOccupancy[];
}

export function mergeIntervalMinutes(
  intervals: Array<{ start: number; end: number }>,
): number {
  const valid = intervals
    .filter((i) => i.end > i.start)
    .slice()
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) return 0;

  let total = 0;
  let curStart = valid[0].start;
  let curEnd = valid[0].end;

  for (let i = 1; i < valid.length; i += 1) {
    const next = valid[i];
    if (next.start <= curEnd) {
      if (next.end > curEnd) curEnd = next.end;
    } else {
      total += curEnd - curStart;
      curStart = next.start;
      curEnd = next.end;
    }
  }

  total += curEnd - curStart;
  return total;
}

export function formatHoursCompactAr(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe === 0) return '0 ساعة';
  const hours = safe / 60;
  const formatted = Number.isInteger(hours)
    ? String(hours)
    : Number(hours.toFixed(1)).toString();
  if (hours === 1) return 'ساعة واحدة';
  if (hours === 2) return 'ساعتان';
  return `${formatted} ساعة`;
}

export function computeCenterOccupancy(params: {
  rooms: ClassroomScheduleRoom[];
  events: UnifiedCalendarEvent[];
  classroomFilterId?: string;
}): CenterOccupancySummary {
  const { rooms, events, classroomFilterId } = params;

  const targetRooms = classroomFilterId
    ? rooms.filter((r) => r.id === classroomFilterId)
    : rooms;
  const targetRoomIds = new Set(targetRooms.map((r) => r.id));

  const sessionEvents = events.filter(
    (ev) => ev.category === 'GROUP_SESSION' && ev.status !== 'CANCELLED',
  );

  // Per-room intervals grouped by date to avoid double counting overlaps
  const roomDayIntervals = new Map<
    string,
    Map<string, Array<{ start: number; end: number }>>
  >();
  const roomCompletedIntervals = new Map<
    string,
    Map<string, Array<{ start: number; end: number }>>
  >();
  const roomSessionsCount = new Map<string, number>();

  // Center-wide wall-clock intervals grouped by date
  const centerDayIntervals = new Map<
    string,
    Array<{ start: number; end: number }>
  >();

  // Unassigned session intervals grouped by date
  const unassignedDayIntervals = new Map<
    string,
    Array<{ start: number; end: number }>
  >();

  let totalSessionsCount = 0;
  let completedSessionsCount = 0;

  for (const ev of sessionEvents) {
    const start = timeToMinutes(ev.startTime);
    const end = Math.max(start, timeToMinutes(ev.endTime));
    if (end <= start) continue;

    if (ev.classroomId && targetRoomIds.has(ev.classroomId)) {
      totalSessionsCount += 1;
      if (ev.status === 'COMPLETED') completedSessionsCount += 1;

      roomSessionsCount.set(
        ev.classroomId,
        (roomSessionsCount.get(ev.classroomId) ?? 0) + 1,
      );

      let byDate = roomDayIntervals.get(ev.classroomId);
      if (!byDate) {
        byDate = new Map();
        roomDayIntervals.set(ev.classroomId, byDate);
      }
      const list = byDate.get(ev.date) ?? [];
      list.push({ start, end });
      byDate.set(ev.date, list);

      if (ev.status === 'COMPLETED') {
        let compByDate = roomCompletedIntervals.get(ev.classroomId);
        if (!compByDate) {
          compByDate = new Map();
          roomCompletedIntervals.set(ev.classroomId, compByDate);
        }
        const compList = compByDate.get(ev.date) ?? [];
        compList.push({ start, end });
        compByDate.set(ev.date, compList);
      }

      const centerList = centerDayIntervals.get(ev.date) ?? [];
      centerList.push({ start, end });
      centerDayIntervals.set(ev.date, centerList);
    } else if (!ev.classroomId && !classroomFilterId) {
      totalSessionsCount += 1;
      if (ev.status === 'COMPLETED') completedSessionsCount += 1;

      const uList = unassignedDayIntervals.get(ev.date) ?? [];
      uList.push({ start, end });
      unassignedDayIntervals.set(ev.date, uList);

      const centerList = centerDayIntervals.get(ev.date) ?? [];
      centerList.push({ start, end });
      centerDayIntervals.set(ev.date, centerList);
    }
  }

  let totalRoomMinutes = 0;
  const rawRoomStats = targetRooms.map((room) => {
    const byDate = roomDayIntervals.get(room.id);
    let roomMinutes = 0;
    let activeDaysCount = 0;
    if (byDate) {
      for (const intervals of byDate.values()) {
        const dayMins = mergeIntervalMinutes(intervals);
        if (dayMins > 0) {
          roomMinutes += dayMins;
          activeDaysCount += 1;
        }
      }
    }

    const compByDate = roomCompletedIntervals.get(room.id);
    let completedMinutes = 0;
    if (compByDate) {
      for (const intervals of compByDate.values()) {
        completedMinutes += mergeIntervalMinutes(intervals);
      }
    }

    totalRoomMinutes += roomMinutes;

    return {
      room,
      totalOccupiedMinutes: roomMinutes,
      completedMinutes,
      sessionsCount: roomSessionsCount.get(room.id) ?? 0,
      activeDaysCount,
    };
  });

  let unassignedMinutes = 0;
  for (const intervals of unassignedDayIntervals.values()) {
    unassignedMinutes += mergeIntervalMinutes(intervals);
  }

  let centerWallClockMinutes = 0;
  for (const intervals of centerDayIntervals.values()) {
    centerWallClockMinutes += mergeIntervalMinutes(intervals);
  }

  const roomsWithShare: ClassroomRangeOccupancy[] = rawRoomStats
    .map((item) => ({
      ...item,
      sharePercent:
        totalRoomMinutes > 0
          ? Math.round((item.totalOccupiedMinutes / totalRoomMinutes) * 100)
          : 0,
    }))
    .sort(
      (a, b) =>
        b.totalOccupiedMinutes - a.totalOccupiedMinutes ||
        a.room.roomNumber.localeCompare(b.room.roomNumber, 'ar'),
    );

  return {
    totalRoomMinutes,
    unassignedMinutes,
    centerWallClockMinutes,
    totalSessionsCount,
    completedSessionsCount,
    rooms: roomsWithShare,
  };
}

export function buildAllClassroomsDaySchedule(params: {
  rooms: ClassroomScheduleRoom[];
  dayEvents: UnifiedCalendarEvent[];
  classroomFilterId?: string;
  dayStart?: string;
  dayEnd?: string;
}): {
  schedules: ClassroomDaySchedule[];
  unassignedEvents: UnifiedCalendarEvent[];
} {
  const { rooms, dayEvents, classroomFilterId, dayStart, dayEnd } = params;

  const filteredRooms = classroomFilterId
    ? rooms.filter((r) => r.id === classroomFilterId)
    : rooms;

  const schedules = filteredRooms.map((room) =>
    buildClassroomDaySchedule({
      room,
      dayEvents,
      dayStart,
      dayEnd,
    }),
  );

  const unassignedEvents = dayEvents
    .filter(
      (ev) =>
        !ev.classroomId &&
        ev.category === 'GROUP_SESSION' &&
        ev.status !== 'CANCELLED',
    )
    .slice()
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

  return { schedules, unassignedEvents };
}
