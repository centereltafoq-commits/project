export interface FreeTimeSlot {
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface BusyTimeSlot {
  startTime: string;
  endTime: string;
  label: string;
  teacherName?: string;
  type: 'GROUP' | 'SESSION' | 'MAINTENANCE';
}

export interface DailyRoomSlotsItem {
  classroom: {
    id: string;
    roomNumber: string;
    name: string;
    maxCapacity: number;
    seatsCount: number;
    equipment: string[];
  };
  freeSlots: FreeTimeSlot[];
  busySlots: BusyTimeSlot[];
  totalFreeMinutes: number;
}

export interface DailyAvailableSlotsResponse {
  date: string;
  dayOfWeek: number;
  workStart: string;
  workEnd: string;
  minDurationMinutes: number;
  rooms: DailyRoomSlotsItem[];
}

function toMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

function toHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeFreeTimeSlotsClient(
  busy: Array<{ startTime: string; endTime: string }>,
  workStart = '08:00',
  workEnd = '23:00',
  minDurationMinutes = 30,
): FreeTimeSlot[] {
  const start = toMinutes(workStart);
  const end = toMinutes(workEnd);
  if (end <= start) return [];

  const sorted = busy
    .map((b) => ({
      s: Math.max(start, toMinutes(b.startTime)),
      e: Math.min(end, toMinutes(b.endTime)),
    }))
    .filter((b) => b.e > b.s)
    .sort((a, b) => a.s - b.s || a.e - b.e);

  const merged: Array<{ s: number; e: number }> = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (!last || item.s > last.e) {
      merged.push({ ...item });
    } else if (item.e > last.e) {
      last.e = item.e;
    }
  }

  const free: FreeTimeSlot[] = [];
  let cursor = start;
  for (const b of merged) {
    if (b.s > cursor && b.s - cursor >= minDurationMinutes) {
      free.push({
        startTime: toHHMM(cursor),
        endTime: toHHMM(b.s),
        durationMinutes: b.s - cursor,
      });
    }
    cursor = Math.max(cursor, b.e);
  }
  if (end > cursor && end - cursor >= minDurationMinutes) {
    free.push({
      startTime: toHHMM(cursor),
      endTime: toHHMM(end),
      durationMinutes: end - cursor,
    });
  }
  return free;
}

export function formatDurationAr(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins} دقيقة`;
  const hrsLabel =
    hrs === 1 ? 'ساعة' : hrs === 2 ? 'ساعتان' : hrs <= 10 ? `${hrs} ساعات` : `${hrs} ساعة`;
  if (mins === 0) return hrsLabel;
  if (mins === 30) return `${hrsLabel} ونصف`;
  return `${hrsLabel} و${mins} د`;
}
