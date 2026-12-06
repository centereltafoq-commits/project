import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod, PaymentMethod, PERMISSIONS } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { GroupCollectionTab } from './group-collection-tab';

const notifyMock = vi.fn();

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: notifyMock }),
  };
});

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({
    hasPermission: (p: string) =>
      p === PERMISSIONS.FINANCE_COLLECT_PAYMENT || p === PERMISSIONS.FINANCE_VIEW,
  }),
}));

beforeEach(() => {
  notifyMock.mockReset();
  vi.restoreAllMocks();
});

const MOCK_SHEET = {
  group: {
    id: 'grp-1',
    code: 'GRP-101',
    name: 'مجموعة 3 ثانوي كيمياء',
    subject: 'كيمياء',
    gradeLevel: 'الثالث الثانوي',
    teacherName: 'أ. مينا',
    monthlyPrice: 150,
    monthlySessionsCount: 4,
    calculatedSessionPrice: 37.5,
    isActive: true,
    revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
    teacherSharePerStudent: 110,
    centerSharePerStudent: 40,
    teacherPercentage: 0,
  },
  yearMonth: '2026-12',
  isMonthClosed: false,
  summary: {
    totalStudents: 3,
    paidStudentsCount: 1,
    partialStudentsCount: 0,
    unpaidStudentsCount: 2,
    totalDue: 450,
    totalPaid: 150,
    remainingBalance: 300,
  },
  students: [
    {
      recordId: 'rec-1',
      studentId: 'stu-1',
      studentCode: 'STU-001',
      studentName: 'أحمد محمود',
      studentPhone: '01011111111',
      guardianPhone: null,
      totalDue: 150,
      totalPaid: 0,
      remainingBalance: 150,
      isClosed: false,
      status: 'UNPAID',
      payments: [],
    },
    {
      recordId: 'rec-2',
      studentId: 'stu-2',
      studentCode: 'STU-002',
      studentName: 'سارة علي',
      studentPhone: '01022222222',
      guardianPhone: null,
      totalDue: 150,
      totalPaid: 0,
      remainingBalance: 150,
      isClosed: false,
      status: 'UNPAID',
      payments: [],
    },
    {
      recordId: 'rec-3',
      studentId: 'stu-3',
      studentCode: 'STU-003',
      studentName: 'زهره بدري',
      studentPhone: '01033333333',
      guardianPhone: null,
      totalDue: 150,
      totalPaid: 150,
      remainingBalance: 0,
      isClosed: false,
      status: 'PAID',
      payments: [
        {
          paymentId: 'pay-99',
          receiptNumber: 'RCP-202612-ZZ9999',
          amount: 150,
          allocatedAmount: 150,
          paymentDate: '2026-12-06',
          paymentMethod: PaymentMethod.CASH,
          receivedByName: 'المدير',
          notes: null,
          createdAt: '2026-12-06T12:00:00.000Z',
        },
      ],
    },
  ],
};

describe('GroupCollectionTab', () => {
  it('supports selecting multiple unpaid students (including partial amount) and submitting a single batch collection', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: MOCK_SHEET } as never);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        groupId: 'grp-1',
        groupName: 'مجموعة 3 ثانوي كيمياء',
        groupCode: 'GRP-101',
        yearMonth: '2026-12',
        count: 2,
        totalCollected: 250,
        receipts: [],
      },
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <GroupCollectionTab
          yearMonth="2026-12"
          selectedGroupId="grp-1"
          onSelectGroup={vi.fn()}
          lookups={{
            students: [],
            teachers: [],
            assistants: [],
            groups: [
              {
                id: 'grp-1',
                code: 'GRP-101',
                name: 'مجموعة 3 ثانوي كيمياء',
                subject: 'كيمياء',
                gradeLevel: 'الثالث الثانوي',
                monthlyPrice: '150.00',
              },
            ],
          }}
          onShowReceipt={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByText('أحمد محمود');

    // Select all unpaid students (fills 150 for both)
    fireEvent.click(screen.getByRole('button', { name: /تحديد كل غير المسدّدين/i }));

    // Edit second student to partial payment 100
    const saraInput = screen.getByLabelText('مبلغ التحصيل للطالب سارة علي') as HTMLInputElement;
    fireEvent.change(saraInput, { target: { value: '100' } });

    // Submit batch
    fireEvent.click(screen.getByRole('button', { name: /تأكيد تحصيل المحددين/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/finance/payments/batch-group',
        expect.objectContaining({
          groupId: 'grp-1',
          yearMonth: '2026-12',
          items: [
            { studentId: 'stu-1', amount: 150 },
            { studentId: 'stu-2', amount: 100 },
          ],
        }),
      );
    });
  });

  it('reverses a paid student payment directly via inline undo button and confirmation modal', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: MOCK_SHEET } as never);
    const deleteSpy = vi.spyOn(apiClient, 'delete').mockResolvedValue({
      data: {
        reversed: true,
        paymentId: 'pay-99',
        message: 'تم التراجع عن إيصال التحصيل بنجاح',
      },
    } as never);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <GroupCollectionTab
          yearMonth="2026-12"
          selectedGroupId="grp-1"
          onSelectGroup={vi.fn()}
          lookups={{ students: [], teachers: [], assistants: [], groups: [] }}
          onShowReceipt={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByText('زهره بدري');
    fireEvent.click(screen.getByRole('button', { name: /تراجع عن الدفع/i }));

    await screen.findByText('تأكيد التراجع عن عملية الدفع');
    fireEvent.click(screen.getByRole('button', { name: /تأكيد التراجع عن الدفع/i }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(
        '/finance/payments/pay-99',
        expect.objectContaining({ data: { reason: undefined } }),
      );
    });
  });
});
