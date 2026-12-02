import * as React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/design-system';
import { TransferStudentModal } from './transfer-student-modal';

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
  extractErrorMessage: (e: unknown) => String(e),
}));

describe('TransferStudentModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue({
      data: {
        groups: [
          { id: 'grp-1', groupCode: 'GRP-1', name: 'فيزياء 3ث', monthlyPrice: '200.00', isActive: true },
          { id: 'grp-2', groupCode: 'GRP-2', name: 'كيمياء 3ث', monthlyPrice: '300.00', isActive: true },
        ],
      },
    });
    mockPost.mockResolvedValue({ data: { targetGroupName: 'كيمياء 3ث' } });
  });

  it('auto-selects CURRENT_MONTH_WAIVE_NEW and disables WAIVE_OLD when student already paid current month', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <TransferStudentModal
            open
            onOpenChange={() => undefined}
            sourceGroup={{ id: 'grp-1', name: 'فيزياء 3ث', groupCode: 'GRP-1' } as any}
            enrollment={{
              id: 'enr-1',
              studentId: 'stu-1',
              studentName: 'يوسف أحمد',
              studentCode: 'STU-2026-0001',
              monthSummary: { totalPaid: 200, totalDue: 200, remaining: 0 },
            } as any}
            selectedYearMonth="2026-11"
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/ملخص دقيق للي هيحصل فور تأكيد النقل/)).toBeInTheDocument();
    });

    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    // 0 = NEXT_MONTH, 1 = CURRENT_MONTH_WAIVE_OLD (disabled), 2 = CURRENT_MONTH_WAIVE_NEW (checked)
    expect(radios[1].disabled).toBe(true);
    expect(radios[2].checked).toBe(true);
  });
});
