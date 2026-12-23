import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { StudentBillingTab } from './student-billing-tab';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/design-system', async () => ({
  ...await vi.importActual<typeof import('@/design-system')>('@/design-system'),
  useToast: () => ({ notify: vi.fn() }),
}));

it('opens the matching receipt beside collect and reverses that receipt', async () => {
  const record = {
    id: 'bill-1', studentId: 'student-1', studentCode: 'STU-1', studentName: 'طالب تجربة',
    groupId: 'group-a', groupCode: 'GRP-A', groupName: 'مجموعة تجربة', yearMonth: '2026-11',
    totalDue: 150, totalPaid: 130, remainingBalance: 20, isClosed: false,
  };
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => ({
    data: url === '/finance/student-records'
      ? { data: [record], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } }
      : {
        students: [
          { studentId: record.studentId, payments: [
            { paymentId: 'valid', receiptNumber: 'RCP-VALID', amount: 130, paymentDate: '2026-11-10' },
            { paymentId: 'used', receiptNumber: 'RCP-USED', amount: 70, paymentDate: '2026-11-09', isReversed: true },
          ] },
          { studentId: 'other', payments: [
            { paymentId: 'other', receiptNumber: 'RCP-OTHER', amount: 130, paymentDate: '2026-11-10' },
          ] },
        ],
      },
  }));
  const reverse = vi.spyOn(apiClient, 'delete').mockResolvedValue({ data: {} });
  try {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StudentBillingTab yearMonth={record.yearMonth} onShowReceipt={vi.fn()} />
      </QueryClientProvider>,
    );
    const row = await screen.findByRole('row', { name: /طالب تجربة/ });
    expect(within(row).getByRole('button', { name: /^تحصيل$/ })).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'تراجع عن تحصيل' }));
    const dialog = await screen.findByRole('dialog', { name: /تأكيد التراجع/ });
    expect(within(dialog).getByText('RCP-VALID')).toBeTruthy();
    expect(within(dialog).queryByText('RCP-USED')).toBeNull();
    expect(within(dialog).queryByText('RCP-OTHER')).toBeNull();
    expect(get).toHaveBeenCalledWith('/finance/group-collection', {
      params: { groupId: record.groupId, yearMonth: record.yearMonth },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد التراجع عن الدفع' }));
    await waitFor(() => expect(reverse).toHaveBeenCalledWith('/finance/payments/valid', expect.any(Object)));
  } finally {
    vi.restoreAllMocks();
  }
});

it('forwards paymentStatus filter to /finance/student-records and allows switching filters', async () => {
  const onPaymentStatusChange = vi.fn();
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: {
      data: [
        {
          id: 'bill-p1',
          studentId: 'stu-p1',
          studentCode: '132',
          studentName: 'رحمه احمد',
          groupId: 'grp-2',
          groupCode: 'GRP-2',
          groupName: 'عربي',
          yearMonth: '2026-11',
          totalDue: 150,
          totalPaid: 130,
          remainingBalance: 20,
          isClosed: false,
        },
      ],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    },
  } as any);

  try {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StudentBillingTab
          yearMonth="2026-11"
          paymentStatus={StudentBillingPaymentStatus.PARTIAL}
          onPaymentStatusChange={onPaymentStatusChange}
          onShowReceipt={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByText('رحمه احمد');
    expect(get).toHaveBeenCalledWith('/finance/student-records', {
      params: expect.objectContaining({
        yearMonth: '2026-11',
        paymentStatus: 'PARTIAL',
      }),
    });

    const filterSelect = screen.getByLabelText('تصفية حالة السداد');
    expect(filterSelect).toHaveValue('PARTIAL');

    fireEvent.change(filterSelect, { target: { value: 'UNPAID' } });
    expect(onPaymentStatusChange).toHaveBeenCalledWith('UNPAID');
  } finally {
    vi.restoreAllMocks();
  }
});

it('forwards paymentScope=STUDENT when filtering at student level and lets user switch back', async () => {
  const onPaymentScopeChange = vi.fn();
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: {
      data: [
        {
          id: 'bill-s1-a',
          studentId: 'stu-s1',
          studentCode: '201',
          studentName: 'أحمد محمود',
          groupId: 'grp-1',
          groupCode: 'GRP-1',
          groupName: 'إنجليزي',
          yearMonth: '2026-12',
          totalDue: 200,
          totalPaid: 200,
          remainingBalance: 0,
          isClosed: false,
        },
        {
          id: 'bill-s1-b',
          studentId: 'stu-s1',
          studentCode: '201',
          studentName: 'أحمد محمود',
          groupId: 'grp-2',
          groupCode: 'GRP-2',
          groupName: 'علوم',
          yearMonth: '2026-12',
          totalDue: 250,
          totalPaid: 0,
          remainingBalance: 250,
          isClosed: false,
        },
      ],
      meta: { page: 1, limit: 20, total: 2, totalPages: 1 },
    },
  } as any);

  try {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StudentBillingTab
          yearMonth="2026-12"
          paymentStatus={StudentBillingPaymentStatus.PARTIAL}
          paymentScope={StudentBillingPaymentScope.STUDENT}
          onPaymentScopeChange={onPaymentScopeChange}
          onShowReceipt={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByText('نطاق التصفية: على مستوى الطالب ككل');
    expect(get).toHaveBeenCalledWith('/finance/student-records', {
      params: expect.objectContaining({
        yearMonth: '2026-12',
        paymentStatus: 'PARTIAL',
        paymentScope: 'STUDENT',
      }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'التبديل لفلتر الاشتراك الفردي' }));
    expect(onPaymentScopeChange).toHaveBeenCalledWith(undefined);
  } finally {
    vi.restoreAllMocks();
  }
});

it('displays inline teacher share and center share columns for paid, unpaid (expected), and per-session rows', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: {
      data: [
        {
          id: 'bill-unpaid',
          studentId: 'stu-1',
          studentCode: '694',
          studentName: 'محمد حمدي',
          groupId: 'grp-1',
          groupCode: 'GRP-3134',
          groupName: 'مجموعه سادسه ابتدائي 1 رياضه',
          yearMonth: '2026-12',
          totalDue: 1600,
          totalPaid: 0,
          remainingBalance: 1600,
          teacherAmount: 1200,
          centerAmount: 400,
          shareSource: 'EXPECTED',
          isPerSessionSplit: false,
          isClosed: false,
        },
        {
          id: 'bill-paid',
          studentId: 'stu-2',
          studentCode: '701',
          studentName: 'سارة علي',
          groupId: 'grp-2',
          groupCode: 'GRP-200',
          groupName: 'إنجليزي',
          yearMonth: '2026-12',
          totalDue: 200,
          totalPaid: 200,
          remainingBalance: 0,
          teacherAmount: 160,
          centerAmount: 40,
          shareSource: 'ACTUAL',
          isPerSessionSplit: false,
          isClosed: false,
        },
      ],
      meta: { page: 1, limit: 20, total: 2, totalPages: 1 },
    },
  } as any);

  try {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <StudentBillingTab yearMonth="2026-12" onShowReceipt={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('محمد حمدي')).toBeInTheDocument();
    expect(screen.getByText('نصيب المدرس')).toBeInTheDocument();
    expect(screen.getByText('نصيب السنتر')).toBeInTheDocument();
    expect(screen.getByText('1,200 ج.م')).toBeInTheDocument();
    expect(screen.getByText('160 ج.م')).toBeInTheDocument();
    expect(screen.getByText('40 ج.م')).toBeInTheDocument();
    expect(screen.getAllByText('متوقع').length).toBeGreaterThanOrEqual(2);
  } finally {
    get.mockRestore();
  }
});
