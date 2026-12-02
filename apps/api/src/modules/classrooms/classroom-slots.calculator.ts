export interface TimeSlotInterval {
  startTime: string;
  endTime: string;
}

export interface FreeTimeSlot extends TimeSlotInterval {
  durationMinutes: number;
}

export function timeToMinutes(hhmm: string): number {
  const parts = String(hhmm || '').split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Pure, side-effect-free interval subtraction utility that computes available
 * (free) time windows inside `[workStart, workEnd]` given a list of busy intervals.
 */
export function computeFreeTimeSlots(
  busyIntervals: TimeSlotInterval[],
  workStart = '08:00',
  workEnd = '23:00',
  minDurationMinutes = 30,
): FreeTimeSlot[] {
  const dayStart = timeToMinutes(workStart);
  const dayEnd = timeToMinutes(workEnd);
  if (dayEnd <= dayStart) return [];

  const normalized = busyIntervals
    .map((b) => ({
      start: Math.max(dayStart, timeToMinutes(b.startTime)),
      end: Math.min(dayEnd, timeToMinutes(b.endTime)),
    }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of normalized) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) {
      merged.push({ ...interval });
    } else if (interval.end > last.end) {
      last.end = interval.end;
    }
  }

  const free: FreeTimeSlot[] = [];
  let cursor = dayStart;

  for (const busy of merged) {
    if (busy.start > cursor) {
      const duration = busy.start - cursor;
      if (duration >= minDurationMinutes) {
        free.push({
          startTime: minutesToTime(cursor),
          endTime: minutesToTime(busy.start),
          durationMinutes: duration,
        });
      }
    }
    cursor = Math.max(cursor, busy.end);
  }

  if (dayEnd > cursor) {
    const duration = dayEnd - cursor;
    if (duration >= minDurationMinutes) {
      free.push({
        startTime: minutesToTime(cursor),
        endTime: minutesToTime(dayEnd),
        durationMinutes: duration,
      });
    }
  }

  return free;
}
