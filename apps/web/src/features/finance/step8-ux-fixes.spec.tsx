import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/design-system';
import { QrStudentPaymentPanel } from '@/features/attendance/qr-student-payment-panel';
import { PaymentsHistoryTab } from './tabs/payments-history-tab';
import { ReversePayoutConfirmModal } from './modals/reverse-payout-confirm-modal';
import type { PaymentRow } from './finance.types';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 25, totalItems: 0, totalPages: 1 } } }),
    delete: vi.fn(),
  },
  extractErrorMessage: (e: unknown) => String(e),
}));

describe('Step 8 frontend UX and safety fixes', () => {
  it('PaymentsHistoryTab blocks opening receipt modal on reversed or negative rows and styles negative amount in rose', () => {
    const onShowReceipt = vi.fn();
    const rows: PaymentRow[] = [
      {
        id: 'pay-reversed',
        receiptNumber: 'RCP-OLD',
        studentId: 'stu-1',
        studentCode: 'STU-1',
        studentName: 'طالب ملغى',
        studentPhone: null,
        guardianPhone: null,
        yearMonth: '2026-11',
        amount: 300,
        paymentDate: '2026-11-10',
        paymentMethod: 'CASH',
        receivedByName: 'أدمن',
        notes: null,
        createdAt: '2026-11-10T10:00:00.000Z',
        isReversed: true,
        allocations: [],
      },
      {
        id: 'pay-reversal',
        receiptNumber: 'REV-1',
        studentId: 'stu-1',
        studentCode: 'STU-1',
        studentName: 'طالب عكسي',
        studentPhone: null,
        guardianPhone: null,
        yearMonth: '2026-11',
        amount: -300,
        paymentDate: '2026-11-11',
        paymentMethod: 'CASH',
        receivedByName: 'أدمن',
        notes: null,
        createdAt: '2026-11-11T10:00:00.000Z',
        allocations: [],
      },
    ];

    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(['finance', 'payments', '2026-11', undefined, 1, 25, '', ''], {
      data: rows,
      meta: { page: 1, limit: 25, totalItems: 2, totalPages: 1 },
    });

    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <PaymentsHistoryTab yearMonth="2026-11" onShowReceipt={onShowReceipt} />
        </ToastProvider>
      </QueryClientProvider>,
    );

    const reversedRow = screen.getByRole('row', { name: /طالب ملغى/ });
    const reversalRow = screen.getByRole('row', { name: /طالب عكسي/ });

    fireEvent.click(reversedRow);
    fireEvent.click(reversalRow);
    expect(onShowReceipt).not.toHaveBeenCalled();

    const negativeAmountCell = within(reversalRow).getByText(/-300|300-/);
    expect(negativeAmountCell.parentElement?.className ?? '').toMatch(/rose/);
    expect(within(reversalRow).getByText('قيد عكسي')).toBeInTheDocument();
  });

  it('QrStudentPaymentPanel renders future months as upcoming instead of red overdue when gate is open', () => {
    render(
      <MemoryRouter>
        <QrStudentPaymentPanel
          lookup={{
            todayDate: '2026-11-30',
            canSeeAmounts: true,
            student: {
              id: 'stu-1',
              studentCode: 'STU-1',
              fullName: 'أحمد علي',
              gradeLevel: 'الأول الثانوي',
              phone: null,
              guardianPhone: null,
              status: 'ACTIVE',
              registrationDate: '2026-09-01',
            },
            paymentGate: {
              isBlocked: false,
              unpaidMonthsCount: 0,
              totalRemaining: 0,
              unpaidMonths: [],
            },
            monthsOverview: [
              {
                yearMonth: '2026-12',
                paymentStatus: 'UNPAID',
                totalDue: 250,
                totalPaid: 0,
                remaining: 250,
                groupsCount: 1,
                paymentsCount: 0,
                totalSessions: 0,
                presentCount: 0,
                absentCount: 0,
                excusedCount: 0,
                isClosed: false,
              },
            ],
            enrollments: [],
            todaySessions: [],
          }}
          canCollectPayment
          canRecordAttendance
          isCheckingIn={false}
          onCollectOverdue={vi.fn()}
          onCheckIn={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('شهر قادم')).toBeInTheDocument();
    expect(screen.queryByText('لم يُدفع')).not.toBeInTheDocument();
  });

  it('ReversePayoutConfirmModal describes creating a reversal entry rather than deleting the payout', () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ReversePayoutConfirmModal
            mode="teacher"
            target={{
              id: 'tp-1',
              referenceNumber: 'TPY-100',
              recipientName: 'أ. محمد',
              amount: 500,
              payoutDate: '2026-11-15',
            }}
            onClose={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByText(/سيتم حذف إذن الصرف/)).not.toBeInTheDocument();
    expect(screen.getByText(/سيتم تسجيل قيد عكسي لإذن الصرف/)).toBeInTheDocument();
  });
});
