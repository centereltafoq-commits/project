import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BulkActivateGroupsMonthModal } from './bulk-activate-groups-month-modal';

const mockPost = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    post: (...args: unknown[]) => mockPost(...args),
    get: vi.fn().mockResolvedValue({ data: { groups: [] } }),
  },
  extractErrorMessage: (err: unknown) => (err instanceof Error ? err.message : 'خطأ'),
}));

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: vi.fn() }),
  };
});

describe('BulkActivateGroupsMonthModal', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  });

  it('requires warning checkbox confirmation and submits applyToAllActiveGroups to bulk endpoint', async () => {
    mockPost.mockResolvedValue({
      data: {
        yearMonth: '2026-11',
        groupsProcessedCount: 86,
        activatedStudentsCount: 950,
        naturallyBilledCount: 36,
        skippedExistingCount: 0,
      },
    });
    const onOpenChange = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <BulkActivateGroupsMonthModal open onOpenChange={onOpenChange} />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/تحذير مالي هام جداً/i)).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: /تأكيد إدراج/i });
    expect(submitBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox'));
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        '/finance/groups/bulk-month-billings',
        expect.objectContaining({
          applyToAllActiveGroups: true,
        }),
      );
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
