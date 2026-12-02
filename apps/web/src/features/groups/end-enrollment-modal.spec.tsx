import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EnrollmentStatus } from '@edu-center/shared';
import { EndEnrollmentModal } from './end-enrollment-modal';

const mockPatch = vi.fn();
const mockPost = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    patch: (...args: unknown[]) => mockPatch(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
  extractErrorMessage: (err: unknown) => (err instanceof Error ? err.message : 'خطأ'),
}));

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: vi.fn() }),
  };
});

const enrollmentFixture: any = {
  id: 'enr-1',
  studentId: 'stu-1',
  studentCode: 'STU-101',
  studentName: 'محمد علي',
  groupId: 'grp-1',
  status: EnrollmentStatus.ACTIVE,
};

describe('EndEnrollmentModal', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  });

  it('ends enrollment from selected month by patching CANCELLED with endDate YYYY-MM-01', async () => {
    mockPatch.mockResolvedValue({ data: {} });
    const onOpenChange = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <EndEnrollmentModal
          open
          onOpenChange={onOpenChange}
          enrollment={enrollmentFixture}
          groupId="grp-1"
          groupName="فيزياء 3ث"
          defaultYearMonth="2027-01"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /تأكيد الإنهاء/i }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith('/groups/enrollments/enr-1', {
        status: EnrollmentStatus.CANCELLED,
        endDate: '2027-01-01',
      });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stops specific months without cancelling enrollment via POST /finance/groups/:id/stop-months', async () => {
    mockPost.mockResolvedValue({ data: {} });
    const onOpenChange = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <EndEnrollmentModal
          open
          onOpenChange={onOpenChange}
          enrollment={enrollmentFixture}
          groupId="grp-1"
          groupName="فيزياء 3ث"
          defaultYearMonth="2027-01"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /إيقاف شهور محددة فقط/i }));
    fireEvent.click(screen.getByRole('button', { name: /تأكيد إيقاف \(1\) شهر/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith('/finance/groups/grp-1/stop-months', {
        studentId: 'stu-1',
        yearMonths: ['2027-01'],
        notes: undefined,
      });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
