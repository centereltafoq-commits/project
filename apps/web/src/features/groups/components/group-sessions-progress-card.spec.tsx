import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SessionStatus } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { GroupSessionsProgressCard } from './group-sessions-progress-card';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

describe('GroupSessionsProgressCard', () => {
  it('displays completed vs target sessions, scheduled/cancelled counts, and session date cards', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        groupId: 'grp-1',
        yearMonth: '2026-12',
        monthlySessionsCount: 4,
        completedCount: 2,
        scheduledCount: 1,
        cancelledCount: 1,
        extraSessionsCount: 0,
        completionPercent: 50,
        sessions: [
          {
            id: 's-1',
            sessionDate: '2026-12-05',
            startTime: '16:00:00',
            endTime: '18:00:00',
            status: SessionStatus.COMPLETED,
            sequenceInMonth: 1,
            presentCount: 8,
            recordedCount: 9,
          },
          {
            id: 's-2',
            sessionDate: '2026-12-12',
            startTime: '16:00:00',
            endTime: '18:00:00',
            status: SessionStatus.COMPLETED,
            sequenceInMonth: 2,
            presentCount: 7,
            recordedCount: 9,
          },
          {
            id: 's-3',
            sessionDate: '2026-12-19',
            startTime: '16:00:00',
            endTime: '18:00:00',
            status: SessionStatus.SCHEDULED,
            sequenceInMonth: null,
            presentCount: 0,
            recordedCount: 0,
          },
          {
            id: 's-4',
            sessionDate: '2026-12-22',
            startTime: '16:00:00',
            endTime: '18:00:00',
            status: SessionStatus.CANCELLED,
            sequenceInMonth: null,
            presentCount: 0,
            recordedCount: 0,
          },
        ],
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <GroupSessionsProgressCard
              groupId="grp-1"
              monthlySessionsCount={4}
              yearMonth="2026-12"
              onYearMonthChange={vi.fn()}
            />
          </QueryClientProvider>
        </MemoryRouter>,
      );

      expect(await screen.findByText('الحصة 1 من 4')).toBeInTheDocument();
      expect(screen.getByText('الحصة 2 من 4')).toBeInTheDocument();
      expect(screen.getByText('حضر 8/9')).toBeInTheDocument();
      expect(screen.getByText('مجدولة')).toBeInTheDocument();
      expect(screen.getByText('ملغاة')).toBeInTheDocument();
      expect(screen.getByText('50%')).toBeInTheDocument();
      expect(getSpy).toHaveBeenCalledWith('/groups/grp-1/sessions-summary', {
        params: { yearMonth: '2026-12' },
      });
    } finally {
      getSpy.mockRestore();
    }
  });

  it('shows extra sessions badge when completed sessions exceed monthly target', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        groupId: 'grp-1',
        yearMonth: '2026-12',
        monthlySessionsCount: 4,
        completedCount: 5,
        scheduledCount: 0,
        cancelledCount: 0,
        extraSessionsCount: 1,
        completionPercent: 100,
        sessions: [
          {
            id: 's-5',
            sessionDate: '2026-12-28',
            startTime: '16:00:00',
            endTime: '18:00:00',
            status: SessionStatus.COMPLETED,
            sequenceInMonth: 5,
            presentCount: 9,
            recordedCount: 9,
          },
        ],
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <GroupSessionsProgressCard
              groupId="grp-1"
              monthlySessionsCount={4}
              yearMonth="2026-12"
              onYearMonthChange={vi.fn()}
            />
          </QueryClientProvider>
        </MemoryRouter>,
      );

      expect(await screen.findByText('+1 إضافية')).toBeInTheDocument();
      expect(screen.getByText('الحصة 5 من 4 (إضافية)')).toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
    }
  });
});
