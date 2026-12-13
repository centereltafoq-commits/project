import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Input, Modal, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatDateAr } from '@/lib/formatters';

export interface ReversePaymentTarget {
  studentName: string;
  studentCode?: string;
  groupName?: string;
  payments: Array<{
    paymentId: string;
    receiptNumber: string;
    amount: number;
    paymentDate: string;
  }>;
}

interface ReversePaymentConfirmModalProps {
  target: ReversePaymentTarget | null;
  onClose: () => void;
  onReversed?: () => void;
}

export function ReversePaymentConfirmModal({
  target,
  onClose,
  onReversed,
}: ReversePaymentConfirmModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [selectedPaymentId, setSelectedPaymentId] = React.useState('');
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    if (target && target.payments.length > 0) {
      setSelectedPaymentId(target.payments[0]!.paymentId);
      setReason('');
    } else {
      setSelectedPaymentId('');
      setReason('');
    }
  }, [target]);

  const activePayment = React.useMemo(
    () => target?.payments.find((p) => p.paymentId === selectedPaymentId) ?? target?.payments[0] ?? null,
    [target, selectedPaymentId],
  );

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!activePayment) throw new Error('لم يتم تحديد إيصال للتراجع عنه');
      const res = await apiClient.delete(`/finance/payments/${activePayment.paymentId}`, {
        data: { reason: reason.trim() || undefined },
      });
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['student-payment-dues-preview'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      notify(res?.message || 'تم التراجع عن عملية الدفع وتحديث الحسابات بنجاح', 'success');
      onReversed?.();
      onClose();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="تأكيد التراجع عن عملية الدفع"
      description="سيتم إلغاء الإيصال وإعادة المبلغ لرصيد الطالب المتبقي وإعادة احتساب أنصبة المدرس والسنتر والتقارير تلقائياً"
    >
      {target && activePayment && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-900 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div className="space-y-1">
              <div className="font-extrabold">
                الطالب: {target.studentName}
                {target.studentCode ? ` (${target.studentCode})` : ''}
              </div>
              {target.groupName && (
                <div>
                  المجموعة: <strong>{target.groupName}</strong>
                </div>
              )}
              <div>
                سيتم تسجيل قيد عكسي اليوم للإيصال{' '}
                <strong className="font-mono">{activePayment.receiptNumber}</strong> بقيمة{' '}
                <strong>{formatCurrency(activePayment.amount)}</strong> بتاريخ{' '}
                <strong>{formatDateAr(activePayment.paymentDate)}</strong>، وتظل الحركة الأصلية ظاهرة في تاريخها. العكس يشمل كامل الإيصال وتوزيعاته.
              </div>
            </div>
          </div>

          {target.payments.length > 1 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-foreground">
                هذا الطالب لديه أكثر من إيصال في هذا الشهر — اختر الإيصال المراد التراجع عنه:
              </label>
              <div className="space-y-1.5">
                {target.payments.map((p) => {
                  const checked = p.paymentId === activePayment.paymentId;
                  return (
                    <label
                      key={p.paymentId}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors ${
                        checked
                          ? 'border-rose-500 bg-rose-500/10 text-foreground'
                          : 'border-border bg-card hover:border-rose-400/50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="reversePaymentChoice"
                          checked={checked}
                          onChange={() => setSelectedPaymentId(p.paymentId)}
                          className="h-3.5 w-3.5 accent-rose-600"
                        />
                        <span className="font-mono font-bold text-primary">{p.receiptNumber}</span>
                        <span className="text-muted-foreground">({formatDateAr(p.paymentDate)})</span>
                      </div>
                      <strong className="font-extrabold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(p.amount)}
                      </strong>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <Input
            label="سبب التراجع (اختياري)"
            placeholder="مثال: تسجيل بالخطأ، تعديل المبلغ..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              إلغاء
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={reverseMutation.isPending}
              onClick={() => reverseMutation.mutate()}
              className="gap-1.5"
            >
              <RotateCcw className="h-4 w-4" />
              تأكيد التراجع عن الدفع
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
