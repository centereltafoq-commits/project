import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { ToastProvider } from '@/design-system';
import { apiClient } from '@/lib/api-client';
import { GroupMonthlyPricingSection } from './group-monthly-pricing-section';

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  extractErrorMessage: (e: unknown) => String(e),
}));

describe('GroupMonthlyPricingSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const buildYearPayload = () => ({
    groupId: 'grp-1',
    groupName: 'فيزياء 3ث',
    groupCode: 'GRP-1',
    year: 2026,
    currentYearMonth: '2026-02',
    defaultPricing: {
      monthlyPrice: 200,
      monthlySessionsCount: 4,
      calculatedSessionPrice: 50,
      revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
      teacherSharePerStudent: 150,
      centerSharePerStudent: 50,
      teacherPercentage: 0,
    },
    months: Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const ym = `2026-${String(m).padStart(2, '0')}`;
      if (m === 1) {
        return {
          yearMonth: ym,
          monthNumber: m,
          isCustom: false,
          isClosed: true,
          monthlyPrice: 200,
          monthlySessionsCount: 4,
          calculatedSessionPrice: 50,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 150,
          centerSharePerStudent: 50,
          teacherPercentage: 0,
          notes: null,
          updatedAt: null,
        };
      }
      if (m === 3) {
        return {
          yearMonth: ym,
          monthNumber: m,
          isCustom: true,
          isClosed: false,
          monthlyPrice: 300,
          monthlySessionsCount: 6,
          calculatedSessionPrice: 50,
          revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
          teacherSharePerStudent: 220,
          centerSharePerStudent: 80,
          teacherPercentage: 0,
          notes: 'مراجعة مارس',
          updatedAt: '2026-02-01T10:00:00Z',
        };
      }
      return {
        yearMonth: ym,
        monthNumber: m,
        isCustom: false,
        isClosed: false,
        monthlyPrice: 200,
        monthlySessionsCount: 4,
        calculatedSessionPrice: 50,
        revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
        teacherSharePerStudent: 150,
        centerSharePerStudent: 50,
        teacherPercentage: 0,
        notes: null,
        updatedAt: null,
      };
    }),
  });

  it('renders 12 months showing custom, default, and closed badges, allows saving custom pricing and resetting to default', async () => {
    const getSpy = vi.mocked(apiClient.get).mockResolvedValue({ data: buildYearPayload() });
    const putSpy = vi.mocked(apiClient.put).mockResolvedValue({ data: { id: 'gmp-1' } });
    const delSpy = vi.mocked(apiClient.delete).mockResolvedValue({
      data: { deleted: true, message: 'تم الإرجاع' },
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <GroupMonthlyPricingSection
            groupId="grp-1"
            selectedYearMonth="2026-03"
            canManage
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('مراجعة مارس')).toBeInTheDocument();
    expect(screen.getByText('سعر مخصص')).toBeInTheDocument();
    expect(screen.getByText('مغلق')).toBeInTheDocument();

    // Closed month (Jan) must NOT have an edit button
    expect(screen.queryByRole('button', { name: /تعديل سعر 2026-01/ })).not.toBeInTheDocument();

    // Open month (Feb) can be edited and submitted
    fireEvent.click(screen.getByRole('button', { name: /تعديل سعر 2026-02/ }));
    const priceInput = await screen.findByLabelText(/الاشتراك الشهري \(ج\.م\)/);
    fireEvent.change(priceInput, { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: /حفظ سعر الشهر/ }));

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/groups/grp-1/monthly-pricing/2026-02',
        expect.objectContaining({
          monthlyPrice: 250,
          monthlySessionsCount: 4,
        }),
      );
    });

    // Resetting custom month (Mar) calls DELETE endpoint
    fireEvent.click(screen.getByRole('button', { name: /إرجاع 2026-03 للافتراضي/ }));
    await waitFor(() => {
      expect(delSpy).toHaveBeenCalledWith('/groups/grp-1/monthly-pricing/2026-03');
    });
    expect(getSpy).toHaveBeenCalled();
  });
});
