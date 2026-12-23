import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PaginatedResult, PERMISSIONS } from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  Select,
  ServerDataTable,
  TableColumn,
  useToast,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatDateAr } from '@/lib/formatters';
import { confirmAction } from '@/lib/alerts';
import {
  OTHER_REVENUE_CATEGORY_LABELS,
  OTHER_REVENUE_CATEGORY_OPTIONS,
  OtherRevenueRow,
  PAYMENT_METHOD_LABELS,
} from '../finance.types';
import { OtherRevenueFormModal } from '../modals/other-revenue-form-modal';

interface OtherRevenuesResponse extends PaginatedResult<OtherRevenueRow> {
  summary?: {
    monthTotal: number;
    filteredTotal: number;
    byCategory: Record<string, number>;
  };
}

interface OtherRevenuesTabProps {
  yearMonth: string;
  selectedDate?: string;
  onClearDate?: () => void;
  isMonthClosed?: boolean;
}

export function OtherRevenuesTab({
  yearMonth,
  selectedDate,
  onClearDate,
  isMonthClosed = false,
}: OtherRevenuesTabProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const canManageRevenues =
    (hasPermission(PERMISSIONS.FINANCE_VIEW) ||
      hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT) ||
      hasPermission(PERMISSIONS.FINANCE_EXPENSES)) &&
    !isMonthClosed;

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [categoryFilter, setCategoryFilter] = React.useState('');

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<OtherRevenueRow | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [yearMonth, selectedDate]);

  const { data, isLoading } = useQuery<OtherRevenuesResponse>({
    queryKey: [
      'finance',
      'other-revenues',
      yearMonth,
      selectedDate,
      page,
      limit,
      debouncedSearch,
      categoryFilter,
    ],
    queryFn: async () =>
      (
        await apiClient.get('/finance/other-revenues', {
          params: {
            yearMonth,
            date: selectedDate || undefined,
            page,
            limit,
            search: debouncedSearch || undefined,
            category: categoryFilter || undefined,
          },
        })
      ).data,
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`/finance/other-revenues/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify('تم حذف الإيراد الإضافي وتحديث صافي الربح بنجاح', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const columns = React.useMemo<TableColumn<OtherRevenueRow>[]>(() => {
    const cols: TableColumn<OtherRevenueRow>[] = [
      {
        key: 'category',
        header: 'تصنيف الإيراد',
        className: 'whitespace-nowrap',
        render: (r) => (
          <Badge variant="success" className="text-xs">
            {OTHER_REVENUE_CATEGORY_LABELS[r.category] ?? r.category}
          </Badge>
        ),
      },
      {
        key: 'title',
        header: 'البيان / الوصف',
        className: 'whitespace-nowrap',
        render: (r) => (
          <div>
            <div className="font-bold text-foreground text-xs">{r.title}</div>
            {r.notes && <div className="text-[11px] text-muted-foreground">{r.notes}</div>}
          </div>
        ),
      },
      {
        key: 'amount',
        header: 'القيمة',
        className: 'whitespace-nowrap font-extrabold text-emerald-600 dark:text-emerald-400 text-xs',
        render: (r) => `+${formatCurrency(r.amount)}`,
      },
      {
        key: 'method',
        header: 'وسيلة التحصيل',
        className: 'whitespace-nowrap text-xs',
        render: (r) => PAYMENT_METHOD_LABELS[r.paymentMethod] ?? r.paymentMethod,
      },
      {
        key: 'date',
        header: 'التاريخ',
        className: 'whitespace-nowrap text-xs text-muted-foreground',
        render: (r) => formatDateAr(r.revenueDate),
      },
      {
        key: 'by',
        header: 'المسجِّل',
        className: 'whitespace-nowrap text-xs',
        render: (r) => r.recordedByName || '—',
      },
    ];

    if (canManageRevenues) {
      cols.push({
        key: 'actions',
        header: 'إجراءات',
        className: 'whitespace-nowrap text-left pl-4',
        render: (r) => (
          <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1 px-2.5 text-xs font-semibold"
              onClick={() => {
                setEditing(r);
                setModalOpen(true);
              }}
            >
              <Edit3 className="h-3.5 w-3.5" />
              تعديل
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground hover:text-rose-600"
              onClick={async () => {
                const confirmed = await confirmAction({
                  title: 'حذف الإيراد الإضافي',
                  text: `هل أنت متأكد من حذف الإيراد «${r.title}»؟ سيتم خصمه من صافي ربح الشهر.`,
                  isDestructive: true,
                  confirmButtonText: 'نعم، حذف الإيراد',
                });
                if (confirmed) {
                  deleteMutation.mutate(r.id);
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ),
      });
    }

    return cols;
  }, [canManageRevenues, deleteMutation]);

  return (
    <div className="space-y-4">
      {data?.summary && (
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3 border-emerald-500/25 bg-emerald-500/[0.04]">
          <div>
            <span className="text-xs text-muted-foreground block">
              {selectedDate
                ? `إجمالي الإيرادات الإضافية يوم ${formatDateAr(selectedDate)}`
                : 'إجمالي الإيرادات الإضافية للشهر (تُضاف مباشرة لصافي ربح السنتر)'}
            </span>
            <span className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
              +{formatCurrency(data.summary.monthTotal)}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(data.summary.byCategory).map(([cat, sum]) => (
              <Badge key={cat} variant="success" className="text-xs">
                {OTHER_REVENUE_CATEGORY_LABELS[cat] ?? cat}: {formatCurrency(sum)}
              </Badge>
            ))}
          </div>
        </Card>
      )}

      <ServerDataTable
        columns={columns}
        data={data?.data ?? []}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => r.id}
        onRowClick={
          canManageRevenues
            ? (r) => {
                setEditing(r);
                setModalOpen(true);
              }
            : undefined
        }
        searchPlaceholder="ابحث في بيان الإيراد (مذكرة، كتاب، ملاحظة)..."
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
        emptyTitle="لا توجد إيرادات إضافية مسجلة لهذا الشهر"
        emptyDescription="يمكنك تسجيل إيرادات المذكرات أو الكتب أو المراجعات أو أي دخل إضافي للسنتر وسيُضاف فوراً إلى صافي ربح السنتر."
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
              placeholder="كل تصنيفات الإيرادات"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              options={OTHER_REVENUE_CATEGORY_OPTIONS}
              className="w-48"
            />
            {(categoryFilter || search) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCategoryFilter('');
                  setSearch('');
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
        actions={
          canManageRevenues ? (
            <Button
              size="sm"
              variant="success"
              className="h-9 gap-1.5 px-3.5 text-xs font-semibold shadow-sm"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              تسجيل إيراد إضافي
            </Button>
          ) : null
        }
      />

      <OtherRevenueFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        yearMonth={yearMonth}
        editing={editing}
      />
    </div>
  );
}
