import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, CheckSquare, Search, Square } from 'lucide-react';
import { EnrollmentStatus, PaginatedResult } from '@edu-center/shared';
import { Button, Modal, MonthPicker, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';
import { EnrollmentRow, GroupDetailData } from './groups.types';

interface ActivateGroupMonthResponse {
  groupId: string;
  groupName: string;
  yearMonth: string;
  activatedCount: number;
  naturallyBilledCount: number;
  skippedExistingCount: number;
  totalActiveCount: number;
}

interface ActivateGroupMonthModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: GroupDetailData;
  defaultYearMonth: string;
  onActivated: (yearMonth: string) => void;
}

export function ActivateGroupMonthModal({
  open,
  onOpenChange,
  group,
  defaultYearMonth,
  onActivated,
}: ActivateGroupMonthModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [targetYearMonth, setTargetYearMonth] = React.useState(defaultYearMonth);
  const [scope, setScope] = React.useState<'ALL' | 'SELECTED'>('ALL');
  const [selectedStudentIds, setSelectedStudentIds] = React.useState<string[]>([]);
  const [studentSearch, setStudentSearch] = React.useState('');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setTargetYearMonth(defaultYearMonth);
    setScope('ALL');
    setSelectedStudentIds([]);
    setStudentSearch('');
    setNotes('');
  }, [open, defaultYearMonth]);

  const { data: activeEnrollmentsData, isLoading: isLoadingStudents } = useQuery<
    PaginatedResult<EnrollmentRow>
  >({
    queryKey: ['group-active-enrollments-for-month-activation', group.id],
    enabled: open && scope === 'SELECTED',
    queryFn: async () => {
      const res = await apiClient.get(`/groups/${group.id}/enrollments`, {
        params: { status: EnrollmentStatus.ACTIVE, page: 1, limit: 100 },
      });
      return res.data;
    },
  });

  const activeRows = activeEnrollmentsData?.data ?? [];
  const filteredRows = React.useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return activeRows;
    return activeRows.filter(
      (r) =>
        r.studentName.toLowerCase().includes(q) ||
        r.studentCode.toLowerCase().includes(q) ||
        (r.studentPhone ?? '').toLowerCase().includes(q),
    );
  }, [activeRows, studentSearch]);

  const toggleStudent = (studentId: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId],
    );
  };

  const activateMutation = useMutation({
    mutationFn: async () => {
      const payload: { yearMonth: string; studentIds?: string[]; notes?: string } = {
        yearMonth: targetYearMonth,
        notes: notes.trim() || undefined,
      };
      if (scope === 'SELECTED') {
        payload.studentIds = selectedStudentIds;
      }
      const res = await apiClient.post<ActivateGroupMonthResponse>(
        `/finance/groups/${group.id}/month-billings`,
        payload,
      );
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['group-enrollments', group.id] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });

      const monthLabel = formatYearMonthAr(res.yearMonth);
      const parts: string[] = [];
      if (res.activatedCount > 0) {
        parts.push(`تم تفعيل مستحقات ${monthLabel} لـ ${res.activatedCount} طالب`);
      }
      if (res.naturallyBilledCount > 0) {
        parts.push(`تم احتساب ${res.naturallyBilledCount} طالب مسجلين بالفعل في هذا الشهر`);
      }
      if (res.skippedExistingCount > 0) {
        parts.push(`تم تخطي ${res.skippedExistingCount} طالب لديهم مستحقات مفعّلة مسبقاً`);
      }

      notify(
        parts.length > 0
          ? `${parts.join(' — ')} وتحديث نسب المدرس والسنتر.`
          : `تم تحديث مستحقات ${monthLabel} للمجموعة بنجاح.`,
        'success',
      );
      onOpenChange(false);
      onActivated(res.yearMonth);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const canSubmit =
    Boolean(targetYearMonth) &&
    (scope === 'ALL' || selectedStudentIds.length > 0) &&
    !activateMutation.isPending;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`تفعيل / إضافة شهر للمجموعة: ${group.name}`}
      description="افتح مستحقات أي شهر سابق (مثل شهر 10) أو شهر قادم لطلاب المجموعة بنفس سعر الاشتراك الشهري المتفق عليه"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          activateMutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3.5 text-xs leading-relaxed text-blue-900 dark:text-blue-200">
          سيتم تطبيق <strong>الاشتراك الشهري المتفق عليه</strong> لكل طالب في{' '}
          <strong>{formatYearMonthAr(targetYearMonth)}</strong> فقط، مع احتساب{' '}
          <strong>نسبة المدرس وحصة السنتر</strong> لهذا الشهر تلقائياً دون التأثير على أي شهور أخرى
          أو تعديل تواريخ الاشتراك الأصلية.
        </div>

        <MonthPicker
          label="الشهر المطلوب تفعيله (قديم أو جديد)"
          value={targetYearMonth}
          onChange={setTargetYearMonth}
          className="w-full"
        />

        <div className="space-y-2">
          <label className="block text-sm font-semibold text-foreground">
            نطاق الطلاب
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setScope('ALL')}
              className={`rounded-xl border p-3 text-right transition-all ${
                scope === 'ALL'
                  ? 'border-primary bg-primary/10 text-primary font-bold'
                  : 'border-border bg-card text-foreground hover:bg-accent/40'
              }`}
            >
              <div className="text-sm">كل الطلاب النشطين في المجموعة</div>
              <div className="text-[11px] opacity-80">
                تفعيل سريع لجميع طلاب المجموعة بضغطة واحدة
              </div>
            </button>
            <button
              type="button"
              onClick={() => setScope('SELECTED')}
              className={`rounded-xl border p-3 text-right transition-all ${
                scope === 'SELECTED'
                  ? 'border-primary bg-primary/10 text-primary font-bold'
                  : 'border-border bg-card text-foreground hover:bg-accent/40'
              }`}
            >
              <div className="text-sm">اختيار طلاب محددين</div>
              <div className="text-[11px] opacity-80">
                تحديد طلاب معينين فقط من داخل المجموعة
              </div>
            </button>
          </div>
        </div>

        {scope === 'SELECTED' && (
          <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="ابحث باسم الطالب أو الكود..."
                  className="h-9 w-full rounded-lg border border-input bg-card pr-8 pl-3 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedStudentIds(filteredRows.map((r) => r.studentId))}
                >
                  تحديد الكل ({filteredRows.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedStudentIds([])}
                >
                  مسح
                </Button>
              </div>
            </div>

            <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
              {isLoadingStudents ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  جاري تحميل طلاب المجموعة...
                </div>
              ) : filteredRows.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  لا يوجد طلاب نشطون مطابقون للبحث
                </div>
              ) : (
                filteredRows.map((row) => {
                  const checked = selectedStudentIds.includes(row.studentId);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => toggleStudent(row.studentId)}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-right text-xs transition-colors ${
                        checked
                          ? 'border-primary/50 bg-primary/10 text-foreground'
                          : 'border-transparent bg-card hover:bg-accent/50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-primary shrink-0" />
                        ) : (
                          <Square className="h-4 w-4 text-muted-foreground shrink-0" />
                        )}
                        <div>
                          <div className="font-bold">{row.studentName}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.studentCode}
                          </div>
                        </div>
                      </div>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        {formatCurrency(row.agreedMonthlyPrice)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        <Textarea
          label="ملاحظة (اختياري)"
          placeholder="مثال: تفعيل مستحقات شهر أكتوبر لطلاب المجموعة"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button
            type="submit"
            disabled={!canSubmit}
            isLoading={activateMutation.isPending}
            className="gap-1.5"
          >
            <CalendarPlus className="h-4 w-4" />
            تأكيد تفعيل {formatYearMonthAr(targetYearMonth)}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
