import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivateGroupMonthModal } from './activate-group-month-modal';

const mockPost = vi.fn();
const mockGet = vi.fn();
const mockNotify = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
  },
  extractErrorMessage: (err: unknown) =>
    err instanceof Error ? err.message : 'حدث خطأ غير متوقع',
}));

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: mockNotify }),
  };
});

const groupFixture: any = {
  id: 'grp-1',
  groupCode: 'GRP-001',
  name: 'مجموعة 3 ثانوي فيزياء',
  monthlyPrice: '250.00',
};

describe('ActivateGroupMonthModal', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  });

  it('submits group month activation for all active students and calls onActivated', async () => {
    const onOpenChange = vi.fn();
    const onActivated = vi.fn();
    mockPost.mockResolvedValue({
      data: {
        groupId: 'grp-1',
        groupName: 'مجموعة 3 ثانوي فيزياء',
        yearMonth: '2026-10',
        activatedCount: 12,
        naturallyBilledCount: 0,
        skippedExistingCount: 2,
        totalActiveCount: 14,
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ActivateGroupMonthModal
          open
          onOpenChange={onOpenChange}
          group={groupFixture}
          defaultYearMonth="2026-10"
          onActivated={onActivated}
        />
      </QueryClientProvider>,
    );

    const submitBtn = screen.getByRole('button', { name: /تأكيد تفعيل/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/finance/groups/grp-1/month-billings', {
        yearMonth: '2026-10',
        notes: undefined,
      });
    });

    expect(onActivated).toHaveBeenCalledWith('2026-10');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mockNotify).toHaveBeenCalledWith(expect.stringContaining('12'), 'success');
  });
});
