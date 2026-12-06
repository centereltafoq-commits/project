import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PaginatedResult, PERMISSIONS } from '@edu-center/shared';
import { Badge, Button, ServerDataTable, TableColumn } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient } from '@/lib/api-client';
import { formatCurrency, formatDateAr, formatDateTimeAr } from '@/lib/formatters';
import { PAYMENT_METHOD_LABELS } from '../finance.types';
import {
  ReversePayoutConfirmModal,
  ReversePayoutTarget,
} from '../modals/reverse-payout-confirm-modal';

interface GenericPayoutRow {
  id: string;
  referenceNumber: string;
  teacherName?: string;
  teacherCode?: string;
  groupName?: string | null;
  assistantName?: string;
  assistantCode?: string;
  amount: number;
  isReversed?: boolean;
  payoutDate: string;
  paymentMethod: string;
  paidByName: string | null;
}

interface PayoutsSubtableProps {
  mode: 'teacher' | 'assistant';
  yearMonth: string;
  selectedDate?: string;
  isMonthClosed?: boolean;
  filters?: React.ReactNode;
}

export function PayoutsSubtable({
  mode,
  yearMonth,
  selectedDate,
  isMonthClosed = false,
  filters,
}: PayoutsSubtableProps) {
  const { hasPermission } = useAuth();
  const canReverse = hasPermission(PERMISSIONS.FINANCE_PAYOUTS) && !isMonthClosed;

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [reverseTarget, setReverseTarget] = React.useState<ReversePayoutTarget | null>(null);

  const isTeacher = mode === 'teacher';
  const endpoint = isTeacher ? '/finance/teacher-payouts' : '/finance/assistant-payouts';
  const queryKeyName = isTeacher ? 'teacher-payouts' : 'assistant-payouts';

  React.useEffect(() => {
    setPage(1);
  }, [yearMonth, selectedDate]);

  const { data, isLoading } = useQuery<PaginatedResult<GenericPayoutRow>>({
    queryKey: ['finance', queryKeyName, yearMonth, selectedDate, page, limit, debouncedSearch],
    queryFn: async () =>
      (
        await apiClient.get(endpoint, {
          params: {
            yearMonth,
            date: selectedDate || undefined,
            page,
            limit,
            search: debouncedSearch || undefined,
          },
        })
      ).data,
  });

  const columns: TableColumn<GenericPayoutRow>[] = [
    {
      key: 'ref',
      header: 'رقم المرجع',
      className: 'whitespace-nowrap font-mono',
      render: (r) => (
        <span className="inline-block rounded bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
          {r.referenceNumber}
        </span>
      ),
    },
    {
      key: 'recipient',
      header: isTeacher ? 'المدرس' : 'المساعد',
      className: 'whitespace-nowrap',
      render: (r) => (
        <div>
          <span className="font-bold text-foreground text-xs">
            {r.teacherName ?? r.assistantName}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground mr-1.5">
            ({r.teacherCode ?? r.assistantCode})
          </span>
          {r.groupName && (
            <div className="text-[11px] font-semibold text-primary mt-0.5">
              {r.groupName}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'المبلغ المصروف',
      className: 'whitespace-nowrap font-extrabold text-foreground text-xs',
      render: (r) => formatCurrency(r.amount),
    },
    {
      key: 'method',
      header: 'وسيلة الصرف',
      className: 'whitespace-nowrap',
      render: (r) => (
        <Badge variant="purple" className="text-xs">
          {PAYMENT_METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod}
        </Badge>
      ),
    },
    {
      key: 'date',
      header: 'تاريخ ووقت الصرف',
      className: 'whitespace-nowrap text-xs text-muted-foreground',
      render: (r) => formatDateTimeAr(r.payoutDate),
    },
    {
      key: 'paidBy',
      header: 'بواسطة',
      className: 'whitespace-nowrap text-xs',
      render: (r) => r.paidByName || '—',
    },
  ];

  if (canReverse) {
    columns.push({
      key: 'actions',
      header: 'إجراءات',
      className: 'whitespace-nowrap text-left pl-2',
      render: (r) => r.amount <= 0 || r.isReversed ? null : (
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 border-rose-500/40 px-2 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            onClick={() =>
              setReverseTarget({
                id: r.id,
                referenceNumber: r.referenceNumber,
                recipientName: r.teacherName ?? r.assistantName ?? '—',
                recipientCode: r.teacherCode ?? r.assistantCode,
                groupName: r.groupName ?? null,
                amount: r.amount,
                payoutDate: r.payoutDate,
              })
            }
            title="التراجع عن إذن الصرف"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            تراجع
          </Button>
        </div>
      ),
    });
  }

  return (
    <>
      <ServerDataTable
        columns={columns}
        data={data?.data ?? []}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => r.id}
        searchPlaceholder={
          isTeacher
            ? 'ابحث برقم المرجع أو اسم المدرس...'
            : 'ابحث برقم المرجع أو اسم المساعد...'
        }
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
        emptyTitle={
          selectedDate
            ? `لا توجد حركات صرف مسجلة في يوم ${formatDateAr(selectedDate)}`
            : 'لا توجد حركات صرف مسجلة في هذا الشهر'
        }
        filters={filters}
      />

      <ReversePayoutConfirmModal
        mode={mode}
        target={reverseTarget}
        onClose={() => setReverseTarget(null)}
      />
    </>
  );
}
