import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CenterRevenueCategory, PaymentMethod } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { OtherRevenuesTab } from './other-revenues-tab';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/design-system', async () => ({
  ...(await vi.importActual<typeof import('@/design-system')>('@/design-system')),
  useToast: () => ({ notify: vi.fn() }),
}));

describe('OtherRevenuesTab', () => {
  it('renders monthly extra revenues summary and submits a new notebook revenue', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'rev-1',
            category: CenterRevenueCategory.NOTEBOOKS,
            title: 'مذكرة لغة عربية أولى ثانوي',
            amount: 600,
            revenueDate: '2026-12-23',
            yearMonth: '2026-12',
            paymentMethod: PaymentMethod.CASH,
            recordedByName: 'أ/ محمد',
            notes: null,
          },
        ],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        summary: {
          monthTotal: 600,
          filteredTotal: 600,
          byCategory: { [CenterRevenueCategory.NOTEBOOKS]: 600 },
        },
      },
    } as any);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { id: 'rev-2' } } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <OtherRevenuesTab yearMonth="2026-12" />
        </QueryClientProvider>,
      );

      expect(await screen.findByText('مذكرة لغة عربية أولى ثانوي')).toBeInTheDocument();
      expect(screen.getAllByText(/\+600 ج\.م/).length).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole('button', { name: /تسجيل إيراد إضافي/ }));
      fireEvent.change(await screen.findByLabelText('بيان / عنوان الإيراد'), {
        target: { value: 'مذكرة مراجعة رياضيات' },
      });
      fireEvent.change(screen.getByLabelText('المبلغ (ج.م)'), {
        target: { value: '350' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'حفظ وإضافة للربح' }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith(
          '/finance/other-revenues',
          expect.objectContaining({
            category: CenterRevenueCategory.NOTEBOOKS,
            title: 'مذكرة مراجعة رياضيات',
            amount: 350,
            yearMonth: '2026-12',
          }),
        );
      });
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
});
