import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarPlus, CheckSquare, Search, Square } from 'lucide-react';
import { Button, Modal, MonthPicker, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatYearMonthAr, getCurrentYearMonth } from '@/lib/formatters';

interface BulkActivateGroupsMonthResponse {
  yearMonth: string;
  groupsProcessedCount: number;
  activatedStudentsCount: number;
  naturallyBilledCount: number;
  skippedExistingCount: number;
}

interface LookupGroupItem {
  id: string;
  groupCode?: string;
  code?: string;
  name: string;
  gradeLevel?: string;
}

interface BulkActivateGroupsMonthModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BulkActivateGroupsMonthModal({
  open,
  onOpenChange,
}: BulkActivateGroupsMonthModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [targetYearMonth, setTargetYearMonth] = React.useState(getCurrentYearMonth);
  const [scope, setScope] = React.useState<'ALL' | 'SELECTED'>('ALL');
  const [selectedGroupIds, setSelectedGroupIds] = React.useState<string[]>([]);
  const [groupSearch, setGroupSearch] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [confirmedWarning, setConfirmedWarning] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setTargetYearMonth(getCurrentYearMonth());
    setScope('ALL');
    setSelectedGroupIds([]);
    setGroupSearch('');
    setNotes('');
    setConfirmedWarning(false);
  }, [open]);

  const { data: lookupsData, isLoading: isLoadingGroups } = useQuery<{
    groups?: LookupGroupItem[];
  }>({
    queryKey: ['groups-lookups-for-bulk-month'],
    enabled: open && scope === 'SELECTED',
    queryFn: async () => (await apiClient.get('/groups/lookups')).data,
  });

  const allGroups = lookupsData?.groups ?? [];
  const filteredGroups = React.useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return allGroups;
    return allGroups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.groupCode ?? g.code ?? '').toLowerCase().includes(q) ||
        (g.gradeLevel ?? '').toLowerCase().includes(q),
    );
  }, [allGroups, groupSearch]);

  const toggleGroup = (id: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const bulkMutation = useMutation({
    mutationFn: async () => {
      const payload =
        scope === 'ALL'
          ? {
              yearMonth: targetYearMonth,
              applyToAllActiveGroups: true,
              notes: notes.trim() || undefined,
            }
          : {
              yearMonth: targetYearMonth,
              applyToAllActiveGroups: false,
              groupIds: selectedGroupIds,
              notes: notes.trim() || undefined,
            };

      const res = await apiClient.post<BulkActivateGroupsMonthResponse>(
        '/finance/groups/bulk-month-billings',
        payload,
      );
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });

      notify(
        `تم إدراج ${formatYearMonthAr(res.yearMonth)} على (${res.groupsProcessedCount}) مجموعة: تم تفعيل ${res.activatedStudentsCount} طالب جديد وتحديث نسب المدرسين والسنتر تلقائياً.`,
        'success',
      );
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const canSubmit =
    confirmedWarning &&
    Boolean(targetYearMonth) &&
    (scope === 'ALL' || selectedGroupIds.length > 0) &&
    !bulkMutation.isPending;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="إدراج شهر سابق للمجموعات (جماعي)"
      description="تفعيل شهر سابق (مثل شهر 11 لطلاب مسجلين من شهر 12) على كل المجموعات النشطة أو مجموعات محددة دفعة واحدة"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          bulkMutation.mutate();
        }}
        className="space-y-4"
      >
        <div
          role="alert"
          className="rounded-xl border-2 border-amber-500/60 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-950 dark:text-amber-200 space-y-2"
        >
          <div className="flex items-center gap-2 font-black text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>تحذير مالي هام جداً — اقرأ قبل التأكيد:</span>
          </div>
          <ul className="list-disc pr-5 space-y-1 font-medium">
            <li>
              المجموعات تعمل <strong>تلقائياً</strong> في الشهور العادية؛ هذا الزر مخصص فقط لإدراج{' '}
              <strong>شهر سابق</strong> على طلاب تم تسجيلهم بتاريخ أحدث (مثل إدراج شهر 11 لطلاب
              سُجلوا في شهر 12).
            </li>
            <li>
              سيقوم النظام بإنزال <strong>الاشتراك الشهري المتفق عليه</strong> لكل طالب نشط في
              المجموعات المختارة لشهر <strong>{formatYearMonthAr(targetYearMonth)}</strong> فقط
              (ويتخطى تلقائياً أي طالب لديه مستحق مسجل مسبقاً في هذا الشهر).
            </li>
            <li>
              سيتم تحديث <strong>مستحقات الطلاب</strong> و<strong>حصة المدرسين</strong> و
              <strong>مستحقات السنتر</strong> وتقارير المتأخرات لهذا الشهر تلقائياً دون تغيير تواريخ
              الاشتراك الأصلية أو التأثير على الشهور الأخرى.
            </li>
            <li>
              يُمنع التنفيذ على أي شهر <strong>مغلق مالياً</strong>، وبعد أن يدفع أي طالب مبلغاً في
              هذا الشهر لا يمكن التراجع عنه.
            </li>
          </ul>
        </div>

        <MonthPicker
          label="الشهر السابق المراد إدراجه"
          value={targetYearMonth}
          onChange={setTargetYearMonth}
          className="w-full"
        />

        <div className="space-y-2">
          <label className="block text-sm font-semibold text-foreground">نطاق المجموعات</label>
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
              <div className="text-sm">كل المجموعات النشطة بالسنتر</div>
              <div className="text-[11px] opacity-80">
                تنفيذ جماعي فوري على جميع المجموعات النشطة بضغطة واحدة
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
              <div className="text-sm">اختيار مجموعات معينة</div>
              <div className="text-[11px] opacity-80">
                تحديد مجموعة أو أكثر يدوياً من القائمة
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
                  value={groupSearch}
                  onChange={(e) => setGroupSearch(e.target.value)}
                  placeholder="ابحث باسم المجموعة أو الكود أو الصف..."
                  className="h-9 w-full rounded-lg border border-input bg-card pr-8 pl-3 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedGroupIds(filteredGroups.map((g) => g.id))}
                >
                  تحديد الكل ({filteredGroups.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedGroupIds([])}
                >
                  مسح
                </Button>
              </div>
            </div>

            <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
              {isLoadingGroups ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  جاري تحميل المجموعات...
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  لا توجد مجموعات مطابقة للبحث
                </div>
              ) : (
                filteredGroups.map((g) => {
                  const checked = selectedGroupIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => toggleGroup(g.id)}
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
                          <div className="font-bold">{g.name}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {g.groupCode ?? g.code ?? ''}
                            {g.gradeLevel ? ` • ${g.gradeLevel}` : ''}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        <Textarea
          label="سبب الإدراج (اختياري)"
          placeholder="مثال: إدراج متأخرات شهر نوفمبر لكل مجموعات السنتر"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs font-bold text-foreground">
          <input
            type="checkbox"
            checked={confirmedWarning}
            onChange={(e) => setConfirmedWarning(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-input accent-amber-600"
          />
          <span>
            أفهم تأثير هذا الإجراء وأؤكد إدراج مستحقات{' '}
            <strong>{formatYearMonthAr(targetYearMonth)}</strong> على{' '}
            {scope === 'ALL'
              ? 'كل المجموعات النشطة'
              : `(${selectedGroupIds.length}) مجموعة محددة`}{' '}
            وتحديث حسابات المدرسين والسنتر.
          </span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button
            type="submit"
            disabled={!canSubmit}
            isLoading={bulkMutation.isPending}
            className="gap-1.5"
          >
            <CalendarPlus className="h-4 w-4" />
            تأكيد إدراج {formatYearMonthAr(targetYearMonth)}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
