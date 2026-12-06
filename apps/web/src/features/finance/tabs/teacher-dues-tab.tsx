import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { HandCoins, History, Lock, Plus, RotateCcw } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PaginatedResult, PERMISSIONS } from '@edu-center/shared';
import {
  Badge,
  Button,
  Select,
  ServerDataTable,
  TableColumn,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient } from '@/lib/api-client';
import { formatCurrency } from '@/lib/formatters';
import { FinanceLookups, TeacherGroupDueRow } from '../finance.types';
import { PayoutModal, PayoutTargetPreset } from '../modals/payout-modal';
import { PayoutsSubtable } from './payouts-subtable';

interface TeacherDuesTabProps {
  yearMonth: string;
  selectedDate?: string;
  isMonthClosed?: boolean;
  lookups?: FinanceLookups;
}

export function TeacherDuesTab({
  yearMonth,
  selectedDate,
  isMonthClosed,
  lookups,
}: TeacherDuesTabProps) {
  const { hasPermission } = useAuth();
  const canPayout = hasPermission(PERMISSIONS.FINANCE_PAYOUTS);

  const [viewMode, setViewMode] = React.useState<'dues' | 'payouts'>('dues');
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [teacherFilter, setTeacherFilter] = React.useState('');

  const [payoutOpen, setPayoutOpen] = React.useState(false);
  const [preset, setPreset] = React.useState<PayoutTargetPreset | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [yearMonth, teacherFilter]);

  const duesQuery = useQuery<PaginatedResult<TeacherGroupDueRow>>({
    queryKey: ['finance', 'teacher-group-records', yearMonth, page, limit, debouncedSearch, teacherFilter],
    enabled: viewMode === 'dues',
    queryFn: async () =>
      (
        await apiClient.get('/finance/teacher-group-records', {
          params: {
            yearMonth,
            page,
            limit,
            teacherId: teacherFilter || undefined,
            search: debouncedSearch || undefined,
          },
        })
      ).data,
  });

  const duesColumns = React.useMemo<TableColumn<TeacherGroupDueRow>[]>(() => {
    const cols: TableColumn<TeacherGroupDueRow>[] = [
      {
        key: 'group',
        header: 'المجموعة',
        render: (r) => (
          <div className="max-w-[165px]" title={`${r.groupName} — ${r.calculationBreakdown ?? ''}`}>
            <div className="truncate font-bold text-foreground text-xs">{r.groupName}</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              {r.groupCode}
            </div>
          </div>
        ),
      },
      {
        key: 'teacher',
        header: 'المدرس',
        render: (r) => (
          <div className="max-w-[135px]" title={`${r.teacherName} (${r.teacherCode}) • ${r.specialization}`}>
            <div className="truncate font-semibold text-foreground text-xs">{r.teacherName}</div>
            <div className="truncate text-[10px] text-muted-foreground">
              <span className="font-mono">{r.teacherCode}</span>
              {r.specialization ? ` • ${r.specialization}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'activity',
        header: 'الطلاب / الحصص',
        className: 'whitespace-nowrap',
        render: (r) => (
          <div className="text-[11px] leading-tight text-muted-foreground">
            <div className="font-semibold text-foreground">{r.studentsCount} طالب</div>
            <div>{r.executedSessionsCount} حصة</div>
          </div>
        ),
      },
      {
        key: 'expectedRevenue',
        header: 'إيراد المجموعة (المفروض)',
        className: 'whitespace-nowrap font-semibold text-xs text-muted-foreground',
        render: (r) => formatCurrency(r.expectedGroupRevenue ?? 0),
      },
      {
        key: 'grossRevenue',
        header: 'المحصّل الفعلي (الخزينة)',
        className: 'whitespace-nowrap font-bold text-xs text-foreground',
        render: (r) => formatCurrency(r.grossGroupRevenue),
      },
      {
        key: 'teacherAmount',
        header: 'حصة المدرس',
        className: 'whitespace-nowrap font-bold text-xs text-primary',
        render: (r) => formatCurrency(r.teacherAmount),
      },
      {
        key: 'centerAmount',
        header: 'حصة السنتر',
        className: 'whitespace-nowrap font-semibold text-xs text-emerald-700 dark:text-emerald-400',
        render: (r) => formatCurrency(r.centerAmount),
      },
      {
        key: 'paidOut',
        header: 'تم صرفه',
        className: 'whitespace-nowrap font-semibold text-emerald-600 dark:text-emerald-400 text-xs',
        render: (r) => (
          <div>
            <div>{formatCurrency(r.totalPaidOut)}</div>
            {(r.generalTeacherPaidOut ?? 0) > 0 && (
              <div
                className="text-[10px] font-medium text-muted-foreground"
                title="صرف عام مسجل على حساب المدرس بالكامل دون تحديد مجموعة"
              >
                + صرف عام: {formatCurrency(r.generalTeacherPaidOut ?? 0)}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'remaining',
        header: 'المتبقي',
        className: 'whitespace-nowrap',
        render: (r) =>
          r.remainingBalance > 0 ? (
            <Badge variant="warning">{formatCurrency(r.remainingBalance)}</Badge>
          ) : (
            <Badge variant="success">تمت التصفية</Badge>
          ),
      },
      {
        key: 'state',
        header: 'الحالة',
        className: 'whitespace-nowrap',
        render: (r) =>
          r.isLocked ? (
            <Badge variant="purple">
              <Lock className="h-3 w-3" />
              مغلق
            </Badge>
          ) : (
            <Badge variant="neutral">مفتوح</Badge>
          ),
      },
    ];

    if (canPayout) {
      cols.push({
        key: 'actions',
        header: 'إجراءات',
        className: 'whitespace-nowrap text-left pl-2',
        render: (r) => (
          <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              className="h-8 gap-1 px-2.5 text-xs font-semibold"
              onClick={() => {
                setPreset({
                  id: r.teacherId,
                  name: r.teacherName,
                  code: r.teacherCode,
                  groupId: r.groupId,
                  groupName: r.groupName,
                  remainingBalance: r.remainingBalance,
                });
                setPayoutOpen(true);
              }}
            >
              <HandCoins className="h-3.5 w-3.5" />
              صرف
            </Button>
          </div>
        ),
      });
    }

    return cols;
  }, [canPayout]);

  const hasActiveFilters = Boolean(search || teacherFilter);

  const toolbarFilters = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        className="h-9 gap-1 text-xs"
        onClick={() => setViewMode((m) => (m === 'dues' ? 'payouts' : 'dues'))}
      >
        <History className="h-3.5 w-3.5" />
        {viewMode === 'dues' ? 'سجل صرفيات المدرسين' : 'العودة لحسابات المجموعات'}
      </Button>
      {viewMode === 'dues' && (
        <Select
          searchable
          clearable
          placeholder="كل المدرسين"
          searchPlaceholder="ابحث باسم المدرس..."
          value={teacherFilter}
          onChange={(e) => {
            setTeacherFilter(e.target.value);
            setPage(1);
          }}
          options={(lookups?.teachers ?? []).map((t) => ({
            value: t.id,
            label: `${t.fullName} (${t.code})`,
          }))}
          className="w-52"
        />
      )}
      {hasActiveFilters && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSearch('');
            setTeacherFilter('');
            setPage(1);
          }}
          className="gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          مسح الفلاتر
        </Button>
      )}
    </div>
  );

  const toolbarActions = canPayout ? (
    <Button
      size="sm"
      className="h-9 gap-1.5 px-3.5 text-xs font-semibold shadow-sm"
      onClick={() => {
        setPreset(null);
        setPayoutOpen(true);
      }}
    >
      <Plus className="h-4 w-4" />
      صرف دفعة للمدرس
    </Button>
  ) : null;

  return (
    <div className="space-y-4">
      {viewMode === 'dues' ? (
        <ServerDataTable
          columns={duesColumns}
          data={duesQuery.data?.data ?? []}
          meta={duesQuery.data?.meta}
          isLoading={duesQuery.isLoading}
          rowKey={(r) => r.id}
          onRowClick={
            canPayout
              ? (r) => {
                  setPreset({
                    id: r.teacherId,
                    name: r.teacherName,
                    code: r.teacherCode,
                    groupId: r.groupId,
                    groupName: r.groupName,
                    remainingBalance: r.remainingBalance,
                  });
                  setPayoutOpen(true);
                }
              : undefined
          }
          searchPlaceholder="ابحث باسم المجموعة أو المدرس أو الكود..."
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          page={page}
          onPageChange={setPage}
          limit={limit}
          onLimitChange={(l) => {
            setLimit(l);
            setPage(1);
          }}
          filters={toolbarFilters}
          actions={toolbarActions}
        />
      ) : (
        <PayoutsSubtable
          mode="teacher"
          yearMonth={yearMonth}
          selectedDate={selectedDate}
          isMonthClosed={isMonthClosed}
          filters={toolbarFilters}
        />
      )}

      <PayoutModal
        mode="teacher"
        open={payoutOpen}
        onOpenChange={setPayoutOpen}
        yearMonth={yearMonth}
        preset={preset}
        options={(lookups?.teachers ?? []).map((t) => ({
          value: t.id,
          label: `${t.fullName} (${t.code})`,
        }))}
      />
    </div>
  );
}
