import { SessionStatus } from '@edu-center/shared';

export interface GroupSessionActivityInput {
  id: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  status: string;
  presentCount: number;
  recordedCount: number;
}

export interface GroupSessionSummaryItem {
  id: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  status: string;
  sequenceInMonth: number | null;
  presentCount: number;
  recordedCount: number;
}

export interface GroupSessionsSummaryResult {
  groupId: string;
  yearMonth: string;
  monthlySessionsCount: number;
  completedCount: number;
  scheduledCount: number;
  cancelledCount: number;
  extraSessionsCount: number;
  completionPercent: number;
  sessions: GroupSessionSummaryItem[];
}

/**
 * Pure calculator for a group's monthly session progress (completed vs target,
 * extra sessions, scheduled remaining, cancelled, and 1-based completion sequence).
 */
export function buildGroupSessionsSummary(params: {
  groupId: string;
  yearMonth: string;
  monthlySessionsCount: number;
  sessions: GroupSessionActivityInput[];
}): GroupSessionsSummaryResult {
  const target = Math.max(1, Number(params.monthlySessionsCount) || 1);
  const sorted = [...params.sessions].sort((a, b) => {
    const byDate = a.sessionDate.localeCompare(b.sessionDate);
    if (byDate !== 0) return byDate;
    const byStart = a.startTime.localeCompare(b.startTime);
    if (byStart !== 0) return byStart;
    return a.id.localeCompare(b.id);
  });

  let completedCount = 0;
  let scheduledCount = 0;
  let cancelledCount = 0;

  const items: GroupSessionSummaryItem[] = sorted.map((session) => {
    let sequenceInMonth: number | null = null;
    const isExecuted =
      session.status === SessionStatus.COMPLETED ||
      (session.status !== SessionStatus.CANCELLED && Number(session.recordedCount ?? 0) > 0);
    if (isExecuted) {
      completedCount += 1;
      sequenceInMonth = completedCount;
    } else if (session.status === SessionStatus.CANCELLED) {
      cancelledCount += 1;
    } else {
      scheduledCount += 1;
    }

    return {
      id: session.id,
      sessionDate: session.sessionDate,
      startTime: session.startTime,
      endTime: session.endTime,
      status: session.status,
      sequenceInMonth,
      presentCount: Number(session.presentCount ?? 0),
      recordedCount: Number(session.recordedCount ?? 0),
    };
  });

  const extraSessionsCount = Math.max(0, completedCount - target);
  const completionPercent = Math.min(100, Math.round((completedCount / target) * 100));

  return {
    groupId: params.groupId,
    yearMonth: params.yearMonth,
    monthlySessionsCount: target,
    completedCount,
    scheduledCount,
    cancelledCount,
    extraSessionsCount,
    completionPercent,
    sessions: items,
  };
}
