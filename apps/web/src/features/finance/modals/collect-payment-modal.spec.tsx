import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { CollectPaymentModal } from './collect-payment-modal';

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: vi.fn() }),
  };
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
      screen.getByText(/لأنه محدد داخل إعدادات المجموعة نفسها/i),
    ).toBeInTheDocument();

    // Changing collected amount dynamically updates the read-only split preview (e.g. 75 -> 50 / 25)
    const amountInput = screen.getByLabelText(/المبلغ المحصّل/i);
    fireEvent.change(amountInput, { target: { value: '75' } });
    expect(teacherInput.value).toContain('50');
    expect(centerInput.value).toContain('25');
  });
});
