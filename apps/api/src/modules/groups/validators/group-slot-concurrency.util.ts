import { GroupScheduleSlot } from '../../../database/schemas/groups.schema';

export const MAX_CONCURRENT_GROUPS_PER_SLOT = 5;

const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export interface ActiveGroupSlotsItem {
  id: string;
  name: string;
  scheduleSlots: GroupScheduleSlot[] | null;
}

export interface OverlappingGroupSlotInfo {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

export interface GroupSlotConcurrencyWarning {
  slotIndex: number;
  dayOfWeek: number;
  dayNameAr: string;
  startTime: string;
  endTime: string;
  overlappingGroupsCount: number;
  totalGroupsCount: number;
  limit: number;
  overlappingGroups: OverlappingGroupSlotInfo[];
  message: string;
}

function normalizeHHmm(time: string): string {
  const trimmed = String(time || '').trim();
  return trimmed.length >= 5 ? trimmed.slice(0, 5) : trimmed;
}

/**
 * Checks each candidate weekly schedule slot against all other active groups.
 * Emits a warning whenever `limit` or more OTHER active groups already overlap
 * the same weekday and [startTime, endTime) window (so adding this group exceeds `limit`).
 */
export function detectConcurrentGroupSlotWarnings(
  candidateSlots: Array<Pick<GroupScheduleSlot, 'dayOfWeek' | 'startTime' | 'endTime'>>,
  otherActiveGroups: ActiveGroupSlotsItem[],
  limit = MAX_CONCURRENT_GROUPS_PER_SLOT,
): GroupSlotConcurrencyWarning[] {
  const warnings: GroupSlotConcurrencyWarning[] = [];

  for (let idx = 0; idx < candidateSlots.length; idx++) {
    const slot = candidateSlots[idx]!;
    const startTime = normalizeHHmm(slot.startTime);
    const endTime = normalizeHHmm(slot.endTime);
    if (!startTime || !endTime || startTime >= endTime) continue;

    const dayOfWeek = Number(slot.dayOfWeek);
    const overlappingGroups: OverlappingGroupSlotInfo[] = [];

    for (const other of otherActiveGroups) {
      const matchedSlot = (other.scheduleSlots ?? []).find((otherSlot) => {
        if (Number(otherSlot.dayOfWeek) !== dayOfWeek) return false;
        const otherStart = normalizeHHmm(otherSlot.startTime);
        const otherEnd = normalizeHHmm(otherSlot.endTime);
        return startTime < otherEnd && endTime > otherStart;
      });

      if (matchedSlot) {
        overlappingGroups.push({
          id: other.id,
          name: other.name,
          startTime: normalizeHHmm(matchedSlot.startTime),
          endTime: normalizeHHmm(matchedSlot.endTime),
        });
      }
    }

    if (overlappingGroups.length >= limit) {
      const dayNameAr = ARABIC_DAYS[dayOfWeek] ?? String(dayOfWeek);
      const totalGroupsCount = overlappingGroups.length + 1;
      warnings.push({
        slotIndex: idx,
        dayOfWeek,
        dayNameAr,
        startTime,
        endTime,
        overlappingGroupsCount: overlappingGroups.length,
        totalGroupsCount,
        limit,
        overlappingGroups,
        message: `تحذير: يوجد بالفعل ${overlappingGroups.length} مجموعات في نفس الموعد يوم ${dayNameAr} (${startTime} - ${endTime})، وبإضافة هذه المجموعة يصبح العدد ${totalGroupsCount} مجموعات (الحد الأقصى ${limit} مجموعات في نفس الساعة).`,
      });
    }
  }

  return warnings;
}
