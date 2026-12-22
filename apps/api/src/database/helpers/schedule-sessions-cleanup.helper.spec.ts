import { describe, expect, it, vi } from 'vitest';
import {
  deleteFutureEmptySessionsForRemovedSlots,
  findRemovedScheduleSlots,
} from './schedule-sessions-cleanup.helper';

describe('schedule-sessions-cleanup.helper', () => {
  it('identifies only slots removed from previousSlots when comparing by dayOfWeek/startTime/endTime', () => {
    const removed = findRemovedScheduleSlots(
      [
        { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: 'room-1' },
        { dayOfWeek: 2, startTime: '16:00', endTime: '18:00', classroomId: 'room-1' },
      ],
      [
        { dayOfWeek: 2, startTime: '16:00:00', endTime: '18:00:00', classroomId: 'room-2' },
        { dayOfWeek: 0, startTime: '14:00', endTime: '16:00', classroomId: 'room-2' },
      ],
    );

    expect(removed).toEqual([
      { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: 'room-1' },
    ]);
  });

  it('deletes only future empty SCHEDULED sessions matching removed slots and preserves custom/other sessions', async () => {
    const deletedWhereSpy = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: 'sess-sat-1' }]),
    });
    const executor = {
      select: vi.fn().mockReturnValue({
        from: () => ({
          where: vi.fn().mockResolvedValue([
            // 2026-12-26 is Saturday (dayOfWeek = 6) -> matches removed slot
            { id: 'sess-sat-1', sessionDate: '2026-12-26', startTime: '13:00', endTime: '15:00' },
            // 2026-12-25 is Friday (dayOfWeek = 5) -> custom makeup session, must NOT be deleted
            { id: 'sess-fri-custom', sessionDate: '2026-12-25', startTime: '10:00', endTime: '12:00' },
          ]),
        }),
      }),
      delete: vi.fn().mockReturnValue({
        where: deletedWhereSpy,
      }),
    };

    const count = await deleteFutureEmptySessionsForRemovedSlots(executor as any, {
      groupId: 'grp-1',
      removedSlots: [{ dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: 'room-1' }],
      todayIso: '2026-12-22',
    });

    expect(count).toBe(1);
    expect(executor.delete).toHaveBeenCalledTimes(1);
  });

  it('skips DB queries entirely when removedSlots is empty', async () => {
    const select = vi.fn();
    const count = await deleteFutureEmptySessionsForRemovedSlots({ select } as any, {
      groupId: 'grp-1',
      removedSlots: [],
      todayIso: '2026-12-22',
    });

    expect(count).toBe(0);
    expect(select).not.toHaveBeenCalled();
  });
});
