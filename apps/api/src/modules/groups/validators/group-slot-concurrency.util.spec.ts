import { describe, expect, it } from 'vitest';
import {
  detectConcurrentGroupSlotWarnings,
  MAX_CONCURRENT_GROUPS_PER_SLOT,
} from './group-slot-concurrency.util';

describe('detectConcurrentGroupSlotWarnings (max 5 concurrent groups warning)', () => {
  const makeGroup = (id: string, name: string, dayOfWeek: number, startTime: string, endTime: string) => ({
    id,
    name,
    scheduleSlots: [{ dayOfWeek, startTime, endTime, classroomId: null }],
  });

  it('returns no warning when fewer than 5 other active groups overlap the slot', () => {
    const otherGroups = [
      makeGroup('g-1', 'رياضيات أ', 6, '16:00', '18:00'),
      makeGroup('g-2', 'فيزياء أ', 6, '16:00', '18:00'),
      makeGroup('g-3', 'كيمياء أ', 6, '16:30', '18:30'),
      makeGroup('g-4', 'أحياء أ', 6, '15:00', '17:00'),
    ];

    const warnings = detectConcurrentGroupSlotWarnings(
      [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00' }],
      otherGroups,
    );

    expect(warnings).toHaveLength(0);
  });

  it('returns a clear Arabic warning when 5 or more other active groups overlap the same weekday/time', () => {
    const otherGroups = [
      makeGroup('g-1', 'رياضيات أ', 6, '16:00', '18:00'),
      makeGroup('g-2', 'فيزياء أ', 6, '16:00', '18:00'),
      makeGroup('g-3', 'كيمياء أ', 6, '16:30', '18:30'),
      makeGroup('g-4', 'أحياء أ', 6, '15:00', '17:00'),
      makeGroup('g-5', 'عربي أ', 6, '17:00', '19:00'),
      // Non-overlapping on same day (ends right at 16:00)
      makeGroup('g-6', 'إنجليزي أ', 6, '14:00', '16:00'),
      // Different weekday
      makeGroup('g-7', 'فرنساوي أ', 1, '16:00', '18:00'),
    ];

    const warnings = detectConcurrentGroupSlotWarnings(
      [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00' }],
      otherGroups,
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      slotIndex: 0,
      dayOfWeek: 6,
      dayNameAr: 'السبت',
      startTime: '16:00',
      endTime: '18:00',
      overlappingGroupsCount: 5,
      totalGroupsCount: 6,
      limit: MAX_CONCURRENT_GROUPS_PER_SLOT,
    });
    expect(warnings[0]!.overlappingGroups).toHaveLength(5);
    expect(warnings[0]!.message).toContain('تحذير');
    expect(warnings[0]!.message).toContain('5 مجموعات');
  });
});
