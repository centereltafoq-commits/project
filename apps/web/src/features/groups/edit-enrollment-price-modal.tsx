import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { Badge, Button, Input, Modal, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency } from '@/lib/formatters';
import { invalidateGroupFinancialQueries } from './group-query-invalidation';
import { EnrollmentRow, GroupDetailData } from './groups.types';

interface EditEnrollmentPriceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: GroupDetailData;
  enrollment: EnrollmentRow | null;
}

export function EditEnrollmentPriceModal({
  open,
  onOpenChange,
  group,
  enrollment,
}: EditEnrollmentPriceModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [monthlyPrice, setMonthlyPrice] = React.useState('');
  const [sessionsCount, setSessionsCount] = React.useState('');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (open && enrollment) {
      setMonthlyPrice(String(enrollment.agreedMonthlyPrice));
      setSessionsCount(String(enrollment.agreedSessionsCount));
      setNotes(enrollment.notes ?? '');
    }
  }, [open, enrollment]);

  const updatePriceMutation = useMutation({
    mutationFn: async (payload: {
      resetToGroupPricing?: boolean;
      agreedMonthlyPrice?: number;
      agreedSessionsCount?: number;
      notes?: string;
    }) => {
      if (!enrollment) return null;
      return (await apiClient.patch(`/groups/enrollments/${enrollment.id}`, payload)).data;
    },
    onSuccess: (_res, vars) => {
      invalidateGroupFinancialQueries(queryClient, {
        groupId: group.id,
        studentId: enrollment?.studentId,
        includeLookups: true,
      });
      notify(
        vars.resetToGroupPricing
          ? 'تم ضبط سعر الطالب ليتبع السعر الافتراضي للمجموعة بنجاح'
          : 'تم تحديث السعر المتفق عليه للطالب بنجاح',
        'success',
      );
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!enrollment) return null;

  const computedSessionPrice =
    Number(sessionsCount) > 0 ? Number(monthlyPrice || 0) / Number(sessionsCount) : 0;

  const differsFromGroup =
    Math.abs(Number(enrollment.agreedMonthlyPrice) - Number(group.monthlyPrice)) > 0.01 ||
    Number(enrollment.agreedSessionsCount) !== Number(group.monthlySessionsCount) ||
    Boolean(enrollment.hasCustomPricing);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={`تعديل سعر اشتراك: ${enrollment.studentName}`}
      description={`المجموعة: ${group.name} (${group.groupCode})`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const priceVal = Number(monthlyPrice);
          const sessVal = Math.trunc(Number(sessionsCount));
          if (!Number.isFinite(priceVal) || priceVal < 0) {
            notify('يرجى إدخال سعر شهري صحيح', 'error');
            return;
          }
          if (!Number.isInteger(sessVal) || sessVal < 1) {
            notify('عدد الحصص الشهرية يجب أن يكون 1 على الأقل', 'error');
            return;
          }
          updatePriceMutation.mutate({
            agreedMonthlyPrice: priceVal,
            agreedSessionsCount: sessVal,
            notes,
          });
        }}
        className="space-y-4"
      >
        <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-muted-foreground">السعر الافتراضي للمجموعة:</span>
            <span className="font-extrabold text-foreground">
              {formatCurrency(group.monthlyPrice)} ({group.monthlySessionsCount} حصص)
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-muted-foreground">السعر الحالي للطالب:</span>
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-foreground">
                {formatCurrency(enrollment.agreedMonthlyPrice)} ({enrollment.agreedSessionsCount} حصص)
              </span>
              {differsFromGroup && <Badge variant="warning">سعر خاص</Badge>}
            </div>
          </div>
        </div>

        {differsFromGroup && (
          <Button
            type="button"
            variant="outline"
            className="w-full justify-center gap-2 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            isLoading={updatePriceMutation.isPending}
            onClick={() => updatePriceMutation.mutate({ resetToGroupPricing: true })}
          >
            <RefreshCw className="h-4 w-4" />
            ضبط تلقائياً على سعر المجموعة ({formatCurrency(group.monthlyPrice)} •{' '}
            {group.monthlySessionsCount} حصص)
          </Button>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="الاشتراك الشهري المخصص (ج.م)"
            type="number"
            min={0}
            step="0.01"
            required
            value={monthlyPrice}
            onChange={(e) => setMonthlyPrice(e.target.value)}
          />
          <Input
            label="عدد الحصص الشهرية"
            type="number"
            min={1}
            required
            value={sessionsCount}
            onChange={(e) => setSessionsCount(e.target.value)}
          />
        </div>

        <div className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-bold text-primary">
          سعر الحصة الواحدة للطالب: {formatCurrency(computedSessionPrice)}
        </div>

        <Textarea
          label="ملاحظات الاشتراك أو سبب الخصم الخاص"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
        />

        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            تعديل السعر يحفظ مستحقات الشهور السابقة التي تم سدادها بالفعل كما هي دون إضافة أي متأخرات بأثر رجعي.
          </span>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="submit" isLoading={updatePriceMutation.isPending}>
            حفظ السعر
          </Button>
        </div>
      </form>
    </Modal>
  );
}
