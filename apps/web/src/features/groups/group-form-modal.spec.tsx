import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FullMonthAbsencePolicy, GroupRevenueSplitMethod } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { GroupFormModal } from './group-form-modal';
import { GroupDetailData } from './groups.types';

vi.mock('@/design-system', async () => ({
  ...(await vi.importActual<typeof import('@/design-system')>('@/design-system')),
  useToast: () => ({ notify: vi.fn() }),
}));

vi.mock('../grade-levels/use-grade-levels', () => ({
  useGradeLevels: () => ({
    gradeLevels: [{ id: 'gl-1', name: 'الصف الثالث الإعدادي', isActive: true }],
    options: [{ value: 'الصف الثالث الإعدادي', label: 'الصف الثالث الإعدادي' }],
    isLoading: false,
  }),
}));

const SAMPLE_GROUP: GroupDetailData = {
  id: 'grp-1',
  groupCode: 'GRP-6390',
  name: 'انجليزي 3 ع',
  subject: 'انجليزي',
  gradeLevel: 'الصف الثالث الإعدادي',
  primaryTeacherId: 'tea-1',
  primaryTeacherName: 'أ. أحمد',
  defaultClassroomId: null,
  defaultClassroomName: null,
  monthlySessionsCount: 4,
  monthlyPrice: '240.00',
  calculatedSessionPrice: '60.00',
  scheduleSlots: [],
  maxStudents: 50,
  isActive: true,
  notes: null,
  activeStudentsCount: 9,
  customPricedStudentsCount: 0,
  revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
  teacherSharePerStudent: '0.00',
  centerSharePerStudent: '0.00',
  teacherPercentage: '80.00',
  fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
  chargeExcusedAbsence: false,
  financialPolicy: {
    revenueSplitMethod: GroupRevenueSplitMethod.CUSTOM_PERCENTAGE,
    teacherSharePerStudent: '0.00',
    centerSharePerStudent: '0.00',
    teacherPercentage: '80.00',
    fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
    fullAbsenceFixedFee: '0.00',
    chargeExcusedAbsence: false,
  },
  assistants: [],
  teachers: [],
};

describe('GroupFormModal - monthly price transition safeguard', () => {
  it('shows next-month pricing toggle when editing monthly price and sends priceEffectiveNextMonth', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        teachers: [{ id: 'tea-1', fullName: 'أ. أحمد' }],
        assistants: [],
      },
    } as any);
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({ data: {} } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <GroupFormModal open={true} onOpenChange={vi.fn()} group={SAMPLE_GROUP} />
          </QueryClientProvider>
        </MemoryRouter>,
      );

      expect(
        screen.queryByText(/تثبيت مستحقات الشهر الحالي/),
      ).not.toBeInTheDocument();

      const priceInput = await screen.findByLabelText('الاشتراك الشهري للطالب (ج.م)');
      fireEvent.change(priceInput, { target: { value: '300' } });

      const nextMonthCheckbox = await screen.findByRole('checkbox', {
        name: /تثبيت مستحقات الشهر الحالي/,
      });
      fireEvent.click(nextMonthCheckbox);

      fireEvent.click(screen.getByRole('button', { name: 'حفظ تعديلات المجموعة' }));

      await waitFor(() => {
        expect(patchSpy).toHaveBeenCalledWith(
          '/groups/grp-1',
          expect.objectContaining({
            monthlyPrice: 300,
            priceEffectiveNextMonth: true,
          }),
        );
      });
    } finally {
      getSpy.mockRestore();
      patchSpy.mockRestore();
    }
  });

  it('sends applyPolicySplitToCurrentMonthPayments when retroactive split checkbox is checked', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        teachers: [{ id: 'tea-1', fullName: 'أ. أحمد' }],
        assistants: [],
      },
    } as any);
    const patchSpy = vi.spyOn(apiClient, 'patch').mockResolvedValue({ data: {} } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <GroupFormModal open={true} onOpenChange={vi.fn()} group={SAMPLE_GROUP} />
          </QueryClientProvider>
        </MemoryRouter>,
      );

      const resyncCheckbox = await screen.findByRole('checkbox', {
        name: /تطبيق تقسيمة المدرس والسنتر على إيصالات الشهر الحالي المفتوح/,
      });
      fireEvent.click(resyncCheckbox);

      fireEvent.click(screen.getByRole('button', { name: 'حفظ تعديلات المجموعة' }));

      await waitFor(() => {
        expect(patchSpy).toHaveBeenCalledWith(
          '/groups/grp-1',
          expect.objectContaining({
            applyPolicySplitToCurrentMonthPayments: true,
          }),
        );
      });
    } finally {
      getSpy.mockRestore();
      patchSpy.mockRestore();
    }
  });
});
