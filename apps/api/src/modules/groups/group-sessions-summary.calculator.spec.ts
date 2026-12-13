import { describe, expect, it } from 'vitest';
import { SessionStatus } from '@edu-center/shared';
import { buildGroupSessionsSummary } from './group-sessions-summary.calculator';

describe('buildGroupSessionsSummary', () => {
  it('counts completed, scheduled, and cancelled sessions with 1-based sequence only on completed sessions', () => {
    const res = buildGroupSessionsSummary({
      groupId: 'grp-1',
      yearMonth: '2026-12',
      monthlySessionsCount: 4,
      sessions: [
        {
          id: 's-3',
          sessionDate: '2026-12-19',
          startTime: '16:00:00',
          endTime: '18:00:00',
          status: SessionStatus.SCHEDULED,
          presentCount: 0,
          recordedCount: 0,
        },
        {
          id: 's-1',
          sessionDate: '2026-12-05',
          startTime: '16:00:00',
          endTime: '18:00:00',
          status: SessionStatus.COMPLETED,
          presentCount: 8,
          recordedCount: 9,
        },
        {
          id: 's-cancel',
          sessionDate: '2026-12-08',
          startTime: '16:00:00',
          endTime: '18:00:00',
          status: SessionStatus.CANCELLED,
          presentCount: 0,
          recordedCount: 0,
        },
        {
          id: 's-2',
          sessionDate: '2026-12-12',
          startTime: '16:00:00',
          endTime: '18:00:00',
          status: SessionStatus.COMPLETED,
          presentCount: 7,
          recordedCount: 9,
        },
      ],
    });

    expect(res.completedCount).toBe(2);
    expect(res.scheduledCount).toBe(1);
    expect(res.cancelledCount).toBe(1);
    expect(res.extraSessionsCount).toBe(0);
    expect(res.completionPercent).toBe(50);
    expect(res.sessions.map((s) => ({ id: s.id, seq: s.sequenceInMonth }))).toEqual([
      { id: 's-1', seq: 1 },
      { id: 's-cancel', seq: null },
      { id: 's-2', seq: 2 },
      { id: 's-3', seq: null },
    ]);
  });

  it('caps completionPercent at 100 and computes extraSessionsCount when exceeding monthly target', () => {
    const res = buildGroupSessionsSummary({
      groupId: 'grp-1',
      yearMonth: '2026-12',
      monthlySessionsCount: 4,
      sessions: [1, 2, 3, 4, 5].map((n) => ({
        id: `s-${n}`,
        sessionDate: `2026-12-0${n}`,
        startTime: '14:00:00',
        endTime: '16:00:00',
        status: SessionStatus.COMPLETED,
        presentCount: 5,
        recordedCount: 5,
      })),
    });

    expect(res.completedCount).toBe(5);
    expect(res.extraSessionsCount).toBe(1);
    expect(res.completionPercent).toBe(100);
    expect(res.sessions[4]?.sequenceInMonth).toBe(5);
  });

  it('handles empty month cleanly with zero counts', () => {
    const res = buildGroupSessionsSummary({
      groupId: 'grp-1',
      yearMonth: '2026-12',
      monthlySessionsCount: 4,
      sessions: [],
    });

    expect(res.completedCount).toBe(0);
    expect(res.scheduledCount).toBe(0);
    expect(res.cancelledCount).toBe(0);
    expect(res.extraSessionsCount).toBe(0);
    expect(res.completionPercent).toBe(0);
    expect(res.sessions).toEqual([]);
  });

  it('treats a SCHEDULED session with recorded attendance as executed/completed to align with Finance and Attendance views', () => {
    const res = buildGroupSessionsSummary({
      groupId: 'grp-1',
      yearMonth: '2026-12',
      monthlySessionsCount: 4,
      sessions: [
        {
          id: 's-1',
          sessionDate: '2026-12-05',
          startTime: '16:00:00',
          endTime: '18:00:00',
          status: SessionStatus.SCHEDULED,
          presentCount: 5,
          recordedCount: 6,
        },
      ],
    });

    expect(res.completedCount).toBe(1);
    expect(res.scheduledCount).toBe(0);
    expect(res.sessions[0]?.sequenceInMonth).toBe(1);
  });
});
