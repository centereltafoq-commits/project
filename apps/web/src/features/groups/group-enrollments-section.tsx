import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Download,
  PauseCircle,
  PlayCircle,
  Trash2,
  Upload,
  UserPlus,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_PAGE_SIZE,
  EnrollmentStatus,
  PaginatedResult,
  PERMISSIONS,
} from '@edu-center/shared';
import {
  Badge,
  Button,
  MonthPicker,
  Select,
  ServerDataTable,
  TableColumn,
  useToast,
} from '@/design-system';
import { ExcelImportModal } from '@/components/excel-import-modal';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { downloadBlobFile } from '@/lib/file-download';
import {
  formatCurrency,
  formatDateAr,
  formatYearMonthAr,
  getCurrentYearMonth,
} from '@/lib/formatters';
import { ActivatePastMonthModal } from './activate-past-month-modal';
import { DeleteEnrollmentModal } from './delete-enrollment-modal';
import { EditEnrollmentPriceModal } from './edit-enrollment-price-modal';
import { EndEnrollmentModal } from './end-enrollment-modal';
import { SubscribeStudentModal } from './subscribe-student-modal';
import {
  buildGroupFinancialQueryKeys,
  invalidateGroupFinancialQueries,
} from './group-query-invalidation';
import { TransferStudentModal } from './transfer-student-modal';
import {
  ENROLLMENT_STATUS_OPTIONS,
  EnrollmentMonthPaymentStatus,
  EnrollmentMonthSummary,
  EnrollmentRow,
  GroupDetailData,
} from './groups.types';

const STATUS_BADGE: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  ACTIVE: { label: 'نشط', variant: 'success' },
  PAUSED: { label: 'موقوف مؤقتاً', variant: 'warning' },
  CANCELLED: { label: 'متوقف', variant: 'danger' },
  COMPLETED: { label: 'مكتمل', variant: 'neutral' },
};

const PAYMENT_STATUS_BADGE: Record<
  EnrollmentMonthPaymentStatus,
  { label: string; variant: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  PAID: { label: 'مدفوع', variant: 'success' },
  PARTIAL: { label: 'سداد جزئي', variant: 'warning' },
  UNPAID: { label: 'غير مسدد', variant: 'danger' },
  NO_DUES: { label: 'لا توجد مستحقات', variant: 'neutral' },
};

function renderAttendanceSummaryCell(summary?: EnrollmentMonthSummary) {
  if (!summary || summary.totalSessions === 0) {
    return <span className="text-[11px] text-muted-foreground">لا توجد حصص منفذة</span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span
        className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300"
        title="حصص الحضور"
      >
        <CheckCircle2 className="h-3 w-3" />
        {summary.presentCount} حاضر
      </span>
      <span
        className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/10 px-1.5 py-0.5 font-semibold text-rose-700 dark:text-rose-300"
        title="حصص الغياب"
      >
        <XCircle className="h-3 w-3" />
        {summary.absentCount} غائب
      </span>
      {summary.excusedCount > 0 && (
        <span
          className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300"
          title="غياب بعذر"
        >
          <Clock className="h-3 w-3" />
          {summary.excusedCount} عذر
        </span>
      )}
      <span className="text-muted-foreground">/ {summary.totalSessions}</span>
    </div>
  );
}

function renderPaymentSummaryCell(summary?: EnrollmentMonthSummary) {
  if (!summary || !summary.paymentStatus) {
    return <span className="text-[11px] text-muted-foreground">—</span>;
  }

  const badgeMeta = PAYMENT_STATUS_BADGE[summary.paymentStatus];
  return (
    <div className="space-y-0.5">
      <Badge variant={badgeMeta.variant} className="text-[11px]">
        {badgeMeta.label}
      </Badge>
      {summary.paymentStatus === 'PAID' && (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
          سُدد {formatCurrency(summary.totalPaid)}
        </p>
      )}
      {summary.paymentStatus === 'PARTIAL' && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
          دفع {formatCurrency(summary.totalPaid)} • متبقي {formatCurrency(summary.remaining)}
        </p>
      )}
      {summary.paymentStatus === 'UNPAID' && (
        <p className="text-[11px] text-rose-600 font-medium">
          مطلوب {formatCurrency(summary.totalDue)}
        </p>
      )}
    </div>
  );
}

export function GroupEnrollmentsSection({
  group,
  yearMonth: controlledYearMonth,
  onYearMonthChange,
}: {
  group: GroupDetailData;
  yearMonth?: string;
  onYearMonthChange?: (nextYearMonth: string) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const canManageEnrollments = hasPermission(PERMISSIONS.ENROLLMENTS_MANAGE);
  const canViewFinance =
    hasPermission(PERMISSIONS.FINANCE_VIEW) ||
    hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
  const canActivatePastMonth =
    canManageEnrollments ||
    hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT) ||
    canViewFinance;
  const canExport =
    hasPermission(PERMISSIONS.ENROLLMENTS_VIEW) && hasPermission(PERMISSIONS.REPORTS_EXPORT);

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [internalYearMonth, setInternalYearMonth] = React.useState(getCurrentYearMonth);
  const yearMonth = controlledYearMonth ?? internalYearMonth;
  const setYearMonth = React.useCallback(
    (nextMonth: string) => {
      if (onYearMonthChange) {
        onYearMonthChange(nextMonth);
      } else {
        setInternalYearMonth(nextMonth);
      }
    },
    [onYearMonthChange],
  );
  React.useEffect(() => {
    setPage(1);
  }, [yearMonth]);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [statusFilter, setStatusFilter] = React.useState('');
  const [subscribeOpen, setSubscribeOpen] = React.useState(false);
  const [endingEnrollment, setEndingEnrollment] = React.useState<EnrollmentRow | null>(null);
  const [editingPriceEnrollment, setEditingPriceEnrollment] =
    React.useState<EnrollmentRow | null>(null);
  const [deletingEnrollment, setDeletingEnrollment] = React.useState<EnrollmentRow | null>(null);
  const [transferringEnrollment, setTransferringEnrollment] =
    React.useState<EnrollmentRow | null>(null);
  const [activatePastMonthOpen, setActivatePastMonthOpen] = React.useState(false);
  const [excelImportOpen, setExcelImportOpen] = React.useState(false);
  const [transferSourceGroupId, setTransferSourceGroupId] = React.useState('');
  const [isExporting, setIsExporting] = React.useState(false);

  const { data: transferLookups } = useQuery<{
    groups?: Array<{ id: string; groupCode: string; name: string; gradeLevel: string }>;
  }>({
    queryKey: ['groups-lookups'],
    enabled: excelImportOpen && canManageEnrollments,
    queryFn: async () => (await apiClient.get('/groups/lookups')).data,
  });

  const handleExcelImportOpenChange = React.useCallback((nextOpen: boolean) => {
    setExcelImportOpen(nextOpen);
    if (!nextOpen) {
      setTransferSourceGroupId('');
    }
  }, []);

  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      await downloadBlobFile(
        `/groups/${group.id}/enrollments/export`,
        `group-${group.groupCode}-students.xlsx`,
        {
          status: statusFilter || undefined,
          search: debouncedSearch || undefined,
        },
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      notify('تم تصدير كشف طلاب المجموعة إلى Excel بنجاح', 'success');
    } catch (err) {
      notify(extractErrorMessage(err), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const { data, isLoading } = useQuery<PaginatedResult<EnrollmentRow>>({
    queryKey: [
      'group-enrollments',
      group.id,
      page,
      limit,
      yearMonth,
      debouncedSearch,
      statusFilter,
    ],
    queryFn: async () => {
      const res = await apiClient.get(`/groups/${group.id}/enrollments`, {
        params: {
          page,
          limit,
          yearMonth,
          search: debouncedSearch || undefined,
          status: statusFilter || undefined,
        },
      });
      return res.data;
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({
      enrollmentId,
      status,
    }: {
      enrollmentId: string;
      status: EnrollmentStatus;
    }) => apiClient.patch<{ studentId: string }>(`/groups/enrollments/${enrollmentId}`, { status }),
    onSuccess: ({ data }) => {
      invalidateGroupFinancialQueries(queryClient, {
        groupId: group.id,
        studentId: data.studentId,
        includeLookups: true,
        includeClassrooms: true,
      });
      notify('تم تحديث حالة اشتراك الطالب مع الاحتفاظ بالسجل التاريخي', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const monthLabel = formatYearMonthAr(yearMonth);

  const columns: TableColumn<EnrollmentRow>[] = [
    {
      key: 'student',
      header: 'الطالب',
      className: 'whitespace-nowrap',
      render: (row) => (
        <div>
          <span className="font-bold text-foreground hover:text-primary transition-colors cursor-pointer text-xs">
            {row.studentName}
          </span>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="font-mono">{row.studentCode}</span>
            {row.studentPhone && (
              <>
                <span>•</span>
                <span className="font-mono" dir="ltr">
                  {row.studentPhone}
                </span>
              </>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'attendanceSummary',
      header: `الحضور والغياب (${monthLabel})`,
      className: 'whitespace-nowrap',
      render: (row) => renderAttendanceSummaryCell(row.monthSummary),
    },
    ...(canViewFinance
      ? [
          {
            key: 'paymentSummary',
            header: `سداد (${monthLabel})`,
            className: 'whitespace-nowrap',
            render: (row: EnrollmentRow) => renderPaymentSummaryCell(row.monthSummary),
          },
        ]
      : []),
    {
      key: 'pricing',
      header: 'الاشتراك وتاريخ البدء',
      className: 'whitespace-nowrap',
      render: (row) => {
        const isCustomPrice =
          row.status === EnrollmentStatus.ACTIVE &&
          (Boolean(row.hasCustomPricing) ||
            Math.abs(Number(row.agreedMonthlyPrice) - Number(group.monthlyPrice)) > 0.01 ||
            Number(row.agreedSessionsCount) !== Number(group.monthlySessionsCount));
        return (
          <div className="text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-foreground">{formatCurrency(row.agreedMonthlyPrice)}</span>
              <span className="text-[11px] text-emerald-600 font-medium">
                ({formatCurrency(row.agreedSessionPrice)} / حصة)
              </span>
              {isCustomPrice && (
                <Badge
                  variant="warning"
                  className="text-[10px]"
                  title={`يختلف عن سعر المجموعة (${formatCurrency(group.monthlyPrice)})`}
                >
                  سعر خاص
                </Badge>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              بدء: {formatDateAr(row.startDate)}
              {row.endDate && (
                <span className="mr-1.5 text-rose-600 font-medium">
                  • توقف: {formatDateAr(row.endDate)}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'حالة الاشتراك',
      className: 'whitespace-nowrap',
      render: (row) => {
        const meta = STATUS_BADGE[row.status] ?? {
          label: row.status,
          variant: 'neutral' as const,
        };
        return <Badge variant={meta.variant} className="text-xs">{meta.label}</Badge>;
      },
    },
    ...(canManageEnrollments
      ? [
          {
            key: 'actions',
            header: 'إدارة الاشتراك',
            className: 'whitespace-nowrap text-left pl-4',
            render: (row: EnrollmentRow) => (
              <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                {row.status === EnrollmentStatus.ACTIVE ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 px-2.5 text-xs font-semibold"
                      onClick={() => setEditingPriceEnrollment(row)}
                      title="تعديل سعر اشتراك الطالب أو ضبطه لسعر المجموعة"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      السعر
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 px-2.5 text-xs font-semibold text-primary hover:bg-primary/10"
                      onClick={() => setTransferringEnrollment(row)}
                      title="نقل الطالب إلى مجموعة أخرى مع ضبط الحسابات تلقائياً"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      نقل
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1 px-2.5 text-xs font-semibold"
                      onClick={() =>
                        statusMutation.mutate({
                          enrollmentId: row.id,
                          status: EnrollmentStatus.PAUSED,
                        })
                      }
                    >
                      <PauseCircle className="h-3.5 w-3.5" />
                      إيقاف مؤقت
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      className="h-8 gap-1 px-2.5 text-xs font-semibold"
                      onClick={() => setEndingEnrollment(row)}
                    >
                      <Ban className="h-3.5 w-3.5" />
                      إنهاء
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="success"
                    className="h-8 gap-1 px-2.5 text-xs font-semibold"
                    onClick={() =>
                      statusMutation.mutate({
                        enrollmentId: row.id,
                        status: EnrollmentStatus.ACTIVE,
                      })
                    }
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    استئناف
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 border-rose-500/40 px-2.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10"
                  onClick={() => setDeletingEnrollment(row)}
                  title="حذف الطالب نهائياً من المجموعة"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  حذف
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const visibleRows = data?.data ?? [];
  const quickCounts = React.useMemo(() => {
    let paid = 0;
    let partial = 0;
    let unpaid = 0;
    for (const row of visibleRows) {
      const st = row.monthSummary?.paymentStatus;
      if (st === 'PAID') paid += 1;
      else if (st === 'PARTIAL') partial += 1;
      else if (st === 'UNPAID') unpaid += 1;
    }
    return { paid, partial, unpaid };
  }, [visibleRows]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-lg font-extrabold">سجل اشتراكات الطلاب بالمجموعة</h3>
          {canViewFinance && visibleRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                مدفوع: {quickCounts.paid}
              </span>
              <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                جزئي: {quickCounts.partial}
              </span>
              <span className="rounded-full bg-rose-500/10 px-2.5 py-0.5 font-semibold text-rose-700 dark:text-rose-300">
                غير مسدد: {quickCounts.unpaid}
              </span>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker
            value={yearMonth}
            onChange={(nextMonth) => {
              setYearMonth(nextMonth);
              setPage(1);
            }}
            className="w-44"
          />
          {canActivatePastMonth && (
            <Button
              variant="outline"
              onClick={() => setActivatePastMonthOpen(true)}
              className="gap-1.5 border-amber-500/50 text-amber-800 hover:bg-amber-500/10 dark:text-amber-300"
            >
              <CalendarPlus className="h-4 w-4" />
              إدراج شهر سابق
            </Button>
          )}
          {canExport && (
            <Button
              variant="outline"
              onClick={handleExportExcel}
              isLoading={isExporting}
              className="gap-1.5"
            >
              <Download className="h-4 w-4" />
              تصدير Excel
            </Button>
          )}
          {canManageEnrollments && (
            <>
              <Button
                variant="outline"
                onClick={() => handleExcelImportOpenChange(true)}
                className="gap-1.5"
              >
                <Upload className="h-4 w-4" />
                استيراد / نقل Excel
              </Button>
              <Button onClick={() => setSubscribeOpen(true)} className="gap-1.5">
                <UserPlus className="h-4 w-4" />
                تسجيل اشتراك طلاب
              </Button>
            </>
          )}
        </div>
      </div>

      {(group.customPricedStudentsCount ?? 0) > 0 && canViewFinance && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            يوجد <strong>{group.customPricedStudentsCount}</strong> طالب نشط بسعر خاص يختلف عن السعر
            الافتراضي للمجموعة ({formatCurrency(group.monthlyPrice)}). يمكنك تعديل سعر أي طالب أو
            توحيد الأسعار من إعدادات المجموعة.
          </span>
        </div>
      )}

      <ServerDataTable
        columns={columns}
        data={data?.data ?? []}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => r.id}
        onRowClick={(row) => navigate(`/students/${row.studentId}`)}
        searchPlaceholder="ابحث باسم الطالب أو الكود أو الهاتف..."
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
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              searchable
              clearable
              placeholder="كل حالات الاشتراك"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              options={ENROLLMENT_STATUS_OPTIONS}
              className="w-44"
            />
            {(statusFilter || search) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStatusFilter('');
                  setSearch('');
                  setPage(1);
                }}
                className="gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                مسح الفلاتر
              </Button>
            )}
          </div>
        }
      />

      <SubscribeStudentModal
        open={subscribeOpen}
        onOpenChange={setSubscribeOpen}
        group={group}
      />

      <EndEnrollmentModal
        open={Boolean(endingEnrollment)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEndingEnrollment(null);
        }}
        enrollment={endingEnrollment}
        groupId={group.id}
        groupName={group.name}
        defaultYearMonth={yearMonth}
      />

      <ActivatePastMonthModal
        open={activatePastMonthOpen}
        onOpenChange={setActivatePastMonthOpen}
        group={group}
        defaultYearMonth={yearMonth}
        onActivated={(activatedMonth) => {
          setYearMonth(activatedMonth);
          setPage(1);
        }}
      />

      <TransferStudentModal
        open={Boolean(transferringEnrollment)}
        onOpenChange={(open) => {
          if (!open) setTransferringEnrollment(null);
        }}
        sourceGroup={group}
        enrollment={transferringEnrollment}
        selectedYearMonth={yearMonth}
      />

      <DeleteEnrollmentModal
        open={Boolean(deletingEnrollment)}
        onOpenChange={(open) => {
          if (!open) setDeletingEnrollment(null);
        }}
        enrollment={deletingEnrollment}
        groupId={group.id}
        groupName={group.name}
      />

      <EditEnrollmentPriceModal
        open={Boolean(editingPriceEnrollment)}
        onOpenChange={(open) => {
          if (!open) setEditingPriceEnrollment(null);
        }}
        group={group}
        enrollment={editingPriceEnrollment}
      />

      <ExcelImportModal
        open={excelImportOpen}
        onOpenChange={handleExcelImportOpenChange}
        title={`استيراد أو نقل طلاب إلى مجموعة: ${group.name}`}
        entityLabelPlural="اشتراكات الطلاب"
        templateUrl={`/groups/${group.id}/enrollments/import/template`}
        templateFilename={`group-${group.groupCode}-enrollments-template.xlsx`}
        previewUrl={`/groups/${group.id}/enrollments/import/preview`}
        commitUrl={`/groups/${group.id}/enrollments/import/commit`}
        previewColumns={[
          { key: 'studentCode', label: 'كود الطالب', dir: 'ltr' },
          { key: 'studentName', label: 'اسم الطالب' },
          { key: 'studentPhone', label: 'هاتف الطالب', dir: 'ltr' },
          { key: 'startDate', label: 'تاريخ البدء', dir: 'ltr' },
          ...(canViewFinance
            ? [{ key: 'agreedMonthlyPrice', label: 'الاشتراك الشهري' }]
            : []),
        ]}
        invalidateQueryKeys={buildGroupFinancialQueryKeys({
          groupId: group.id,
          includeLookups: true,
          includeStudents: true,
        })}
        extraFormParams={
          transferSourceGroupId ? { sourceGroupId: transferSourceGroupId } : undefined
        }
        extraOptionsSlot={
          <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-foreground">
              <ArrowLeftRight className="h-3.5 w-3.5 text-primary" />
              <span>وضع النقل من مجموعة أخرى (اختياري)</span>
            </div>
            <Select
              searchable
              clearable
              label="المجموعة المنقول منها"
              searchPlaceholder="ابحث عن المجموعة المصدر..."
              placeholder="إضافة للمجموعة الحالية فقط (بدون نقل من مجموعة أخرى)"
              value={transferSourceGroupId}
              onChange={(e) => setTransferSourceGroupId(e.target.value)}
              options={(transferLookups?.groups ?? [])
                .filter((g) => g.id !== group.id)
                .map((g) => ({
                  value: g.id,
                  label: `${g.name} (${g.groupCode}) — ${g.gradeLevel}`,
                }))}
            />
            <p className="text-[11px] text-muted-foreground">
              عند اختيار مجموعة مصدر، يتم إنهاء اشتراك الطلاب المنقولين منها تلقائياً مع الاحتفاظ بسجلات حضورهم ومدفوعاتهم القديمة.
            </p>
          </div>
        }
        onCommitSuccess={(res) => {
          const transferNote =
            (res.transferredCount ?? 0) > 0
              ? ` ونقل ${res.transferredCount} طالب من المجموعة المصدر`
              : '';
          notify(
            `تم تسجيل ${res.importedCount} طالب بنجاح${transferNote}${
              res.skippedCount > 0 ? ` (تخطي ${res.skippedCount})` : ''
            }`,
            'success',
          );
        }}
      />
    </div>
  );
}
