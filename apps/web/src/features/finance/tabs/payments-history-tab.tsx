import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer, RotateCcw } from 'lucide-react';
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
import { formatCurrency, formatDateAr, formatTimeAr } from '@/lib/formatters';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHOD_OPTIONS,
  PaymentRow,
} from '../finance.types';
import {
  ReversePaymentConfirmModal,
  ReversePaymentTarget,
} from '../modals/reverse-payment-confirm-modal';

interface PaymentsHistoryTabProps {
  yearMonth: string;
  isMonthClosed?: boolean;
  selectedDate?: string;
  onClearDate?: () => void;
  onShowReceipt: (receipt: PaymentRow) => void;
}

export function PaymentsHistoryTab({
  yearMonth,
  isMonthClosed = false,
  selectedDate,
  onClearDate,
  onShowReceipt,
}: PaymentsHistoryTabProps) {
  const { hasPermission } = useAuth();
  const canCollect = hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
  const canViewFullFinance = hasPermission(PERMISSIONS.FINANCE_VIEW);
  const [reverseTarget, setReverseTarget] = React.useState<ReversePaymentTarget | null>(null);
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [paymentMethod, setPaymentMethod] = React.useState('');
  const [includeReversals, setIncludeReversals] = React.useState(false);

  React.useEffect(() => {
    setPage(1);
  }, [yearMonth, selectedDate]);

  const { data, isLoading } = useQuery<PaginatedResult<PaymentRow>>({
    queryKey: [
      'finance',
      'payments',
      yearMonth,
      selectedDate,
      page,
      limit,
      debouncedSearch,
      paymentMethod,
      includeReversals,
    ],
    queryFn: async () => {
      const res = await apiClient.get('/finance/payments', {
        params: {
          yearMonth,
          date: selectedDate || undefined,
          page,
          limit,
          search: debouncedSearch || undefined,
          paymentMethod: paymentMethod || undefined,
          includeReversals: includeReversals ? 'true' : undefined,
        },
      });
      return res.data;
    },
  });

  const columns: TableColumn<PaymentRow>[] = [
    {
      key: 'receipt',
      header: 'رقم الإيصال',
      className: 'whitespace-nowrap font-mono',
      render: (r) => (
        <span className="inline-block rounded bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
          {r.receiptNumber}
        </span>
      ),
    },
    {
      key: 'student',
      header: 'الطالب',
      className: 'whitespace-nowrap',
      render: (r) => (
        <div>
          <div className="font-bold text-foreground text-xs">{r.studentName}</div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {r.studentCode}
            {r.studentPhone ? ` • ${r.studentPhone}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'allocations',
      header: 'توزيع المجموعات',
      render: (r) => (
        <div className="flex flex-wrap gap-1 max-w-xs">
          {r.allocations.length === 0 ? (
            <span className="text-xs text-muted-foreground">—</span>
          ) : (
            r.allocations.map((a, idx) => (
              <Badge key={`${a.groupId}-${idx}`} variant="neutral" className="text-[11px] whitespace-nowrap">
                {a.groupName}: {formatCurrency(a.allocatedAmount)}
              </Badge>
            ))
          )}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'المبلغ المحصّل',
      className: 'whitespace-nowrap font-extrabold text-xs',
      render: (r) => {
        if (r.amount < 0) {
          return (
            <div className="text-rose-600 dark:text-rose-400">
              <div>{formatCurrency(r.amount)}</div>
              <span className="text-[10px] font-semibold">قيد عكسي</span>
            </div>
          );
        }
        if (r.isReversed) {
          return (
            <div className="text-muted-foreground">
              <div className="line-through">{formatCurrency(r.amount)}</div>
              <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">تم عكسه</span>
            </div>
          );
        }
        return (
          <span className="text-emerald-600 dark:text-emerald-400">
            {formatCurrency(r.amount)}
          </span>
        );
      },
    },
    ...(canViewFullFinance
      ? ([
          {
            key: 'teacherAmount',
            header: 'نصيب المدرس',
            className: 'whitespace-nowrap font-bold text-xs',
            render: (r: PaymentRow) => {
              if (r.isPerSessionSplit) {
                return (
                  <Badge variant="info" className="text-[11px]">
                    حسب الحصص
                  </Badge>
                );
              }
              if (typeof r.teacherAmount !== 'number') {
                return <span className="text-muted-foreground">—</span>;
              }
              if (r.amount < 0) {
                return (
                  <span className="text-rose-600 dark:text-rose-400">
                    {formatCurrency(r.teacherAmount)}
                  </span>
                );
              }
              if (r.isReversed) {
                return (
                  <span className="text-muted-foreground line-through">
                    {formatCurrency(r.teacherAmount)}
                  </span>
                );
              }
              return (
                <span className="text-violet-700 dark:text-violet-300">
                  {formatCurrency(r.teacherAmount)}
                </span>
              );
            },
          },
          {
            key: 'centerAmount',
            header: 'نصيب السنتر',
            className: 'whitespace-nowrap font-bold text-xs',
            render: (r: PaymentRow) => {
              if (r.isPerSessionSplit) {
                return (
                  <Badge variant="info" className="text-[11px]">
                    حسب الحصص
                  </Badge>
                );
              }
              if (typeof r.centerAmount !== 'number') {
                return <span className="text-muted-foreground">—</span>;
              }
              if (r.amount < 0) {
                return (
                  <span className="text-rose-600 dark:text-rose-400">
                    {formatCurrency(r.centerAmount)}
                  </span>
                );
              }
              if (r.isReversed) {
                return (
                  <span className="text-muted-foreground line-through">
                    {formatCurrency(r.centerAmount)}
                  </span>
                );
              }
              return (
                <span className="text-primary">
                  {formatCurrency(r.centerAmount)}
                </span>
              );
            },
          },
        ] as TableColumn<PaymentRow>[])
      : []),
    {
      key: 'method',
      header: 'وسيلة الدفع',
      className: 'whitespace-nowrap',
      render: (r) => (
        <Badge variant="purple" className="text-xs">
          {PAYMENT_METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod}
        </Badge>
      ),
    },
    {
      key: 'date',
      header: 'تاريخ ووقت السداد',
      className: 'whitespace-nowrap text-xs text-muted-foreground',
      render: (r) => (
        <div>
          <div className="font-medium text-foreground">{formatDateAr(r.paymentDate)}</div>
          {r.createdAt && (
            <div className="text-[11px] text-muted-foreground">{formatTimeAr(r.createdAt)}</div>
          )}
        </div>
      ),
    },
    {
      key: 'receiver',
      header: 'المحصّل',
      className: 'whitespace-nowrap text-xs',
      render: (r) => r.receivedByName || '—',
    },
    {
      key: 'actions',
      header: 'إجراءات',
      className: 'whitespace-nowrap text-left pl-4',
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          {canCollect && r.amount > 0 && !r.isReversed && (!isMonthClosed || r.isClosedAdjustment) && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1 border-rose-500/40 px-2.5 text-xs font-bold text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
              onClick={() =>
                setReverseTarget({
                  studentName: r.studentName,
                  studentCode: r.studentCode,
                  groupName: r.allocations.map((a) => a.groupName).join('، ') || undefined,
                  payments: [
                    {
                      paymentId: r.id,
                      receiptNumber: r.receiptNumber,
                      amount: r.amount,
                      paymentDate: r.paymentDate,
                    },
                  ],
                })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" />
              تراجع
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1 px-2.5 text-xs font-bold"
            onClick={() => onShowReceipt(r)}
            disabled={r.amount < 0 || r.isReversed}
          >
            <Printer className="h-3.5 w-3.5 text-primary" />
            إيصال
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <ServerDataTable
      columns={columns}
      data={data?.data ?? []}
      meta={data?.meta}
      isLoading={isLoading}
      rowKey={(r) => r.id}
      onRowClick={(r) => {
        if (r.amount > 0 && !r.isReversed) {
          onShowReceipt(r);
        }
      }}
      searchPlaceholder="ابحث برقم الإيصال أو اسم الطالب أو الكود أو الهاتف..."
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
          ? `لا توجد إيصالات مدفوعات مسجلة في يوم ${formatDateAr(selectedDate)}`
          : 'لا توجد إيصالات مدفوعات مسجلة في هذا الشهر'
      }
      filters={
        <div className="flex flex-wrap items-center gap-2">
          {selectedDate && (
            <Badge variant="info" className="text-xs gap-1.5 py-1">
              <span>تصفية باليوم: {formatDateAr(selectedDate)}</span>
              {onClearDate && (
                <button
                  type="button"
                  onClick={onClearDate}
                  className="mr-1 underline hover:opacity-80"
                >
                  إلغاء
                </button>
              )}
            </Badge>
          )}
          <Select
            searchable
            placeholder="كل وسائل الدفع"
            value={paymentMethod}
            onChange={(e) => {
              setPaymentMethod(e.target.value);
              setPage(1);
            }}
            options={PAYMENT_METHOD_OPTIONS}
            className="w-48"
          />
          <Select
            value={includeReversals ? 'ALL' : 'ACTIVE'}
            onChange={(e) => {
              setIncludeReversals(e.target.value === 'ALL');
              setPage(1);
            }}
            options={[
              { value: 'ACTIVE', label: 'الإيصالات الفعالة فقط' },
              { value: 'ALL', label: 'شامل القيود العكسية والملغاة' },
            ]}
            className="w-56"
          />
          {(paymentMethod || search || includeReversals) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPaymentMethod('');
                setSearch('');
                setIncludeReversals(false);
                setPage(1);
              }}
              className="gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              مسح الفلاتر
            </Button>
          )}
        </div>
      }
      />

      <ReversePaymentConfirmModal
        target={reverseTarget}
        onClose={() => setReverseTarget(null)}
      />
    </>
  );
}
