import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { Badge, Button, Modal, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';

export interface DeleteStudentTarget {
  id: string;
  studentCode: string;
  fullName: string;
}

interface StudentDeleteCheckResponse {
  studentId: string;
  studentCode: string;
  fullName: string;
  hasOutstandingDues: boolean;
  totalRemaining: number;
  unpaidMonthsCount: number;
  unpaidMonths: Array<{
    yearMonth: string;
    totalDue: number;
    totalPaid: number;
    remaining: number;
    isClosed: boolean;
    groups: Array<{
      groupId: string;
      groupName: string;
      totalDue: number;
      totalPaid: number;
      remaining: number;
    }>;
  }>;
  enrollmentsCount: number;
  paymentsCount: number;
  totalPaidAllTime: number;
}

interface DeleteStudentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  student: DeleteStudentTarget | null;
  onDeleted?: () => void;
}

export function DeleteStudentModal({
  open,
  onOpenChange,
  student,
  onDeleted,
}: DeleteStudentModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [waiveConfirmed, setWaiveConfirmed] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setWaiveConfirmed(false);
    }
  }, [open, student?.id]);

  const {
    data: check,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<StudentDeleteCheckResponse>({
    queryKey: ['student-delete-check', student?.id],
    enabled: open && Boolean(student?.id),
    retry: 1,
    queryFn: async () => (await apiClient.get(`/students/${student!.id}/delete-check`)).data,
  });

  const deleteMutation = useMutation({
    mutationFn: async (waiveDues: boolean) => {
      if (!student) return;
      const res = await apiClient.delete(`/students/${student.id}`, {
        params: waiveDues ? { waiveDues: 'true' } : undefined,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['group-detail'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['attendance-sessions'] });
      queryClient.invalidateQueries({ queryKey: ['reports-filter-options'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify(
        check?.hasOutstandingDues
          ? `تم التغاضي عن المستحقات وحذف الطالب (${student?.fullName ?? ''}) نهائياً من النظام`
          : `تم حذف الطالب (${student?.fullName ?? ''}) نهائياً من النظام`,
        'success',
      );
      onOpenChange(false);
      onDeleted?.();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!student) return null;

  const hasDues = Boolean(check?.hasOutstandingDues);
  const canConfirmDelete = !isLoading && (!hasDues || waiveConfirmed);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`حذف الطالب نهائياً: ${student.fullName}`}
      description={`كود الطالب: ${student.studentCode}`}
    >
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span>جاري فحص المستحقات والبيانات المرتبطة بالطالب...</span>
        </div>
      ) : isError || !check ? (
        <div className="space-y-4 py-4">
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300"
          >
            <p className="font-bold">تعذر فحص مستحقات الطالب حالياً</p>
            <p className="mt-1 text-xs">
              {error ? extractErrorMessage(error) : 'تأكد من تشغيل أحدث نسخة من سيرفر الـ API.'}
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              إغلاق
            </Button>
            <Button variant="primary" onClick={() => refetch()}>
              إعادة المحاولة
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {hasDues ? (
            <div
              role="alert"
              className="space-y-3 rounded-xl border-2 border-rose-500/50 bg-rose-500/10 p-4"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
                  <AlertOctagon className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-black text-rose-700 dark:text-rose-300">
                      تنبيه: الطالب عليه مستحقات مالية لم تُسدد!
                    </h4>
                    <Badge variant="danger">
                      متبقي {formatCurrency(check.totalRemaining)}
                    </Badge>
                  </div>
                  <p className="text-xs leading-relaxed text-rose-900/90 dark:text-rose-200">
                    هذا الطالب عليه مستحقات متأخرة عن <strong>{check.unpaidMonthsCount}</strong> شهر
                    بإجمالي <strong>{formatCurrency(check.totalRemaining)}</strong>. حذفه نهائياً
                    سيزيله من النظام بالكامل مع التغاضي عن هذه المستحقات ومسح سجلاته.
                  </p>
                </div>
              </div>

              <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-rose-500/25 bg-card/90 p-3">
                <p className="text-[11px] font-bold text-muted-foreground">
                  تفاصيل المستحقات المتأخرة على الطالب:
                </p>
                {check.unpaidMonths.map((month) => (
                  <div
                    key={month.yearMonth}
                    className="rounded-lg border border-border/80 bg-muted/20 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-foreground">
                        {formatYearMonthAr(month.yearMonth)}{' '}
                        <span className="font-mono text-[10px] text-muted-foreground">
                          ({month.yearMonth})
                        </span>
                      </span>
                      <span className="font-black text-rose-600 dark:text-rose-400">
                        متبقي: {formatCurrency(month.remaining)}
                      </span>
                    </div>
                    {month.groups.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {month.groups.map((grp) => (
                          <span
                            key={grp.groupId}
                            className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:text-rose-300"
                          >
                            {grp.groupName}: {formatCurrency(grp.remaining)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-rose-500/40 bg-card p-3">
                <input
                  type="checkbox"
                  checked={waiveConfirmed}
                  onChange={(e) => setWaiveConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-input accent-rose-600"
                />
                <span className="text-xs font-bold leading-relaxed text-foreground">
                  أؤكد التغاضي عن المستحقات المتأخرة ({formatCurrency(check.totalRemaining)}) وحذف
                  الطالب ({student.fullName}) نهائياً من النظام بكل اشتراكاته وسجلاته.
                </span>
              </label>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4">
              <div className="flex items-start gap-2.5 text-xs">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-foreground">
                    لا توجد أي مستحقات مالية متأخرة على الطالب
                  </p>
                  <p className="text-muted-foreground">
                    سيتم حذف الطالب نهائياً من النظام وإزالة اشتراكاته ({check.enrollmentsCount})
                    وسجلاته المرتبطة بشكل كامل.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              تحذير: عملية الحذف النهائي لا يمكن التراجع عنها وتزيل ملف الطالب نهائياً من النظام.
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="outline"
              disabled={deleteMutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={!canConfirmDelete}
              isLoading={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(hasDues)}
              className="gap-1.5 font-bold"
            >
              <Trash2 className="h-4 w-4" />
              {hasDues ? 'التغاضي عن المستحقات والحذف النهائي' : 'تأكيد الحذف النهائي'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
