import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/design-system';
import type { GroupCollectionSheetResponse, GroupCollectionStudentPayment } from '../finance.types';
import { GroupCollectionTab } from './group-collection-tab';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: { get: vi.fn() },
  extractErrorMessage: (error: unknown) => String(error),
}));

it('lists only active payment receipts after a reversal', () => {
  const payment: GroupCollectionStudentPayment = {
    paymentId: 'original', receiptNumber: 'RCP-ORIGINAL', amount: 30, allocatedAmount: 30,
    paymentDate: '2026-12-06', paymentMethod: 'CASH', receivedByName: null, notes: null,
    createdAt: '2026-12-06T16:00:00.000Z',
  };
  const reversed = { ...payment, isReversed: true };
  const reversal = {
    ...payment, paymentId: 'reversal', receiptNumber: 'REV-1', amount: -30, allocatedAmount: -30,
  };
  const active = { ...payment, paymentId: 'active', receiptNumber: 'RCP-ACTIVE' };
  const student = {
    recordId: 'one', studentId: 'one', studentName: 'طالب بدون دفعة سارية', studentCode: 'STU-1',
    studentPhone: null, guardianPhone: null, totalDue: 150, totalPaid: 0, remainingBalance: 150,
    isClosed: false, status: 'UNPAID' as const, payments: [reversal, reversed],
  };
  const sheet: GroupCollectionSheetResponse = {
    group: {
      id: 'group-1', code: 'G-1', name: 'مجموعة اختبار', subject: 'رياضيات', gradeLevel: 'الأول',
      teacherName: null, monthlyPrice: 150, monthlySessionsCount: 5, calculatedSessionPrice: 30,
      isActive: true, revenueSplitMethod: null, teacherSharePerStudent: 90,
      centerSharePerStudent: 60, teacherPercentage: 60,
    },
    summary: {
      totalStudents: 2, paidStudentsCount: 0, partialStudentsCount: 1, unpaidStudentsCount: 1,
      totalDue: 300, totalPaid: 30, remainingBalance: 270,
    },
    yearMonth: '2026-12',
    isMonthClosed: false,
    students: [
      student,
      { ...student, recordId: 'two', studentId: 'two', studentCode: 'STU-2', studentName: 'طالب بدفعة سارية',
        totalPaid: 30, remainingBalance: 120, status: 'PARTIAL', payments: [active, reversal, reversed] },
    ],
  };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['finance', 'group-collection', sheet.group.id, sheet.yearMonth], sheet);

  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <GroupCollectionTab yearMonth={sheet.yearMonth} selectedGroupId={sheet.group.id}
          onSelectGroup={vi.fn()} onShowReceipt={vi.fn()} />
      </ToastProvider>
    </QueryClientProvider>,
  );

  const unpaid = within(screen.getByRole('row', { name: /طالب بدون دفعة سارية/ }));
  const partial = within(screen.getByRole('row', { name: /طالب بدفعة سارية/ }));
  expect(unpaid.queryByText('2 إيصالات')).not.toBeInTheDocument();
  expect(partial.getByText('إيصال RCP-ACTIVE')).toBeInTheDocument();
});
