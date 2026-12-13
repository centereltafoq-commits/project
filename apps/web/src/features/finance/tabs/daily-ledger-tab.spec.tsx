import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/design-system';
import type { DailyLedgerResponse } from '../finance.types';
import { DailyLedgerTab } from './daily-ledger-tab';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn() },
}));

it('formats negative net inflow and zero outflow cleanly without +- or -0 artifacts', () => {
  const payload: DailyLedgerResponse = {
    yearMonth: '2026-12',
    selectedDate: null,
    daysSummary: [
      {
        date: '2026-12-07',
        paymentsCount: 2,
        paymentsTotal: -200,
        teacherPayoutsCount: 0,
        teacherPayoutsTotal: 0,
        assistantPayoutsCount: 0,
        assistantPayoutsTotal: 0,
        expensesCount: 0,
        expensesTotal: 0,
        totalInflow: -200,
        totalOutflow: 0,
        netCashFlow: -200,
        totalTransactionsCount: 2,
      },
    ],
    summary: {
      paymentsCount: 2,
      paymentsTotal: -200,
      teacherPayoutsCount: 0,
      teacherPayoutsTotal: 0,
      assistantPayoutsCount: 0,
      assistantPayoutsTotal: 0,
      expensesCount: 0,
      expensesTotal: 0,
      totalInflow: -200,
      totalOutflow: 0,
      netCashFlow: -200,
    },
    entries: [],
  };

  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['finance', 'daily-ledger', '2026-12', '', 'ALL', '', ''], payload);

  const { container } = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DailyLedgerTab yearMonth="2026-12" selectedDate="" onSelectDate={vi.fn()} />
      </ToastProvider>
    </QueryClientProvider>,
  );

  expect(container.textContent).not.toContain('+-');
  expect(container.textContent).not.toContain('-0 ج.م');
  expect(screen.getAllByText('-200 ج.م').length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText('0 ج.م').length).toBeGreaterThanOrEqual(1);
});
