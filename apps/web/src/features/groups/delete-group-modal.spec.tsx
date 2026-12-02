import * as React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/design-system';
import { DeleteGroupModal } from './delete-group-modal';

const mockGet = vi.fn();
const mockDelete = vi.fn();
const mockPost = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
  extractErrorMessage: (e: unknown) => String(e),
}));

describe('DeleteGroupModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows hard delete when group has no financial history', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        groupId: 'g-1',
        groupName: 'فيزياء 3ث',
        groupCode: 'GRP-1001',
        isActive: true,
        enrollmentsCount: 0,
        activeEnrollmentsCount: 0,
        sessionsCount: 0,
        completedSessionsCount: 0,
        paymentAllocationsCount: 0,
        teacherPayoutsCount: 0,
        closedOrPaidRecordsCount: 0,
        canHardDelete: true,
        reasons: [],
      },
    });
    mockDelete.mockResolvedValueOnce({ data: { deleted: true } });

    const onDeleted = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <DeleteGroupModal
            open
            onOpenChange={() => undefined}
            group={{ id: 'g-1', name: 'فيزياء 3ث', groupCode: 'GRP-1001', isActive: true }}
            onDeleted={onDeleted}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    const deleteBtn = await screen.findByRole('button', { name: /حذف المجموعة نهائياً/ });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith('/groups/g-1');
      expect(onDeleted).toHaveBeenCalled();
    });
  });

  it('hides hard delete and offers cancel/archive when financial history exists', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        groupId: 'g-2',
        groupName: 'رياضيات 2ث',
        groupCode: 'GRP-1002',
        isActive: true,
        enrollmentsCount: 10,
        activeEnrollmentsCount: 10,
        sessionsCount: 4,
        completedSessionsCount: 4,
        paymentAllocationsCount: 8,
        teacherPayoutsCount: 1,
        closedOrPaidRecordsCount: 0,
        canHardDelete: false,
        reasons: ['يوجد 8 إيصال/تخصيص تحصيل مرتبط بهذه المجموعة'],
      },
    });
    mockPost.mockResolvedValueOnce({
      data: { cancelled: true, cancelledEnrollmentsCount: 10, cancelledSessionsCount: 2 },
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <DeleteGroupModal
            open
            onOpenChange={() => undefined}
            group={{ id: 'g-2', name: 'رياضيات 2ث', groupCode: 'GRP-1002', isActive: true }}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/يوجد 8 إيصال\/تخصيص تحصيل مرتبط بهذه المجموعة/),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /حذف المجموعة نهائياً/ })).not.toBeInTheDocument();

    const cancelBtn = screen.getByRole('button', { name: /إلغاء وإيقاف المجموعة/ });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/groups/g-2/cancel');
    });
  });
});
