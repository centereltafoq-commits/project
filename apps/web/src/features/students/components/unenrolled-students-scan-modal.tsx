import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckSquare,
  ExternalLink,
  PauseCircle,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UserMinus,
  UserX,
} from 'lucide-react';
import { PERMISSIONS } from '@edu-center/shared';
import {
  Badge,
  Button,
  Input,
  Modal,
  Select,
  useToast,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatDateAr } from '@/lib/formatters';
import { STUDENT_STATUS_META } from '../students.types';

export type UnenrolledScanCategory = 'ALL' | 'NEVER_ENROLLED' | 'FORMER_STUDENT';

export interface UnenrolledStudentScanItem {
  id: string;
  studentCode: string;
  fullName: string;
  phone: string | null;
  guardianPhone: string | null;
  gradeLevel: string;
  status: string;
  registrationDate: string;
  category: 'NEVER_ENROLLED' | 'FORMER_STUDENT';
  pastEnrollmentsCount: number;
  lastEnrollmentEndDate: string | null;
  paymentsCount: number;
  totalPaidAllTime: number;
  totalRemainingDues: number;
  hasClosedMonthFinancials: boolean;
}

interface UnenrolledStudentsScanResponse {
  summary: {
    totalCount: number;
    neverEnrolledCount: number;
    formerStudentsCount: number;
    withOutstandingDuesCount: number;
    withPaymentsHistoryCount: number;
  };
  students: UnenrolledStudentScanItem[];
}

interface BulkActionResponse {
  action: 'SUSPEND' | 'ARCHIVE' | 'DELETE';
  requestedCount: number;
  processedCount: number;
  skippedCount: number;
  skippedStudents: Array<{
    id: string;
    studentCode: string;
    fullName: string;
    reason: string;
  }>;
  message: string;
}

interface UnenrolledStudentsScanModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gradeOptions: Array<{ value: string; label: string }>;
}

export function UnenrolledStudentsScanModal({
  open,
  onOpenChange,
  gradeOptions,
}: UnenrolledStudentsScanModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { hasPermission } = useAuth();

  const canSuspend =
    hasPermission(PERMISSIONS.STUDENTS_UPDATE) || hasPermission(PERMISSIONS.STUDENTS_ARCHIVE);
  const canDelete = hasPermission(PERMISSIONS.STUDENTS_ARCHIVE);

  const [category, setCategory] = React.useState<UnenrolledScanCategory>('ALL');
  const [gradeLevel, setGradeLevel] = React.useState('');
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [includeInactive, setIncludeInactive] = React.useState(false);

  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [confirmMode, setConfirmMode] = React.useState<'SUSPEND' | 'DELETE' | null>(null);
  const [waiveDues, setWaiveDues] = React.useState(false);
  const [lastResult, setLastResult] = React.useState<BulkActionResponse | null>(null);

  React.useEffect(() => {
    if (!open) {
      setSelectedIds(new Set());
      setConfirmMode(null);
      setWaiveDues(false);
      setLastResult(null);
    }
  }, [open]);

  const { data, isLoading, isFetching, refetch } = useQuery<UnenrolledStudentsScanResponse>({
    queryKey: [
      'students',
      'unenrolled-scan',
      category,
      gradeLevel,
      debouncedSearch,
      includeInactive,
    ],
    enabled: open,
    queryFn: async () =>
      (
        await apiClient.get('/students/unenrolled-scan', {
          params: {
            category,
            gradeLevel: gradeLevel || undefined,
            search: debouncedSearch || undefined,
            includeInactive: includeInactive ? 'true' : undefined,
          },
        })
      ).data,
  });

  const rows = data?.students ?? [];
  const summary = data?.summary ?? {
    totalCount: 0,
    neverEnrolledCount: 0,
    formerStudentsCount: 0,
    withOutstandingDuesCount: 0,
    withPaymentsHistoryCount: 0,
  };

  // Keep selection clean when filters change so user never acts on hidden rows unintentionally
  const visibleIdSet = React.useMemo(() => new Set(rows.map((r) => r.id)), [rows]);
  React.useEffect(() => {
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIdSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [visibleIdSet]);

  const selectedRows = React.useMemo(
    () => rows.filter((r) => selectedIds.has(r.id)),
    [rows, selectedIds],
  );
  const selectedWithDues = React.useMemo(
    () => selectedRows.filter((r) => r.totalRemainingDues > 0.009),
    [selectedRows],
  );
  const selectedWithClosedMonths = React.useMemo(
    () => selectedRows.filter((r) => r.hasClosedMonthFinancials),
    [selectedRows],
  );

  const allVisibleSelected = rows.length > 0 && selectedIds.size === rows.length;

  const toggleAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => r.id)));
    }
    setConfirmMode(null);
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmMode(null);
  };

  const bulkMutation = useMutation({
    mutationFn: async (params: {
      action: 'SUSPEND' | 'ARCHIVE' | 'DELETE';
      studentIds: string[];
      waiveDues?: boolean;
    }) =>
      (
        await apiClient.post<BulkActionResponse>('/students/unenrolled-bulk-action', params)
      ).data,
    onSuccess: async (res) => {
      setLastResult(res);
      setConfirmMode(null);
      setWaiveDues(false);
      setSelectedIds(new Set());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['students'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['finance'] }),
        queryClient.invalidateQueries({ queryKey: ['reports-filter-options'] }),
        queryClient.invalidateQueries({ queryKey: ['report-data'] }),
      ]);
      notify(res.message, res.processedCount > 0 ? 'success' : 'info');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="فحص سريع: الطلاب غير المشتركين في مجموعات"
      description="عرض الطلاب الذين لم يشتركوا في أي مجموعة من قبل أو كانت لهم اشتراكات سابقة وغادروا السنتر، مع إمكانية الإيقاف أو الحذف المحدد أو الجماعي"
    >
      <div className="space-y-4">
        {/* Summary category pills */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => setCategory('ALL')}
            className={`rounded-xl border p-3 text-right transition-all ${
              category === 'ALL'
                ? 'border-primary bg-primary/10 shadow-sm'
                : 'border-border bg-card hover:border-primary/40'
            }`}
          >
            <span className="text-[11px] font-semibold text-muted-foreground block">
              إجمالي بدون مجموعة نشطة
            </span>
            <span className="mt-0.5 text-xl font-black text-foreground tabular-nums">
              {summary.totalCount.toLocaleString('en-US')}{' '}
              <span className="text-xs font-bold text-muted-foreground">طالب</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategory('NEVER_ENROLLED')}
            className={`rounded-xl border p-3 text-right transition-all ${
              category === 'NEVER_ENROLLED'
                ? 'border-amber-500 bg-amber-500/10 shadow-sm'
                : 'border-border bg-card hover:border-amber-500/40'
            }`}
          >
            <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 block">
              لم يشترك في مجموعة من قبل
            </span>
            <span className="mt-0.5 text-xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {summary.neverEnrolledCount.toLocaleString('en-US')}{' '}
              <span className="text-xs font-bold">طالب</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategory('FORMER_STUDENT')}
            className={`rounded-xl border p-3 text-right transition-all ${
              category === 'FORMER_STUDENT'
                ? 'border-rose-500 bg-rose-500/10 shadow-sm'
                : 'border-border bg-card hover:border-rose-500/40'
            }`}
          >
            <span className="text-[11px] font-semibold text-rose-800 dark:text-rose-300 block">
              كان مشترك ومشي من السنتر
            </span>
            <span className="mt-0.5 text-xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
              {summary.formerStudentsCount.toLocaleString('en-US')}{' '}
              <span className="text-xs font-bold">طالب</span>
            </span>
          </button>
        </div>

        {/* Filters & Select-all toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 p-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث بالاسم أو الكود أو الهاتف..."
                className="h-8.5 pr-8 text-xs"
              />
            </div>
            <Select
              searchable
              clearable
              placeholder="كل الصفوف"
              value={gradeLevel}
              onChange={(e) => setGradeLevel(e.target.value)}
              options={gradeOptions}
              className="w-40"
            />
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none px-1">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="h-3.5 w-3.5"
              />
              <span>إظهار الموقوفين أيضاً</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={rows.length === 0}
              onClick={toggleAll}
              className="h-8 gap-1.5 px-2.5 text-xs font-bold"
            >
              {allVisibleSelected ? (
                <>
                  <CheckSquare className="h-3.5 w-3.5 text-primary" />
                  إلغاء تحديد الكل ({rows.length})
                </>
              ) : (
                <>
                  <Square className="h-3.5 w-3.5" />
                  تحديد الكل ({rows.length})
                </>
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isFetching}
              onClick={() => refetch()}
              title="إعادة الفحص الآن"
              className="h-8 w-8 p-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>

        {/* Last execution result & skipped details */}
        {lastResult && (
          <div
            className={`rounded-xl border p-3 text-xs space-y-1.5 ${
              lastResult.skippedCount > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100'
            }`}
          >
            <p className="font-bold">{lastResult.message}</p>
            {lastResult.skippedStudents.length > 0 && (
              <div className="max-h-28 overflow-y-auto space-y-1 pt-1 text-[11px]">
                {lastResult.skippedStudents.map((sk) => (
                  <p key={sk.id}>
                    • <strong>{sk.fullName}</strong> ({sk.studentCode}): {sk.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Students table */}
        <div className="max-h-[340px] overflow-y-auto rounded-xl border border-border bg-card">
          {isLoading ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              جاري فحص ملفات الطلاب...
            </div>
          ) : rows.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <UserX className="mx-auto h-7 w-7 text-emerald-600 opacity-75" />
              <p className="text-sm font-bold text-foreground">
                لا يوجد طلاب بدون مجموعات في هذا التصنيف
              </p>
              <p className="text-xs text-muted-foreground">
                جميع الطلاب المطابقين للفلتر مشتركين حالياً في مجموعات نشطة.
              </p>
            </div>
          ) : (
            <table className="w-full text-right text-xs">
              <thead className="sticky top-0 z-10 border-b border-border bg-muted/80 backdrop-blur-sm text-[11px] font-bold text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label="تحديد جميع الطلاب الظاهرين"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      className="h-4 w-4 cursor-pointer"
                    />
                  </th>
                  <th className="px-3 py-2.5">الطالب</th>
                  <th className="px-3 py-2.5">الصف</th>
                  <th className="px-3 py-2.5">التصنيف</th>
                  <th className="px-3 py-2.5">الوضع المالي</th>
                  <th className="px-3 py-2.5">الحالة</th>
                  <th className="w-10 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((st) => {
                  const checked = selectedIds.has(st.id);
                  const statusMeta = STUDENT_STATUS_META[st.status] ?? {
                    label: st.status,
                    variant: 'neutral' as const,
                  };
                  return (
                    <tr
                      key={st.id}
                      onClick={() => toggleOne(st.id)}
                      className={`cursor-pointer transition-colors ${
                        checked ? 'bg-primary/5' : 'hover:bg-muted/35'
                      }`}
                    >
                      <td
                        className="px-3 py-2 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`تحديد الطالب ${st.fullName}`}
                          checked={checked}
                          onChange={() => toggleOne(st.id)}
                          className="h-4 w-4 cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-foreground">{st.fullName}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">
                          {st.studentCode}
                          {st.phone ? ` • ${st.phone}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge variant="info" className="text-[10px]">
                          {st.gradeLevel}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {st.category === 'NEVER_ENROLLED' ? (
                          <Badge variant="warning" className="text-[10px]">
                            لم يشترك من قبل
                          </Badge>
                        ) : (
                          <div>
                            <Badge variant="neutral" className="text-[10px]">
                              مشي ({st.pastEnrollmentsCount} اشتراك سابق)
                            </Badge>
                            {st.lastEnrollmentEndDate && (
                              <div className="text-[10px] text-muted-foreground mt-0.5">
                                آخر نشاط: {formatDateAr(st.lastEnrollmentEndDate)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="space-y-0.5">
                          {st.totalRemainingDues > 0.009 ? (
                            <Badge variant="danger" className="text-[10px]">
                              متأخرات: {formatCurrency(st.totalRemainingDues)}
                            </Badge>
                          ) : (
                            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                              لا توجد متأخرات
                            </span>
                          )}
                          {st.hasClosedMonthFinancials && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-300">
                              سجل بشهر مغلق (يُفضل الإيقاف)
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge variant={statusMeta.variant} className="text-[10px]">
                          {statusMeta.label}
                        </Badge>
                      </td>
                      <td
                        className="px-2 py-2 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                          title="فتح ملف الطالب"
                          onClick={() => {
                            onOpenChange(false);
                            navigate(`/students/${st.id}`);
                          }}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Inline confirmation panel for Suspend or Delete */}
        {confirmMode && selectedRows.length > 0 && (
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-2.5 ${
              confirmMode === 'DELETE'
                ? 'border-rose-500/45 bg-rose-500/10 text-rose-950 dark:text-rose-100'
                : 'border-amber-500/45 bg-amber-500/10 text-amber-950 dark:text-amber-100'
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                {confirmMode === 'SUSPEND' ? (
                  <>
                    <p className="font-extrabold">
                      تأكيد إيقاف {selectedRows.length} طالب مؤقتاً (يمكن إعادة تفعيلهم لاحقاً في أي وقت)
                    </p>
                    <p className="text-[11px] opacity-85">
                      سيتم تغيير حالة الطلاب المحددين إلى «موقوف مؤقتاً» بدون حذف أي سجل مالي أو حضور سابق.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-extrabold">
                      تأكيد الحذف النهائي لعدد {selectedRows.length} طالب من النظام (لا يمكن التراجع!)
                    </p>
                    {selectedWithClosedMonths.length > 0 && (
                      <p className="text-[11px] font-bold">
                        ملاحظة أمان: يوجد {selectedWithClosedMonths.length} طالب لهم سجلات في شهور مغلقة سيتم تخطيهم تلقائياً لحماية الحسابات (استخدم «إيقاف» لهم).
                      </p>
                    )}
                    {selectedWithDues.length > 0 && (
                      <label className="mt-1.5 flex cursor-pointer items-center gap-2 font-bold">
                        <input
                          type="checkbox"
                          checked={waiveDues}
                          onChange={(e) => setWaiveDues(e.target.checked)}
                          className="h-4 w-4"
                        />
                        <span>
                          التغاضي عن المتأخرات لعدد {selectedWithDues.length} طالب وحذفهم أيضاً (بدون التحديد سيتم تخطيهم)
                        </span>
                      </label>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={bulkMutation.isPending}
                onClick={() => setConfirmMode(null)}
              >
                تراجع
              </Button>
              <Button
                type="button"
                size="sm"
                variant={confirmMode === 'DELETE' ? 'danger' : 'primary'}
                isLoading={bulkMutation.isPending}
                onClick={() =>
                  bulkMutation.mutate({
                    action: confirmMode,
                    studentIds: Array.from(selectedIds),
                    ...(confirmMode === 'DELETE' ? { waiveDues } : {}),
                  })
                }
              >
                {confirmMode === 'DELETE'
                  ? `تأكيد الحذف النهائي (${selectedRows.length})`
                  : `تأكيد الإيقاف (${selectedRows.length})`}
              </Button>
            </div>
          </div>
        )}

        {/* Footer actions bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <div className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span className="font-bold text-foreground">
                <UserMinus className="inline ml-1 h-3.5 w-3.5 text-primary" />
                تم تحديد {selectedIds.size} من {rows.length} طالب
              </span>
            ) : (
              <span>اختر طلاباً محددين أو اضغط «تحديد الكل» للإيقاف أو الحذف</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSuspend && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={selectedIds.size === 0 || bulkMutation.isPending}
                onClick={() => setConfirmMode('SUSPEND')}
                className="gap-1.5 border-amber-500/45 text-amber-800 hover:bg-amber-500/10 dark:text-amber-300"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                إيقاف المحددين ({selectedIds.size})
              </Button>
            )}
            {canDelete && (
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={selectedIds.size === 0 || bulkMutation.isPending}
                onClick={() => {
                  setWaiveDues(false);
                  setConfirmMode('DELETE');
                }}
                className="gap-1.5"
              >
                <Trash2 className="h-3.5 w-3.5" />
                حذف المحددين ({selectedIds.size})
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              إغلاق
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
