import * as React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/design-system';
import { StudentFinanceAuditModal } from './student-finance-audit-modal';

const mockGet = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: vi.fn(),
  },
  extractErrorMessage: (e: unknown) => String(e),
}));

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u-1', fullName: 'أسيستنت', roleCode: 'OWNER', permissions: [] },
    hasPermission: () => true,
  }),
}));

describe('StudentFinanceAuditModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays paid & unpaid groups across months and filters unpaid-only accurately', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        student: {
          id: 'stu-1',
          studentCode: 'STU-2026-0001',
          fullName: 'أحمد محمود',
          phone: '01012345678',
          guardianPhone: '01099999999',
          gradeLevel: 'الصف الثالث الإعدادي',
          registrationDate: '2026-09-01',
          status: 'ACTIVE',
          notes: null,
          createdAt: '2026-09-01T00:00:00Z',
        },
        yearMonth: '2026-11',
        enrollments: [
          { groupId: 'g-1', groupName: 'رياضيات أ/ محمد' },
          { groupId: 'g-2', groupName: 'علوم أ/ سارة' },
        ],
        attendanceRecords: [],
        monthlyBreakdown: [],
        monthTotals: {
          totalSessions: 0,
          presentCount: 0,
          absentCount: 0,
          excusedCount: 0,
          totalDue: 500,
          totalPaid: 200,
          remaining: 300,
        },
        payments: [],
        monthsOverview: [
          {
            yearMonth: '2026-11',
            paymentStatus: 'PARTIAL',
            totalSessions: 4,
            presentCount: 4,
            absentCount: 0,
            excusedCount: 0,
            totalDue: 500,
            totalPaid: 200,
            remaining: 300,
            groupsCount: 2,
            paymentsCount: 1,
            isClosed: false,
            groups: [
              {
                groupId: 'g-1',
                groupName: 'رياضيات أ/ محمد',
                totalSessions: 4,
                presentCount: 4,
                absentCount: 0,
                excusedCount: 0,
                sessionPrice: 50,
                totalDue: 200,
                totalPaid: 200,
                remaining: 0,
                isClosed: false,
              },
              {
                groupId: 'g-2',
                groupName: 'علوم أ/ سارة',
                totalSessions: 4,
                presentCount: 4,
                absentCount: 0,
                excusedCount: 0,
                sessionPrice: 75,
                totalDue: 300,
                totalPaid: 0,
                remaining: 300,
                isClosed: false,
              },
            ],
          },
          {
            yearMonth: '2026-10',
            paymentStatus: 'PAID',
            totalSessions: 4,
            presentCount: 4,
            absentCount: 0,
            excusedCount: 0,
            totalDue: 200,
            totalPaid: 200,
            remaining: 0,
            groupsCount: 1,
            paymentsCount: 1,
            isClosed: true,
            groups: [
              {
                groupId: 'g-1',
                groupName: 'رياضيات أ/ محمد',
                totalSessions: 4,
                presentCount: 4,
                absentCount: 0,
                excusedCount: 0,
                sessionPrice: 50,
                totalDue: 200,
                totalPaid: 200,
                remaining: 0,
                isClosed: true,
              },
            ],
          },
        ],
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ToastProvider>
            <StudentFinanceAuditModal
              open
              onOpenChange={() => undefined}
              initialStudentId="stu-1"
              currentYearMonth="2026-11"
              lookups={{
                students: [
                  {
                    id: 'stu-1',
                    code: 'STU-2026-0001',
                    fullName: 'أحمد محمود',
                    phone: '01012345678',
                    gradeLevel: 'الصف الثالث الإعدادي',
                  },
                ],
                groups: [],
                teachers: [],
                assistants: [],
              }}
              onReceiptCreated={() => undefined}
            />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('أحمد محمود')).toBeInTheDocument();
    });

    // Both months & both groups visible in ALL mode
    expect(screen.getByText('2026-11')).toBeInTheDocument();
    expect(screen.getByText('2026-10')).toBeInTheDocument();
    expect(screen.getAllByText('رياضيات أ/ محمد').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('علوم أ/ سارة')).toBeInTheDocument();

    // Switch to unpaid-only view -> 2026-10 (fully paid) disappears, علوم أ/ سارة remains with collect action
    fireEvent.click(screen.getByRole('button', { name: /المتأخرات والغير مدفوع فقط/ }));

    expect(screen.queryByText('2026-10')).not.toBeInTheDocument();
    expect(screen.getByText('2026-11')).toBeInTheDocument();
    expect(screen.getByText('علوم أ/ سارة')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تحصيل الآن/ })).toBeInTheDocument();
  });
});
