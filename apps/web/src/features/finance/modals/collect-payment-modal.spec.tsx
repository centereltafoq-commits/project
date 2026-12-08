import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { CollectPaymentModal } from './collect-payment-modal';

const notifyMock = vi.fn();

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: notifyMock }),
  };
});

beforeEach(() => {
  notifyMock.mockReset();
  vi.restoreAllMocks();
});

describe('CollectPaymentModal - read-only teacher/center split preview', () => {
  it('displays read-only teacher and center share fields calculated from the group policy with lock note', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CollectPaymentModal
          open
          onOpenChange={vi.fn()}
          yearMonth="2026-11"
          presetRecord={{
            id: 'rec-1',
            studentId: 'stu-1',
            studentCode: 'STU-2026-6507',
            studentName: 'رحمه احمد',
            studentPhone: null,
            guardianPhone: null,
            groupId: 'grp-1',
            groupCode: 'GRP-1',
            groupName: 'مجموعه اولي اعدادي 1 عربي عباس',
            yearMonth: '2026-11',
            totalGroupSessions: 8,
            eligibleSessions: 8,
            presentCount: 0,
            absentCount: 0,
            excusedCount: 0,
            sessionPriceSnapshot: 18.75,
            totalDue: 150,
            totalPaid: 0,
            remainingBalance: 150,
            isClosed: false,
          }}
          lookups={{
            students: [],
            teachers: [],
            assistants: [],
            groups: [
              {
                id: 'grp-1',
                code: 'GRP-1',
                name: 'مجموعه اولي اعدادي 1 عربي عباس',
                subject: 'عربي',
                gradeLevel: 'أولى إعدادي',
                monthlyPrice: '150.00',
                revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
                teacherSharePerStudent: '100.00',
                centerSharePerStudent: '50.00',
                teacherPercentage: '0.00',
              },
            ],
          }}
          onReceiptCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const teacherInput = screen.getByLabelText(/نصيب المدرس/i) as HTMLInputElement;
    const centerInput = screen.getByLabelText(/نصيب السنتر/i) as HTMLInputElement;

    expect(teacherInput).toBeDisabled();
    expect(centerInput).toBeDisabled();
    expect(teacherInput.value).toContain('100');
    expect(centerInput.value).toContain('50');
    expect(
      screen.getByText(/أولوية السنتر أولاً/i),
    ).toBeInTheDocument();

    // Changing collected amount to partial 75 under default CENTER_FIRST (50 center / 100 teacher) -> 50 center / 25 teacher (no decimals)
    const amountInput = screen.getByLabelText(/المبلغ المحصّل/i);
    fireEvent.change(amountInput, { target: { value: '75' } });
    expect(teacherInput.value).toContain('25');
    expect(centerInput.value).toContain('50');
  });

  it('does not sum multiple unpaid groups on month switch and requires selecting a specific group', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url, config) => {
      const ym = (config as { params?: { yearMonth?: string } } | undefined)?.params?.yearMonth;
      if (url === '/students/stu-1/profile') {
        if (ym === '2026-11') {
          return {
            data: {
              yearMonth: '2026-11',
              monthTotals: { totalDue: 470, totalPaid: 0, remaining: 470 },
              monthlyBreakdown: [
                { groupId: 'grp-2', groupName: 'كيمياء', totalDue: 320, totalPaid: 0, remaining: 320 },
                { groupId: 'grp-3', groupName: 'انجليزي', totalDue: 150, totalPaid: 0, remaining: 150 },
              ],
              monthsOverview: [
                { yearMonth: '2026-11', paymentStatus: 'UNPAID', totalDue: 470, totalPaid: 0, remaining: 470 },
                { yearMonth: '2026-12', paymentStatus: 'UNPAID', totalDue: 450, totalPaid: 0, remaining: 450 },
              ],
            },
          } as never;
        }
        return {
          data: {
            yearMonth: '2026-12',
            monthTotals: { totalDue: 450, totalPaid: 0, remaining: 450 },
            monthlyBreakdown: [
              { groupId: 'grp-1', groupName: 'رياضيات', totalDue: 450, totalPaid: 0, remaining: 450 },
            ],
            monthsOverview: [
              { yearMonth: '2026-11', paymentStatus: 'UNPAID', totalDue: 470, totalPaid: 0, remaining: 470 },
              { yearMonth: '2026-12', paymentStatus: 'UNPAID', totalDue: 450, totalPaid: 0, remaining: 450 },
            ],
          },
        } as never;
      }
      return { data: null } as never;
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { id: 'pay-1' } } as never);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <CollectPaymentModal
          open
          onOpenChange={vi.fn()}
          yearMonth="2026-12"
          presetRecord={{
            id: 'rec-dec',
            studentId: 'stu-1',
            studentCode: 'STU-1',
            studentName: 'أسماء',
            studentPhone: null,
            guardianPhone: null,
            groupId: 'grp-1',
            groupCode: 'GRP-1',
            groupName: 'رياضيات',
            yearMonth: '2026-12',
            totalGroupSessions: 4,
            eligibleSessions: 4,
            presentCount: 0,
            absentCount: 0,
            excusedCount: 0,
            sessionPriceSnapshot: 112.5,
            totalDue: 450,
            totalPaid: 0,
            remainingBalance: 450,
            isClosed: false,
          }}
          lookups={{
            students: [],
            teachers: [],
            assistants: [],
            groups: [
              {
                id: 'grp-1',
                code: 'GRP-1',
                name: 'رياضيات',
                subject: 'رياضيات',
                gradeLevel: '3 ثانوي',
                monthlyPrice: '450.00',
                revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
                teacherSharePerStudent: '400.00',
                centerSharePerStudent: '50.00',
                teacherPercentage: '0.00',
              },
              {
                id: 'grp-2',
                code: 'GRP-2',
                name: 'كيمياء',
                subject: 'كيمياء',
                gradeLevel: '3 ثانوي',
                monthlyPrice: '320.00',
                revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
                teacherSharePerStudent: '280.00',
                centerSharePerStudent: '40.00',
                teacherPercentage: '0.00',
              },
              {
                id: 'grp-3',
                code: 'GRP-3',
                name: 'انجليزي',
                subject: 'انجليزي',
                gradeLevel: '3 ثانوي',
                monthlyPrice: '150.00',
                revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
                teacherSharePerStudent: '120.00',
                centerSharePerStudent: '30.00',
                teacherPercentage: '0.00',
              },
            ],
          }}
          onReceiptCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const novButton = await screen.findByRole('button', { name: /نوفمبر 2026/i });
    fireEvent.click(novButton);

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('/students/stu-1/profile', { params: { yearMonth: '2026-11' } });
    });

    await screen.findByText(/اختر المجموعة بالأسفل للسداد/i);
    const amountInput = screen.getByLabelText(/المبلغ المحصّل/i) as HTMLInputElement;
    expect(amountInput.value).toBe('');

    // Submitting without choosing a group must be blocked and show error toast
    fireEvent.change(amountInput, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: /تأكيد التحصيل وإصدار الإيصال/i }));
    expect(postSpy).not.toHaveBeenCalled();
    expect(notifyMock).toHaveBeenCalledWith(
      'يرجى اختيار المجموعة المراد تسجيل السداد لها أولاً',
      'error',
    );

    // Selecting "انجليزي" fills only 150 and submits explicit group allocation
    fireEvent.click(screen.getByRole('button', { name: /انجليزي/i }));
    expect(amountInput.value).toBe('150');
    fireEvent.click(screen.getByRole('button', { name: /تأكيد التحصيل وإصدار الإيصال/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/finance/payments',
        expect.objectContaining({
          studentId: 'stu-1',
          yearMonth: '2026-11',
          amount: 150,
          allocations: [{ groupId: 'grp-3', amount: 150 }],
        }),
      );
    });
  });

  it('keeps preset exempt group locked instead of silently switching to another unpaid group, and preserves user-typed amount while dues load', async () => {
    let resolveProfile!: (value: any) => void;
    const profilePromise = new Promise((resolve) => {
      resolveProfile = resolve;
    });
    vi.spyOn(apiClient, 'get').mockImplementation((url: string) => {
      if (url === '/students/stu-1/profile') {
        return profilePromise as any;
      }
      return Promise.resolve({ data: {} }) as any;
    });
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { id: 'pay-2', receiptNumber: 'RCP-2', amount: '35.00' },
    } as any);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <CollectPaymentModal
          open
          onOpenChange={vi.fn()}
          yearMonth="2026-12"
          presetRecord={{
            id: 'rec-exempt',
            studentId: 'stu-1',
            studentCode: 'STU-1',
            studentName: 'أسماء',
            studentPhone: null,
            guardianPhone: null,
            groupId: 'grp-exempt',
            groupCode: 'GRP-EX',
            groupName: 'المجموعة المعفاة',
            yearMonth: '2026-12',
            totalGroupSessions: 4,
            eligibleSessions: 4,
            presentCount: 0,
            absentCount: 0,
            excusedCount: 0,
            sessionPriceSnapshot: 0,
            totalDue: 0,
            totalPaid: 0,
            remainingBalance: 0,
            isClosed: false,
          }}
          lookups={{
            students: [],
            teachers: [],
            assistants: [],
            groups: [
              {
                id: 'grp-exempt',
                code: 'GRP-EX',
                name: 'المجموعة المعفاة',
                subject: 'فيزياء',
                gradeLevel: '3 ثانوي',
                monthlyPrice: '100.00',
              },
              {
                id: 'grp-other',
                code: 'GRP-OT',
                name: 'المجموعة التانية',
                subject: 'كيمياء',
                gradeLevel: '3 ثانوي',
                monthlyPrice: '100.00',
              },
            ],
          }}
          onReceiptCreated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // User immediately types 35 BEFORE liveDues finishes loading
    const amountInput = screen.getByLabelText(/المبلغ المحصّل/i) as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '35' } });
    expect(amountInput.value).toBe('35');

    // Now liveDues resolves with 0 remaining on grp-exempt and 100 remaining on grp-other
    resolveProfile({
      data: {
        yearMonth: '2026-12',
        monthTotals: { totalDue: 100, totalPaid: 0, remaining: 100 },
        monthlyBreakdown: [
          { groupId: 'grp-exempt', groupName: 'المجموعة المعفاة', totalDue: 0, totalPaid: 0, remaining: 0 },
          { groupId: 'grp-other', groupName: 'المجموعة التانية', totalDue: 100, totalPaid: 0, remaining: 100 },
        ],
        monthsOverview: [],
      },
    });

    await screen.findByText(/المجموعة التانية/i);

    // Typed amount MUST stay 35 (not overwritten to 100 or '') and groupId MUST stay grp-exempt
    expect(amountInput.value).toBe('35');

    fireEvent.click(screen.getByRole('button', { name: /تأكيد التحصيل وإصدار الإيصال/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/finance/payments',
        expect.objectContaining({
          studentId: 'stu-1',
          yearMonth: '2026-12',
          amount: 35,
          allocations: [{ groupId: 'grp-exempt', amount: 35 }],
        }),
      );
    });
  });
});
