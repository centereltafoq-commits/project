import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/design-system';
import { apiClient } from '@/lib/api-client';
import { formatDateAr } from '@/lib/formatters';
import { PayoutsSubtable } from './payouts-subtable';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn() },
  extractErrorMessage: (err: unknown) => String(err),
}));

it('renders YYYY-MM-DD payoutDate using formatDateAr without time suffix under تاريخ الصرف header', async () => {
  vi.mocked(apiClient.get).mockResolvedValue({
    data: {
      data: [
        {
          id: 'tp-1',
          referenceNumber: 'PAY-101',
          teacherName: 'أ. علي طه',
          teacherCode: 'TCH-01',
          groupName: 'فيزياء 3ث',
          amount: 500,
          payoutDate: '2026-12-07',
          paymentMethod: 'CASH',
          paidByName: 'المدير',
        },
      ],
      meta: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    },
  } as any);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <PayoutsSubtable mode="teacher" yearMonth="2026-12" />
      </ToastProvider>
    </QueryClientProvider>,
  );

  expect(screen.getByText('تاريخ الصرف')).toBeInTheDocument();
  const expectedDateText = formatDateAr('2026-12-07');
  expect(await screen.findByText(expectedDateText)).toBeInTheDocument();
  expect(screen.queryByText(new RegExp(`${expectedDateText}\\s*-`))).not.toBeInTheDocument();
});
