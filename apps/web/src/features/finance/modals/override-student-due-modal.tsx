import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PencilLine } from 'lucide-react';
import { Button, Input, Modal, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';
import { StudentMonthlyRecordRow } from '../finance.types';

interface OverrideStudentDueModalProps {
  record: StudentMonthlyRecordRow | null;
  onClose: () => void;
}

export function OverrideStudentDueModal({
  record,
  onClose,
}: OverrideStudentDueModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [amount, setAmount] = React.useState('');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (record) {
      setAmount(String(record.totalDue));
      setNotes('');
    }
  }, [record]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!record) return null;
      return apiClient.patch('/finance/student-month-due', {
        studentId: record.studentId,
        groupId: record.groupId,
        yearMonth: record.yearMonth,
        amount: Number(amount),
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify('تم تحديث مستحق الشهر للطالب ومزامنة جميع الحسابات بنجاح', 'success');
      onClose();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!record) return null;

  const numericAmount = Number(amount);
  const isInvalid =
    amount.trim() === '' ||
    !Number.isFinite(numericAmount) ||
    numericAmount < 0 ||
    numericAmount < record.totalPaid;
  const monthAr = formatYearMonthAr(record.yearMonth);

  const presets = [
    { label: 'نص الشهر (50%)', value: Math.round((record.totalDue / 2) * 100) / 100 },
    { label: 'ربع الشهر (25%)', value: Math.round((record.totalDue / 4) * 100) / 100 },
    { label: '3/4 الشهر (75%)', value: Math.round(((record.totalDue * 3) / 4) * 100) / 100 },
    { label: 'إعفاء (0 ج.م)', value: 0 },
  ];

  return (
    <Modal
      open={Boolean(record)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="md"
      title={`تعديل مستحق شهر ${monthAr}`}
      description={`${record.studentName} (${record.studentCode}) — ${record.groupName}`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (isInvalid) {
            notify(
              `يجب أن يكون المبلغ رقماً صحيحاً لا يقل عن المسدّد فعلياً (${formatCurrency(record.totalPaid)})`,
              'error',
            );
            return;
          }
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/40 p-3 text-xs">
          <div>
            <span className="text-muted-foreground block">المستحق الحالي للشهر</span>
            <strong className="text-sm font-black text-foreground">
              {formatCurrency(record.totalDue)}
            </strong>
          </div>
          <div>
            <span className="text-muted-foreground block">المسدّد فعلياً</span>
            <strong className="text-sm font-black text-emerald-600 dark:text-emerald-400">
              {formatCurrency(record.totalPaid)}
            </strong>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-bold text-muted-foreground block">
            اختصارات سريعة (مثلاً عند الاشتراك في منتصف الشهر):
          </span>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => {
              const disabled = p.value < record.totalPaid;
              return (
                <Button
                  key={p.label}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setAmount(String(p.value))}
                  className="h-7 px-2.5 text-[11px]"
                >
                  {p.label} ({formatCurrency(p.value)})
                </Button>
              );
            })}
          </div>
        </div>

        <Input
          label="المبلغ المستحق الجديد لهذا الشهر (ج.م)"
          type="number"
          step="0.01"
          min={record.totalPaid}
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />

        <Textarea
          label="السبب / ملاحظة (اختياري)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="مثال: التحق الطالب في منتصف الشهر — تم احتساب نص شهر فقط"
        />

        <p className="rounded-xl border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          يُطبَّق هذا التعديل على شهر <strong className="text-foreground">{monthAr}</strong> فقط، وتعود الشهور التالية تلقائياً لسعر الاشتراك الأصلي، وتتحدث جميع الشاشات ولوحة التحكم والتقارير فوراً.
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="submit" isLoading={mutation.isPending} disabled={isInvalid} className="gap-1.5">
            <PencilLine className="h-4 w-4" />
            حفظ مستحق الشهر
          </Button>
        </div>
      </form>
    </Modal>
  );
}
