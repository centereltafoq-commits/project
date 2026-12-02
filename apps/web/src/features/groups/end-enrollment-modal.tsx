import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarOff, Plus, X } from 'lucide-react';
import { EnrollmentStatus } from '@edu-center/shared';
import { Badge, Button, Modal, MonthPicker, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatYearMonthAr } from '@/lib/formatters';
import { EnrollmentRow } from './groups.types';

interface EndEnrollmentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  enrollment: EnrollmentRow | null;
  groupId: string;
  groupName: string;
  defaultYearMonth: string;
}

export function EndEnrollmentModal({
  open,
  onOpenChange,
  enrollment,
  groupId,
  groupName,
  defaultYearMonth,
}: EndEnrollmentModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [mode, setMode] = React.useState<'END_FROM_MONTH' | 'STOP_SPECIFIC_MONTHS'>(
    'END_FROM_MONTH',
  );
  const [endYearMonth, setEndYearMonth] = React.useState(defaultYearMonth);
  const [monthToAdd, setMonthToAdd] = React.useState(defaultYearMonth);
  const [stoppedMonths, setStoppedMonths] = React.useState<string[]>([defaultYearMonth]);
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setMode('END_FROM_MONTH');
    setEndYearMonth(defaultYearMonth);
    setMonthToAdd(defaultYearMonth);
    setStoppedMonths([defaultYearMonth]);
    setNotes('');
  }, [open, defaultYearMonth, enrollment?.id]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['group-enrollments', groupId] });
    queryClient.invalidateQueries({ queryKey: ['group-detail', groupId] });
    queryClient.invalidateQueries({ queryKey: ['groups'] });
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    queryClient.invalidateQueries({ queryKey: ['student-profile'] });
    queryClient.invalidateQueries({ queryKey: ['report-data'] });
  };

  const endFromMonthMutation = useMutation({
    mutationFn: async () => {
      if (!enrollment) return;
      await apiClient.patch(`/groups/enrollments/${enrollment.id}`, {
        status: EnrollmentStatus.CANCELLED,
        endDate: `${endYearMonth}-01`,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
    },
    onSuccess: () => {
      invalidateAll();
      notify(
        `تم إنهاء اشتراك ${enrollment?.studentName ?? 'الطالب'} بدايةً من ${formatYearMonthAr(endYearMonth)} وتحديث الحسابات`,
        'success',
      );
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const stopMonthsMutation = useMutation({
    mutationFn: async () => {
      if (!enrollment) return;
      await apiClient.post(`/finance/groups/${groupId}/stop-months`, {
        studentId: enrollment.studentId,
        yearMonths: stoppedMonths,
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: () => {
      invalidateAll();
      notify(
        `تم إيقاف مستحقات (${stoppedMonths.length}) شهر للطالب ${enrollment?.studentName ?? ''} مع بقاء اشتراكه نشطاً`,
        'success',
      );
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!enrollment) return null;

  const isPending = endFromMonthMutation.isPending || stopMonthsMutation.isPending;

  const handleAddMonth = () => {
    if (!monthToAdd) return;
    setStoppedMonths((prev) =>
      prev.includes(monthToAdd) ? prev : [...prev, monthToAdd].sort(),
    );
  };

  const handleRemoveMonth = (ym: string) => {
    setStoppedMonths((prev) => prev.filter((m) => m !== ym));
  };

  const canSubmit =
    !isPending &&
    (mode === 'END_FROM_MONTH' ? Boolean(endYearMonth) : stoppedMonths.length > 0);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`إنهاء أو إيقاف شهور: ${enrollment.studentName}`}
      description={`المجموعة: ${groupName} (${enrollment.studentCode})`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          if (mode === 'END_FROM_MONTH') {
            endFromMonthMutation.mutate();
          } else {
            stopMonthsMutation.mutate();
          }
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setMode('END_FROM_MONTH')}
            className={`rounded-xl border p-3 text-right transition-all ${
              mode === 'END_FROM_MONTH'
                ? 'border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold'
                : 'border-border bg-card text-foreground hover:bg-accent/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-sm">
              <Ban className="h-4 w-4 shrink-0" />
              إنهاء الاشتراك بدايةً من شهر
            </div>
            <div className="mt-0.5 text-[11px] opacity-80">
              الطالب مشي نهائياً من المجموعة بداية من الشهر المختار
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode('STOP_SPECIFIC_MONTHS')}
            className={`rounded-xl border p-3 text-right transition-all ${
              mode === 'STOP_SPECIFIC_MONTHS'
                ? 'border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-bold'
                : 'border-border bg-card text-foreground hover:bg-accent/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-sm">
              <CalendarOff className="h-4 w-4 shrink-0" />
              إيقاف شهور محددة فقط
            </div>
            <div className="mt-0.5 text-[11px] opacity-80">
              إعفاء شهر أو أكثر مع بقاء الطالب مشتركاً في باقي الشهور
            </div>
          </button>
        </div>

        {mode === 'END_FROM_MONTH' ? (
          <div className="space-y-3">
            <MonthPicker
              label="إنهاء الاشتراك بدايةً من شهر"
              value={endYearMonth}
              onChange={setEndYearMonth}
              className="w-full"
            />
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-900 dark:text-rose-200">
              الشهور السابقة على <strong>{formatYearMonthAr(endYearMonth)}</strong> تظل محفوظة
              بحسابها كما هي، وابتداءً من <strong>{formatYearMonthAr(endYearMonth)}</strong> والشهور
              التالية لن تُحسب أي مستحقات على الطالب.
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[200px]">
                <MonthPicker
                  label="اختر الشهر المراد إيقافه"
                  value={monthToAdd}
                  onChange={setMonthToAdd}
                  className="w-full"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleAddMonth}
                className="h-10 gap-1"
              >
                <Plus className="h-4 w-4" />
                إضافة الشهر
              </Button>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                الشهور المحددة للإيقاف ({stoppedMonths.length}):
              </span>
              {stoppedMonths.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  لم يتم تحديد أي شهر بعد — اختر شهراً واضغط «إضافة الشهر».
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {stoppedMonths.map((ym) => (
                    <Badge key={ym} variant="warning" className="gap-1.5 py-1 px-2.5 text-xs">
                      <span>{formatYearMonthAr(ym)}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveMonth(ym)}
                        className="rounded-full hover:bg-black/10 p-0.5"
                        title="إزالة"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
              سيتم تصفير مستحقات الطالب في الشهور المحددة فقط وتحديث حصة المدرس والسنتر تلقائياً،
              مع بقاء اشتراكه نشطاً في باقي الشهور (يُمنع إيقاف أي شهر تم السداد فيه بالفعل أو
              إغلاقه مالياً).
            </div>
          </div>
        )}

        <Textarea
          label="سبب الإنهاء أو الإيقاف (اختياري)"
          placeholder="مثال: الطالب مسافر خلال شهر يناير / انتقل لمجموعة أخرى..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button
            type="submit"
            variant={mode === 'END_FROM_MONTH' ? 'danger' : 'primary'}
            disabled={!canSubmit}
            isLoading={isPending}
          >
            {mode === 'END_FROM_MONTH'
              ? `تأكيد الإنهاء من ${formatYearMonthAr(endYearMonth)}`
              : `تأكيد إيقاف (${stoppedMonths.length}) شهر`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
