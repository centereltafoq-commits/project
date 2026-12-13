import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PaymentMethod } from '@edu-center/shared';
import {
  Button,
  DatePicker,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, getTodayIsoDate } from '@/lib/formatters';
import { PAYMENT_METHOD_OPTIONS } from '../finance.types';

export interface PayoutTargetPreset {
  id: string;
  name: string;
  code: string;
  groupId?: string;
  groupName?: string;
  remainingBalance: number;
}

interface PayoutModalProps {
  mode: 'teacher' | 'assistant';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  yearMonth: string;
  preset: PayoutTargetPreset | null;
  options: Array<{ value: string; label: string; remainingBalance?: number }>;
}

export function PayoutModal({
  mode,
  open,
  onOpenChange,
  yearMonth,
  preset,
  options,
}: PayoutModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [targetId, setTargetId] = React.useState('');
  const [amount, setAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<string>(PaymentMethod.CASH);
  const [payoutDate, setPayoutDate] = React.useState(getTodayIsoDate());
  const [referenceNumber, setReferenceNumber] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);

  const isTeacher = mode === 'teacher';
  const selectedOption = React.useMemo(
    () => options.find((o) => o.value === targetId),
    [options, targetId],
  );
  const effectiveRemaining = preset?.remainingBalance ?? selectedOption?.remainingBalance;

  React.useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (preset) {
      setTargetId(preset.id);
      setAmount(preset.remainingBalance > 0 ? String(preset.remainingBalance) : '');
    } else {
      setTargetId('');
      setAmount('');
    }
    setPaymentMethod(PaymentMethod.CASH);
    setPayoutDate(getTodayIsoDate());
    setReferenceNumber('');
    setNotes('');
  }, [open, preset]);

  const payoutMutation = useMutation({
    mutationFn: async () => {
      const endpoint = isTeacher
        ? '/finance/teacher-payouts'
        : '/finance/assistant-payouts';
      const idKey = isTeacher ? 'teacherId' : 'assistantId';

      const res = await apiClient.post(endpoint, {
        [idKey]: targetId,
        ...(isTeacher && preset?.groupId ? { groupId: preset.groupId } : {}),
        yearMonth,
        amount: Number(amount),
        payoutDate,
        paymentMethod,
        referenceNumber: referenceNumber.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      onOpenChange(false);
      notify(
        isTeacher ? 'تم تسجيل صرفية المدرس بنجاح' : 'تم تسجيل صرفية المساعد بنجاح',
        'success',
      );
    },
    onError: (err) => {
      const msg = extractErrorMessage(err);
      setFormError(msg);
      notify(msg, 'error');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numAmount = Number(amount);
    if (!targetId) {
      const msg = isTeacher ? 'يرجى اختيار المدرس' : 'يرجى اختيار المساعد';
      setFormError(msg);
      notify(msg, 'error');
      return;
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      const msg = 'مبلغ الصرف يجب أن يكون أكبر من صفر';
      setFormError(msg);
      notify(msg, 'error');
      return;
    }
    if (effectiveRemaining !== undefined) {
      if (effectiveRemaining <= 0) {
        const msg = 'لا يوجد رصيد متبقٍ مستحق للصرف في هذا الشهر';
        setFormError(msg);
        notify(msg, 'error');
        return;
      }
      if (numAmount > effectiveRemaining) {
        const msg = `مبلغ الصرف يتجاوز الرصيد المتبقي المستحق (${formatCurrency(effectiveRemaining)})`;
        setFormError(msg);
        notify(msg, 'error');
        return;
      }
    }
    payoutMutation.mutate();
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={isTeacher ? 'صرف دفعة للمدرس' : 'صرف دفعة للمساعد'}
      description="تسجيل صرفية مالية وتحديث الرصيد المتبقي للشهر المحدد تلقائياً"
    >
      <form
        onSubmit={handleSubmit}
        className="space-y-4"
      >
        {formError && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
          >
            {formError}
          </div>
        )}
        {preset ? (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-sm space-y-1">
            <div className="font-bold text-foreground">
              {preset.name} ({preset.code})
            </div>
            {preset.groupName && (
              <div className="text-xs font-semibold text-primary">
                المجموعة: {preset.groupName}
              </div>
            )}
            <div className="text-xs text-muted-foreground">
              الرصيد المتبقي للصرف:{' '}
              <strong className="text-amber-600 dark:text-amber-400">
                {formatCurrency(preset.remainingBalance)}
              </strong>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <Select
              label={isTeacher ? 'المدرس' : 'المساعد'}
              required
              searchable
              searchPlaceholder={isTeacher ? 'ابحث باسم المدرس أو الكود...' : 'ابحث باسم المساعد أو الكود...'}
              placeholder={isTeacher ? 'اختر المدرس...' : 'اختر المساعد...'}
              value={targetId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTargetId(nextId);
                setFormError(null);
                const opt = options.find((o) => o.value === nextId);
                if (opt?.remainingBalance !== undefined) {
                  setAmount(opt.remainingBalance > 0 ? String(opt.remainingBalance) : '');
                }
              }}
              options={options}
            />
            {targetId && selectedOption?.remainingBalance !== undefined && (
              <div className="text-xs text-muted-foreground">
                الرصيد المتبقي للصرف:{' '}
                <strong className="text-amber-600 dark:text-amber-400">
                  {formatCurrency(selectedOption.remainingBalance)}
                </strong>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="مبلغ الصرف (ج.م)"
            type="number"
            step="0.01"
            min="0.01"
            max={effectiveRemaining !== undefined && effectiveRemaining > 0 ? effectiveRemaining : undefined}
            required
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setFormError(null);
            }}
          />
          <Select
            searchable
            label="وسيلة الصرف"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            options={PAYMENT_METHOD_OPTIONS}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DatePicker
            label="تاريخ الصرف"
            value={payoutDate}
            onChange={setPayoutDate}
          />
          <Input
            label="رقم المرجع (اختياري)"
            placeholder={isTeacher ? 'يُولّد تلقائياً TPY-...' : 'يُولّد تلقائياً APY-...'}
            value={referenceNumber}
            onChange={(e) => setReferenceNumber(e.target.value)}
          />
        </div>

        <Textarea
          label="ملاحظات الصرف"
          placeholder="تصفية مستحقات الشهر، دفعة تحت الحساب..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="submit" isLoading={payoutMutation.isPending}>
            تأكيد الصرف
          </Button>
        </div>
      </form>
    </Modal>
  );
}
