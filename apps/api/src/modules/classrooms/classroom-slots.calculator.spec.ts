import { describe, expect, it } from 'vitest';
import { computeFreeTimeSlots } from './classroom-slots.calculator';

describe('computeFreeTimeSlots', () => {
  it('returns the full working window when there are no busy intervals', () => {
    const result = computeFreeTimeSlots([], '08:00', '23:00', 60);
    expect(result).toEqual([
      { startTime: '08:00', endTime: '23:00', durationMinutes: 900 },
    ]);
  });

  it('merges overlapping busy slots and filters out gaps shorter than minDurationMinutes', () => {
    const result = computeFreeTimeSlots(
      [
        { startTime: '10:00', endTime: '12:00' },
        { startTime: '11:30', endTime: '13:30' },
        { startTime: '14:00', endTime: '16:00' },
      ],
      '08:00',
      '20:00',
      60,
    );

    // 13:30 -> 14:00 is only 30 min (< 60), so it must be omitted
    expect(result).toEqual([
      { startTime: '08:00', endTime: '10:00', durationMinutes: 120 },
      { startTime: '16:00', endTime: '20:00', durationMinutes: 240 },
    ]);
  });

  it('returns empty array when the entire working window is covered', () => {
    const result = computeFreeTimeSlots(
      [{ startTime: '07:00', endTime: '23:30' }],
      '08:00',
      '23:00',
      30,
    );
    expect(result).toEqual([]);
  });
});
