import { describe, expect, it, vi } from 'vitest';
import { ClassroomsRepository } from './classrooms.repository';

const ROOM_A = '11111111-1111-4111-8111-111111111111';
const ROOM_B = '22222222-2222-4222-8222-222222222222';
const GROUP_1 = '33333333-3333-4333-8333-333333333333';

function createReleaseDbMock(
  groupRow: {
    id: string;
    defaultClassroomId: string | null;
    scheduleSlots: Array<{
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      classroomId?: string | null;
    }>;
  },
  candidateSessions: Array<{
    id: string;
    sessionDate: string;
    startTime: string;
    endTime: string;
  }> = [],
) {
  const updateSetCalls: Array<Record<string, unknown>> = [];
  let deleteCalls = 0;

  const tx = {
    select: vi.fn().mockImplementation((fields?: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          if (fields && 'sessionDate' in fields) {
            return Promise.resolve(candidateSessions);
          }
          return {
            limit: vi.fn().mockResolvedValue([
              {
                ...groupRow,
                name: 'مجموعة تجربة',
                groupCode: 'GRP-1',
                subject: 'إنجليزي',
                gradeLevel: '1ع',
                primaryTeacherId: 'tea-1',
                maxStudents: 40,
              },
            ]),
          };
        },
      }),
    })),
    update: vi.fn().mockImplementation(() => ({
      set: (payload: Record<string, unknown>) => {
        updateSetCalls.push(payload);
        return {
          where: () => ({
            returning: vi.fn().mockResolvedValue([]),
          }),
        };
      },
    })),
    delete: vi.fn().mockImplementation(() => {
      deleteCalls += 1;
      return {
        where: () => ({
          returning: vi.fn().mockResolvedValue(
            candidateSessions.map((s) => ({ id: s.id })),
          ),
        }),
      };
    }),
  };

  const db = {
    transaction: vi
      .fn()
      .mockImplementation(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
  };

  return { db, updateSetCalls, getDeleteCalls: () => deleteCalls };
}

describe('ClassroomsRepository - releaseGroup split-brain & slot removal safeguard', () => {
  it('removes released room slot, preserves other room slot, and promotes remaining valid classroomId to defaultClassroomId', async () => {
    const { db, updateSetCalls } = createReleaseDbMock({
      id: GROUP_1,
      defaultClassroomId: ROOM_B,
      scheduleSlots: [
        { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: ROOM_A },
        { dayOfWeek: 2, startTime: '13:00', endTime: '15:00', classroomId: ROOM_B },
      ],
    });

    const repo = new ClassroomsRepository(db as any);
    const result = await repo.releaseGroup(ROOM_B, GROUP_1, false);

    expect(result?.wasLinked).toBe(true);
    expect(updateSetCalls[0]).toMatchObject({
      defaultClassroomId: ROOM_A,
      scheduleSlots: [
        { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: ROOM_A },
      ],
    });
  });

  it('clears unassigned legacy slots when releasing the default room and deletes matching future empty sessions', async () => {
    const { db, updateSetCalls, getDeleteCalls } = createReleaseDbMock(
      {
        id: GROUP_1,
        defaultClassroomId: ROOM_B,
        scheduleSlots: [
          { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: null },
        ],
      },
      [
        // 2026-12-26 is Saturday (dayOfWeek = 6)
        { id: 'sess-1', sessionDate: '2026-12-26', startTime: '13:00', endTime: '15:00' },
      ],
    );

    const repo = new ClassroomsRepository(db as any);
    const result = await repo.releaseGroup(ROOM_B, GROUP_1, true);

    expect(updateSetCalls[0]).toMatchObject({
      defaultClassroomId: null,
      scheduleSlots: [],
    });
    expect(getDeleteCalls()).toBe(1);
    expect(result?.clearedSessionsCount).toBe(1);
  });

  it('sets defaultClassroomId to null when remaining slots contain malformed non-UUID classroomIds', async () => {
    const { db, updateSetCalls } = createReleaseDbMock({
      id: GROUP_1,
      defaultClassroomId: ROOM_B,
      scheduleSlots: [
        { dayOfWeek: 1, startTime: '13:00', endTime: '15:00', classroomId: 'invalid-uuid' },
        { dayOfWeek: 2, startTime: '13:00', endTime: '15:00', classroomId: ROOM_B },
      ],
    });

    const repo = new ClassroomsRepository(db as any);
    await repo.releaseGroup(ROOM_B, GROUP_1, false);

    expect(updateSetCalls[0]).toMatchObject({
      defaultClassroomId: null,
    });
  });

  it('heals legacy null defaultClassroomId by promoting a remaining valid slot classroomId', async () => {
    const { db, updateSetCalls } = createReleaseDbMock({
      id: GROUP_1,
      defaultClassroomId: null,
      scheduleSlots: [
        { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: ROOM_A },
        { dayOfWeek: 2, startTime: '13:00', endTime: '15:00', classroomId: ROOM_B },
      ],
    });

    const repo = new ClassroomsRepository(db as any);
    await repo.releaseGroup(ROOM_B, GROUP_1, false);

    expect(updateSetCalls[0]).toMatchObject({
      defaultClassroomId: ROOM_A,
      scheduleSlots: [
        { dayOfWeek: 6, startTime: '13:00', endTime: '15:00', classroomId: ROOM_A },
      ],
    });
  });

  it('returns null from findById without querying DB when classroomId is not a valid UUID', async () => {
    const select = vi.fn();
    const repo = new ClassroomsRepository({ select } as any);

    await expect(repo.findById('not-a-uuid')).resolves.toBeNull();
    expect(select).not.toHaveBeenCalled();
  });
});
