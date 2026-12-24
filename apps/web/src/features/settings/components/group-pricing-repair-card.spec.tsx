import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SystemRole } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import { GroupPricingRepairCard } from './group-pricing-repair-card';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'owner-1', roleCode: SystemRole.OWNER, fullName: 'المالك' },
  }),
}));

vi.mock('@/design-system', async () => ({
  ...(await vi.importActual<typeof import('@/design-system')>('@/design-system')),
  useToast: () => ({ notify: vi.fn() }),
}));

describe('GroupPricingRepairCard', () => {
  it('shows affected groups preview, opens confirmation modal, and runs one-click repair', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        currentYearMonth: '2026-12',
        alreadySynced: false,
        mismatchedGroupsCount: 24,
        mismatchedEnrollmentsCount: 212,
        priorOpenRecordsToFreezeCount: 185,
        affectedGroups: [
          {
            groupId: 'grp-1',
            groupCode: 'GRP-6390',
            groupName: 'انجليزي 3ع',
            groupMonthlyPrice: 240,
            groupSessionsCount: 4,
            affectedStudentsCount: 9,
            minOldPrice: 150,
            maxOldPrice: 150,
          },
        ],
      },
    } as any);

    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        alreadySynced: false,
        currentYearMonth: '2026-12',
        backupFileName: 'backup-pre-repair.sql.gz',
        updatedGroupsCount: 24,
        updatedEnrollmentsCount: 212,
        preservedPriorRecordsCount: 185,
        recalculatedMonths: ['2026-12'],
        message: 'تمت مزامنة 212 اشتراك في 24 مجموعة بنجاح',
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <GroupPricingRepairCard />
        </QueryClientProvider>,
      );

      expect(await screen.findByText(/212 اشتراك نشط/)).toBeInTheDocument();
      expect(screen.getByText('انجليزي 3ع')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /مزامنة وتصحيح أسعار المجموعات الآن/ }));

      const confirmBtn = await screen.findByRole('button', { name: 'تأكيد وتنفيذ التصحيح الآن' });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/settings/maintenance/group-pricing-sync/run');
      });
      expect(await screen.findByText(/backup-pre-repair\.sql\.gz/)).toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });

  it('disables repair button when all groups are already synced', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        currentYearMonth: '2026-12',
        alreadySynced: true,
        mismatchedGroupsCount: 0,
        mismatchedEnrollmentsCount: 0,
        priorOpenRecordsToFreezeCount: 0,
        affectedGroups: [],
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <GroupPricingRepairCard />
        </QueryClientProvider>,
      );

      const btn = await screen.findByRole('button', { name: /تم التصحيح — لا توجد فروق/ });
      expect(btn).toBeDisabled();
    } finally {
      getSpy.mockRestore();
    }
  });

  it('shows mismatched open-month receipt splits preview and triggers one-click sync even when enrollment prices match', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        currentYearMonth: '2026-12',
        alreadySynced: false,
        mismatchedGroupsCount: 0,
        mismatchedEnrollmentsCount: 0,
        priorOpenRecordsToFreezeCount: 0,
        affectedGroups: [],
        mismatchedSplitGroupsCount: 2,
        mismatchedSplitReceiptsCount: 17,
        affectedSplitGroups: [
          {
            groupId: 'grp-7106',
            groupCode: 'GRP-7106',
            groupName: 'مجموعه رابعه ابتدائى 1 رياضه على',
            affectedReceiptsCount: 10,
            policySummaryLabel: '130 ج.م مدرس / 70 ج.م سنتر',
          },
        ],
      },
    } as any);
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        alreadySynced: false,
        currentYearMonth: '2026-12',
        backupFileName: 'backup-splits.sql.gz',
        updatedGroupsCount: 0,
        updatedEnrollmentsCount: 0,
        preservedPriorRecordsCount: 0,
        updatedSplitGroupsCount: 2,
        updatedSplitReceiptsCount: 17,
        skippedSplitGroups: [],
        recalculatedMonths: ['2026-12'],
        message: 'تمت تصحيح تقسيمة 17 إيصال في 2 مجموعة بنجاح',
      },
    } as any);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <GroupPricingRepairCard />
        </QueryClientProvider>,
      );

      expect(await screen.findByText(/17 إيصال/)).toBeInTheDocument();
      expect(screen.getByText('مجموعه رابعه ابتدائى 1 رياضه على')).toBeInTheDocument();
      expect(screen.getByText(/130 ج\.م مدرس \/ 70 ج\.م سنتر/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /مزامنة وتصحيح أسعار المجموعات الآن/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'تأكيد وتنفيذ التصحيح الآن' }));

      await waitFor(() => {
        expect(postSpy).toHaveBeenCalledWith('/settings/maintenance/group-pricing-sync/run');
      });
    } finally {
      getSpy.mockRestore();
      postSpy.mockRestore();
    }
  });
});
