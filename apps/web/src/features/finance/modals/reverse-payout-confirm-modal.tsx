import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Input, Modal, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatDateAr } from '@/lib/formatters';

export interface ReversePayoutTarget {
  id: string;
  referenceNumber: string;
  recipientName: string;
  recipientCode?: string;
  groupName?: string | null;
  amount: number;
  payoutDate: string;
}

interface ReversePayoutConfirmModalProps {
  mode: 'teacher' | 'assistant';
  target: ReversePayoutTarget | null;
  onClose: () => void;
  onReversed?: () => void;
}

export function ReversePayoutConfirmModal({
  mode,
  target,
  onClose,
  onReversed,
}: ReversePayoutConfirmModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [reason, setReason] = React.useState('');

  React.useEffect(() => {
    setReason('');
  }, [target]);

  const isTeacher = mode === 'teacher';
  const roleLabel = isTeacher ? 'المدرس' : 'المساعد';
  const endpointBase = isTeacher ? '/finance/teacher-payouts' : '/finance/assistant-payouts';

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!target) throw new Error('لم يتم تحديد إذن صرف للتراجع عنه');
      const res = await apiClient.delete(`${endpointBase}/${target.id}`, {
        data: { reason: reason.trim() || undefined },
      });
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      notify(res?.message || `تم التراجع عن صرف مستحقات ${roleLabel} بنجاح`, 'success');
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
      title={`تأكيد التراجع عن صرف مستحقات ${roleLabel}`}
      description="سيتم تسجيل قيد عكسي اليوم لإذن الصرف وإعادة المبلغ إلى الرصيد المتبقي للصرف وتحديث الخزينة والتقارير وسجل العمليات تلقائياً"
    >
      {target && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-900 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div className="space-y-1">
              <div className="font-extrabold">
                {roleLabel}: {target.recipientName}
                {target.recipientCode ? ` (${target.recipientCode})` : ''}
              </div>
              {target.groupName && (
                <div>
                  المجموعة: <strong>{target.groupName}</strong>
                </div>
              )}
              <div>
                سيتم تسجيل قيد عكسي لإذن الصرف{' '}
                <strong className="font-mono">{target.referenceNumber}</strong> بقيمة{' '}
                <strong>{formatCurrency(target.amount)}</strong> بتاريخ{' '}
                <strong>{formatDateAr(target.payoutDate)}</strong>، وتظل الحركة الأصلية ظاهرة في تاريخها.
              </div>
            </div>
          </div>

          <Input
            label="سبب التراجع (اختياري)"
            placeholder="مثال: صرف مبلغ بالخطأ، تعديل حساب المجموعة..."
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
              تأكيد التراجع عن الصرف
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
