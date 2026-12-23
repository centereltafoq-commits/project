import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CenterRevenueCategory, PaymentMethod } from '@edu-center/shared';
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
import { getTodayIsoDate } from '@/lib/formatters';
import {
  OTHER_REVENUE_CATEGORY_OPTIONS,
  OtherRevenueRow,
  PAYMENT_METHOD_OPTIONS,
} from '../finance.types';

interface OtherRevenueFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  yearMonth: string;
  editing: OtherRevenueRow | null;
}

export function OtherRevenueFormModal({
  open,
  onOpenChange,
  yearMonth,
  editing,
}: OtherRevenueFormModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [form, setForm] = React.useState({
    category: CenterRevenueCategory.NOTEBOOKS as string,
    title: '',
    amount: '',
    revenueDate: getTodayIsoDate(),
    paymentMethod: PaymentMethod.CASH as string,
    notes: '',
  });

  React.useEffect(() => {
    if (!open) return;
    if (editing) {
      setForm({
        category: editing.category,
        title: editing.title,
        amount: String(editing.amount),
        revenueDate: editing.revenueDate,
        paymentMethod: editing.paymentMethod,
        notes: editing.notes || '',
      });
    } else {
      setForm({
        category: CenterRevenueCategory.NOTEBOOKS,
        title: '',
        amount: '',
        revenueDate: getTodayIsoDate(),
        paymentMethod: PaymentMethod.CASH,
        notes: '',
      });
    }
  }, [open, editing]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        category: form.category,
        title: form.title,
        amount: Number(form.amount),
        revenueDate: form.revenueDate,
        yearMonth,
        paymentMethod: form.paymentMethod,
        notes: form.notes || undefined,
      };
      if (editing) {
        return apiClient.patch(`/finance/other-revenues/${editing.id}`, payload);
      }
      return apiClient.post('/finance/other-revenues', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      onOpenChange(false);
      notify(
        editing
          ? 'تم تعديل الإيراد الإضافي بنجاح وتحديث صافي الربح'
          : 'تم تسجيل الإيراد الإضافي وإضافته إلى صافي ربح السنتر بنجاح',
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'تعديل إيراد إضافي للسنتر' : 'تسجيل إيراد إضافي جديد للسنتر'}
      description="يُضاف تلقائياً إلى صافي ربح السنتر وخزينة اليومية (مذكرات، كتب، مراجعات، تصوير، وغيرها)"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="space-y-4"
      >
        <Select
          searchable
          label="تصنيف الإيراد"
          required
          value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value })}
          options={OTHER_REVENUE_CATEGORY_OPTIONS}
        />
        <Input
          label="بيان / عنوان الإيراد"
          required
          placeholder="مثال: بيع مذكرات ثالثة ثانوي — أ/ أحمد"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="المبلغ (ج.م)"
            type="number"
            step="0.01"
            min="0.01"
            required
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
          <Select
            searchable
            label="وسيلة التحصيل"
            value={form.paymentMethod}
            onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
            options={PAYMENT_METHOD_OPTIONS}
          />
        </div>
        <DatePicker
          label="تاريخ الإيراد"
          value={form.revenueDate}
          onChange={(d) => setForm({ ...form, revenueDate: d })}
        />
        <Textarea
          label="ملاحظات إضافية"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="submit" variant="success" isLoading={saveMutation.isPending}>
            {editing ? 'حفظ التعديلات' : 'حفظ وإضافة للربح'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
