import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PencilLine } from 'lucide-react';
import { Button, Input, Modal, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';
import { AssistantMonthlyRecordRow } from '../finance.types';

interface OverrideAssistantDueModalProps {
  record: AssistantMonthlyRecordRow | null;
  onClose: () => void;
}

export function OverrideAssistantDueModal({
  record,
  onClose,
}: OverrideAssistantDueModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [amount, setAmount] = React.useState('');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (record) {
      setAmount(String(record.totalDues));
      setNotes('');
    }
  }, [record]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!record) return null;
      return apiClient.patch('/finance/assistant-month-due', {
        assistantId: record.assistantId,
        yearMonth: record.yearMonth,
        amount: Number(amount),
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify('تم تحديد راتب/مستحق الشهر للمساعد بنجاح', 'success');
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
    numericAmount < record.totalPaidOut;
  const monthAr = formatYearMonthAr(record.yearMonth);

  return (
    <Modal
      open={Boolean(record)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="md"
      title={`تحديد راتب/مستحق شهر ${monthAr}`}
      description={`${record.assistantName} (${record.assistantCode})`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (isInvalid) {
            notify(
              `يجب أن يكون المبلغ رقماً صحيحاً لا يقل عن المنصرف فعلياً (${formatCurrency(record.totalPaidOut)})`,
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
              {formatCurrency(record.totalDues)}
            </strong>
          </div>
          <div>
            <span className="text-muted-foreground block">تم صرفه فعلياً</span>
            <strong className="text-sm font-black text-emerald-600 dark:text-emerald-400">
              {formatCurrency(record.totalPaidOut)}
            </strong>
          </div>
        </div>

        <Input
          label="قيمة الراتب / المستحق لهذا الشهر (ج.م)"
          type="number"
          step="0.01"
          min={record.totalPaidOut}
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />

        <Textarea
          label="ملاحظة / سبب التحديد (اختياري)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="مثال: راتب شهر نوفمبر + مكافأة إضافية"
        />

        <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          يُطبَّق هذا المبلغ على شهر <strong className="text-foreground">{monthAr}</strong> فقط، ولن يُخصم من صافي ربح السنتر إلا بعد تسجيل <strong className="text-foreground">«صرف دفعة»</strong> فعلياً.
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="submit" isLoading={mutation.isPending} disabled={isInvalid} className="gap-1.5">
            <PencilLine className="h-4 w-4" />
            حفظ راتب الشهر
          </Button>
        </div>
      </form>
    </Modal>
  );
}
