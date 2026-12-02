import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivatePastMonthModal } from './activate-past-month-modal';

const mockPost = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    post: (...args: unknown[]) => mockPost(...args),
    get: vi.fn().mockResolvedValue({ data: { data: [] } }),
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

const groupFixture: any = {
  id: 'grp-1',
  groupCode: 'GRP-1',
  name: 'فيزياء 3ث',
  monthlyPrice: '200.00',
};

describe('ActivatePastMonthModal', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  });

  it('requires explicit warning confirmation checkbox before submitting past month activation', async () => {
    mockPost.mockResolvedValue({
      data: {
        groupId: 'grp-1',
        groupName: 'فيزياء 3ث',
        yearMonth: '2026-11',
        activatedCount: 5,
        naturallyBilledCount: 0,
        skippedExistingCount: 0,
        totalActiveCount: 5,
      },
    });
    const onActivated = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <ActivatePastMonthModal
          open
          onOpenChange={vi.fn()}
          group={groupFixture}
          defaultYearMonth="2026-11"
          onActivated={onActivated}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/تحذير هام قبل التنفيذ/i)).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: /تأكيد إدراج/i });
    expect(submitBtn).toBeDisabled();

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/finance/groups/grp-1/month-billings', {
        yearMonth: '2026-11',
        notes: undefined,
      });
    });
    expect(onActivated).toHaveBeenCalledWith('2026-11');
  });
});
