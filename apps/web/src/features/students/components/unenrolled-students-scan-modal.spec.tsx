import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StudentStatus } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { UnenrolledStudentsScanModal } from './unenrolled-students-scan-modal';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));

vi.mock('@/design-system', async () => ({
  ...(await vi.importActual<typeof import('@/design-system')>('@/design-system')),
  useToast: () => ({ notify: vi.fn() }),
}));

const MOCK_SCAN = {
  summary: {
    totalCount: 2,
    neverEnrolledCount: 1,
    formerStudentsCount: 1,
    withOutstandingDuesCount: 1,
    withPaymentsHistoryCount: 1,
  },
  students: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      studentCode: '701',
      fullName: 'أحمد بدون مجموعة',
      phone: '01011111111',
      guardianPhone: null,
      gradeLevel: 'الصف الأول الإعدادي',
      status: StudentStatus.ACTIVE,
      registrationDate: '2026-12-01',
      category: 'NEVER_ENROLLED' as const,
      pastEnrollmentsCount: 0,
      lastEnrollmentEndDate: null,
      paymentsCount: 0,
      totalPaidAllTime: 0,
      totalRemainingDues: 0,
      hasClosedMonthFinancials: false,
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      studentCode: '702',
      fullName: 'محمود مشي من السنتر',
      phone: '01022222222',
      guardianPhone: null,
      gradeLevel: 'الصف الثاني الإعدادي',
      status: StudentStatus.ACTIVE,
      registrationDate: '2026-10-01',
      category: 'FORMER_STUDENT' as const,
      pastEnrollmentsCount: 2,
      lastEnrollmentEndDate: '2026-11-30',
      paymentsCount: 1,
      totalPaidAllTime: 200,
      totalRemainingDues: 150,
      hasClosedMonthFinancials: false,
    },
  ],
};

describe('UnenrolledStudentsScanModal', () => {
  it('supports selecting all or specific students and executing bulk SUSPEND and DELETE', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: MOCK_SCAN } as any);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        action: 'SUSPEND',
        requestedCount: 2,
        processedCount: 2,
        skippedCount: 0,
        skippedStudents: [],
        message: 'تم إيقاف 2 طالب بنجاح.',
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <MemoryRouter>
          <QueryClientProvider client={qc}>
            <UnenrolledStudentsScanModal
              open={true}
              onOpenChange={vi.fn()}
              gradeOptions={[]}
            />
          </QueryClientProvider>
        </MemoryRouter>,
      );

      expect(await screen.findByText('أحمد بدون مجموعة')).toBeInTheDocument();
      expect(screen.getByText('محمود مشي من السنتر')).toBeInTheDocument();

      // Select all visible students
      fireEvent.click(screen.getByRole('button', { name: /تحديد الكل \(2\)/ }));
      expect(screen.getByText(/تم تحديد 2 من 2 طالب/)).toBeInTheDocument();

      // Suspend all selected
      fireEvent.click(screen.getByRole('button', { name: /إيقاف المحددين \(2\)/ }));
      fireEvent.click(await screen.findByRole('button', { name: /تأكيد الإيقاف \(2\)/ }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/students/unenrolled-bulk-action', {
          action: 'SUSPEND',
          studentIds: [
            '11111111-1111-4111-8111-111111111111',
            '22222222-2222-4222-8222-222222222222',
          ],
        });
      });

      // Now select only one student and trigger DELETE
      fireEvent.click(screen.getByLabelText('تحديد الطالب أحمد بدون مجموعة'));
      fireEvent.click(screen.getByRole('button', { name: /حذف المحددين \(1\)/ }));
      fireEvent.click(await screen.findByRole('button', { name: /تأكيد الحذف النهائي \(1\)/ }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/students/unenrolled-bulk-action', {
          action: 'DELETE',
          studentIds: ['11111111-1111-4111-8111-111111111111'],
          waiveDues: false,
        });
      });
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
});
