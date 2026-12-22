import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { SessionStatus } from '@edu-center/shared';
import { DrizzleDatabase } from '../database.module';
import { attendance, GroupScheduleSlot, sessions } from '../schemas';

type DrizzleExecutor =
  | DrizzleDatabase
  | Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

function slotTimeKey(slot: { dayOfWeek: number; startTime: string; endTime: string }): string {
  return `${Number(slot.dayOfWeek)}|${slot.startTime.slice(0, 5)}|${slot.endTime.slice(0, 5)}`;
}

/**
 * Computes schedule slots that existed previously and are no longer present in the next slot list.
 */
export function findRemovedScheduleSlots(
  previousSlots: GroupScheduleSlot[] | null | undefined,
  nextSlots: GroupScheduleSlot[] | null | undefined,
): GroupScheduleSlot[] {
  const prev = previousSlots ?? [];
  if (prev.length === 0) return [];
  const nextKeys = new Set((nextSlots ?? []).map((s) => slotTimeKey(s)));
  return prev.filter((s) => !nextKeys.has(slotTimeKey(s)));
}

/**
 * Surgically deletes future SCHEDULED sessions (with zero attendance rows) that match
 * removed recurring weekly slots, so deleted/changed schedules never reappear in Calendar
 * or classroom timetables while preserving past, completed, attended, or custom sessions.
 */
export async function deleteFutureEmptySessionsForRemovedSlots(
  executor: DrizzleExecutor,
  params: {
    groupId: string;
    removedSlots: GroupScheduleSlot[];
    todayIso: string;
    classroomIdFilter?: string | null;
  },
): Promise<number> {
  if (params.removedSlots.length === 0) return 0;

  const removedKeys = new Set(params.removedSlots.map((s) => slotTimeKey(s)));
  const conditions = [
    eq(sessions.groupId, params.groupId),
    gte(sessions.sessionDate, params.todayIso),
    eq(sessions.status, SessionStatus.SCHEDULED),
    sql`NOT EXISTS (SELECT 1 FROM ${attendance} a WHERE a.session_id = ${sessions.id})`,
  ];
  if (params.classroomIdFilter) {
    conditions.push(eq(sessions.classroomId, params.classroomIdFilter));
  }

  const candidateSessions = await executor
    .select({
      id: sessions.id,
      sessionDate: sessions.sessionDate,
      startTime: sessions.startTime,
      endTime: sessions.endTime,
    })
    .from(sessions)
    .where(and(...conditions));

  const sessionIdsToDelete: string[] = [];
  for (const sess of candidateSessions) {
    const [y, m, d] = sess.sessionDate.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
    const key = slotTimeKey({
      dayOfWeek,
      startTime: sess.startTime,
      endTime: sess.endTime,
    });
    if (removedKeys.has(key)) {
      sessionIdsToDelete.push(sess.id);
    }
  }

  if (sessionIdsToDelete.length === 0) return 0;

  const deleted = await executor
    .delete(sessions)
    .where(inArray(sessions.id, sessionIdsToDelete))
    .returning({ id: sessions.id });

  return deleted.length;
}
