import * as React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QrScannerWorkspace } from './qr-scanner-workspace';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPlayAlarm = vi.fn();
const mockPlayBeep = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
  extractErrorMessage: (err: unknown) => (err instanceof Error ? err.message : 'خطأ'),
}));

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u-1', fullName: 'أسيستنت', roleCode: 'ASSISTANT', permissions: [] },
    hasPermission: () => true,
  }),
}));

vi.mock('@/lib/qr-sound-effects.util', () => ({
  playQrBlockedAlarmSound: (...args: unknown[]) => mockPlayAlarm(...args),
  playQrErrorTone: vi.fn(),
  playQrSuccessBeep: (...args: unknown[]) => mockPlayBeep(...args),
}));

vi.mock('@/design-system', async () => {
  const actual = await vi.importActual<typeof import('@/design-system')>('@/design-system');
  return {
    ...actual,
    useToast: () => ({ notify: vi.fn() }),
  };
});

describe('QrScannerWorkspace - Direct Student Profile Mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('navigates directly to /students/:id on QR scan when direct profile mode is active without triggering check-in or alarm', async () => {
    mockGet.mockResolvedValue({
      data: {
        todayDate: '2026-11-30',
        canSeeAmounts: true,
        student: {
          id: 'stu-123',
          studentCode: 'STU-2026-100',
          fullName: 'أحمد محمود',
          gradeLevel: 'الثالث الثانوي',
          phone: '01012345678',
          guardianPhone: null,
          status: 'ACTIVE',
        },
        paymentGate: {
          isBlocked: true,
          unpaidMonthsCount: 1,
          totalRemaining: 200,
          unpaidMonths: [],
        },
        monthsOverview: [],
        todaySessions: [],
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/attendance']}>
          <Routes>
            <Route path="/attendance" element={<QrScannerWorkspace />} />
            <Route path="/students/:id" element={<div>Student Profile Page Loaded</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const toggleBtn = screen.getByRole('button', { name: /عرض ملف الطالب مباشرة/i });
    fireEvent.click(toggleBtn);

    expect(
      screen.getByText(/وضع عرض ملف الطالب المباشر مفعّل/i),
    ).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/لفتح ملفه الكامل فوراً/i);
    fireEvent.change(input, { target: { value: 'STU-2026-100' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(screen.getByText('Student Profile Page Loaded')).toBeInTheDocument();
    });

    expect(mockPost).not.toHaveBeenCalled();
    expect(mockPlayAlarm).not.toHaveBeenCalled();
  });
});
