import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/design-system';
import { WhatsappConnectionPanel } from './components/whatsapp-connection-panel';
import { WhatsappAntiBanSettingsCard } from './components/whatsapp-anti-ban-settings-card';
import { WhatsappOptOutsPanel } from './components/whatsapp-opt-outs-panel';
import { WhatsappQueuePanel } from './components/whatsapp-queue-panel';
import { apiClient } from '@/lib/api-client';

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,FAKEQR'),
  },
}));

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  extractErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

function wrap(node: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('WhatsApp automation UI panels', () => {
  it('renders QR image when connection state is QR_READY and shows daily warm-up counters', async () => {
    wrap(
      <WhatsappConnectionPanel
        canManage
        status={{
          provider: 'BAILEYS',
          state: 'QR_READY',
          qr: 'SAMPLE-QR',
          connectedPhone: null,
          lastError: null,
          isPaused: false,
          pauseReason: null,
          enabled: true,
          effectiveDailyLimit: 20,
          effectiveHourlyLimit: 5,
          warmupStageDays: 2,
          sentToday: 4,
          sentThisHour: 2,
          queuedCount: 6,
          withinAllowedWindow: true,
          nextWindowStart: null,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByAltText(/رمز QR لربط واتساب السنتر/i)).toBeInTheDocument();
    });
    expect(screen.getByText('4 / 20')).toBeInTheDocument();
    expect(screen.getByText(/يوم 2/i)).toBeInTheDocument();
  });

  it('shows HIGH risk warning badge when minDelaySec < 10 or dailyLimit > 200', () => {
    wrap(
      <WhatsappAntiBanSettingsCard
        canManage
        settings={{
          id: 'default',
          provider: 'BAILEYS',
          enabled: true,
          isPaused: false,
          pauseReason: null,
          connectedPhone: null,
          connectedFirstAt: null,
          warmupEnabled: true,
          dailyLimit: 250,
          hourlyLimit: 40,
          minDelaySec: 6,
          maxDelaySec: 12,
          batchSize: 15,
          batchCooldownMinSec: 300,
          batchCooldownMaxSec: 600,
          allowedStartHour: 9,
          allowedEndHour: 22,
          timezone: 'Africa/Cairo',
          typingSimulationEnabled: true,
          categoryCooldownMinutes: 360,
          overdueCooldownHours: 24,
          recipientPhonePreference: 'guardian',
          autoNotifyAbsence: true,
          autoNotifyAttendance: true,
          autoNotifyPayment: true,
          autoNotifyScheduleChange: false,
          autoOverdueEnabled: false,
          autoOverdueTime: '18:00',
          allowOperatorOverride: true,
          retentionDays: 90,
          consecutiveFailures: 0,
          updatedAt: '2026-12-19T06:00:00.000Z',
        }}
      />,
    );

    expect(screen.getByText(/خطر حظر مرتفع/i)).toBeInTheDocument();
    expect(screen.getByText(/تفعيل إشعار الحضور اليومي لجميع الطلاب/i)).toBeInTheDocument();
  });

  it('lists auto-stopped opt-out numbers', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: [
        {
          phone: '201055555555',
          studentId: null,
          reason: 'USER_REPLY_STOP',
          sourceMessage: 'الغاء',
          createdAt: '2026-12-19T06:00:00.000Z',
        },
      ],
    } as never);

    wrap(<WhatsappOptOutsPanel canManage />);
    await waitFor(() => {
      expect(screen.getByText('+201055555555')).toBeInTheDocument();
    });
    expect(screen.getByText(/طلب ولي الأمر/i)).toBeInTheDocument();
  });

  it('shows activation warning on connection and queue panels when QR is connected but engine is disabled', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        data: [],
        meta: { page: 1, limit: 25, totalItems: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      },
    } as never);

    const disabledConnectedStatus = {
      provider: 'MANUAL_WEB' as const,
      state: 'CONNECTED' as const,
      qr: null,
      connectedPhone: '201203084080',
      lastError: null,
      isPaused: false,
      pauseReason: null,
      enabled: false,
      effectiveDailyLimit: 20,
      effectiveHourlyLimit: 5,
      warmupStageDays: 1,
      sentToday: 0,
      sentThisHour: 0,
      queuedCount: 1,
      withinAllowedWindow: true,
      nextWindowStart: null,
    };

    wrap(
      <div>
        <WhatsappConnectionPanel canManage status={disabledConnectedStatus} />
        <WhatsappQueuePanel canManage canSend connectionStatus={disabledConnectedStatus} />
      </div>,
    );

    expect(
      screen.getByText(/الرقم متصل بنجاح، لكن محرك الإرسال التلقائي غير مفعّل بعد/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/محرك الإرسال التلقائي غير مفعّل حالياً/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /تفعيل محرك الإرسال التلقائي الآن/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /تفعيل الإرسال التلقائي الآن/i }),
    ).toBeInTheDocument();
  });
});
