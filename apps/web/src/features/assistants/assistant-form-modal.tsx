import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AssistantCalculationMethod } from '@edu-center/shared';
import { Button, Input, Modal, Select, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import {
  ASSISTANT_CALC_METHOD_OPTIONS,
  ASSISTANT_STATUS_OPTIONS,
  AssistantRow,
} from './assistants.types';

interface AssistantFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistant?: AssistantRow | null;
}

export function AssistantFormModal({
  open,
  onOpenChange,
  assistant,
}: AssistantFormModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const isEdit = Boolean(assistant);

  const [form, setForm] = React.useState({
    assistantCode: '',
    fullName: '',
    phone: '',
    calculationMethod: AssistantCalculationMethod.FIXED_PER_SESSION,
    rateValue: '0',
    customFormulaNote: '',
    status: 'ACTIVE' as 'ACTIVE' | 'INACTIVE',
  });

  React.useEffect(() => {
    if (assistant) {
      setForm({
        assistantCode: assistant.assistantCode,
        fullName: assistant.fullName,
        phone: assistant.phone,
        calculationMethod: assistant.calculationMethod,
        rateValue: String(assistant.rateValue ?? '0'),
        customFormulaNote: assistant.customFormulaNote ?? '',
        status: assistant.status,
      });
    } else {
      setForm({
        assistantCode: '',
        fullName: '',
        phone: '',
        calculationMethod: AssistantCalculationMethod.FIXED_PER_SESSION,
        rateValue: '0',
        customFormulaNote: '',
        status: 'ACTIVE',
      });
    }
  }, [assistant, open]);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        fullName: form.fullName,
        phone: form.phone,
        calculationMethod: form.calculationMethod,
        rateValue: Number(form.rateValue || 0),
        customFormulaNote: form.customFormulaNote.trim() || null,
        status: form.status,
      };
      if (isEdit && assistant) {
        return apiClient.patch(`/assistants/${assistant.id}`, payload);
      }
      return apiClient.post('/assistants', {
        ...payload,
        assistantCode: form.assistantCode.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['assistants'] });
      if (assistant) {
        queryClient.invalidateQueries({ queryKey: ['assistant-profile', assistant.id] });
      }
      notify(isEdit ? 'تم تحديث بيانات المساعد' : 'تم تسجيل المساعد بنجاح', 'success');
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const isPercent =
    form.calculationMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? 'تعديل بيانات المساعد' : 'إضافة مساعد جديد'}
      description="حدد بيانات المساعد وطريقة احتساب مستحقاته الشهرية بدقة"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const numRate = Number(form.rateValue || 0);
          if (!Number.isFinite(numRate) || numRate < 0) {
            notify('قيمة النسبة أو المبلغ يجب أن تكون رقماً غير سالب', 'error');
            return;
          }
          if (isPercent && numRate > 100) {
            notify('نسبة عمولة المساعد لا يمكن أن تتجاوز 100%', 'error');
            return;
          }
          mutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="الاسم الكامل للمساعد"
            required
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          />
          <Input
            label="كود المساعد (اختياري - يولّد تلقائياً)"
            disabled={isEdit}
            value={form.assistantCode}
            onChange={(e) => setForm({ ...form, assistantCode: e.target.value })}
            placeholder="AST-XXXX"
          />
          <Input
            label="رقم الهاتف"
            required
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <Select
            searchable
            label="حالة العمل"
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value as 'ACTIVE' | 'INACTIVE' })}
            options={ASSISTANT_STATUS_OPTIONS}
          />
          <Select
            searchable
            label="طريقة احتساب المستحقات الافتراضية"
            required
            value={form.calculationMethod}
            onChange={(e) =>
              setForm({
                ...form,
                calculationMethod: e.target.value as AssistantCalculationMethod,
              })
            }
            options={ASSISTANT_CALC_METHOD_OPTIONS}
          />
          <Input
            label={isPercent ? 'النسبة المئوية (%)' : 'القيمة المالية (ج.م)'}
            type="number"
            step="0.01"
            min={0}
            max={isPercent ? 100 : undefined}
            required
            value={form.rateValue}
            onChange={(e) => setForm({ ...form, rateValue: e.target.value })}
          />
        </div>
        {form.calculationMethod === AssistantCalculationMethod.DYNAMIC_MONTHLY && (
          <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs text-muted-foreground">
            لا يُضاف راتب تلقائي عند فتح أي شهر جديد؛ يمكنك تحديد راتب كل شهر على حدة من شاشة الحسابات ← مستحقات وصرفيات المساعدين ← «تحديد راتب الشهر»، ولا يُخصم من صافي ربح السنتر إلا عند الصرف الفعلي.
          </p>
        )}
        {form.calculationMethod === AssistantCalculationMethod.FIXED_PER_STUDENT && (
          <p className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
            يُحتسب تلقائياً بضرب القيمة في عدد الطلاب النشطين داخل مجموعات المساعد — وفي حال عدم ربط المساعد بمجموعات محددة، يُحتسب على إجمالي الطلاب/الاشتراكات النشطة على مستوى السنتر بالكامل بدون الحاجة لربط مجموعات.
          </p>
        )}
        {form.calculationMethod === AssistantCalculationMethod.PER_PAID_STUDENT && (
          <p className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
            يُحتسب تلقائياً بضرب القيمة في عدد الطلاب المسدّدين داخل مجموعات المساعد — وفي حال عدم ربط المساعد بمجموعات محددة، يُحتسب على إجمالي الاشتراكات المسدّدة على مستوى السنتر بالكامل بدون الحاجة لربط مجموعات.
          </p>
        )}
        {form.calculationMethod === AssistantCalculationMethod.PER_ATTENDING_STUDENT && (
          <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-muted-foreground">
            يُحتسب بضرب القيمة في سجلات الحضور الفعلية (حاضر) داخل مجموعات المساعد — أو على مستوى السنتر بالكامل في حال عدم ربطه بمجموعات محددة.
          </p>
        )}
        <Textarea
          label="شرح الاتفاق المالي / ملاحظات الاحتساب"
          value={form.customFormulaNote}
          onChange={(e) => setForm({ ...form, customFormulaNote: e.target.value })}
          placeholder="وضّح تفاصيل الاتفاق المالي في حال اختيار اتفاق مخصص..."
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="submit" isLoading={mutation.isPending}>
            {isEdit ? 'حفظ التعديلات' : 'حفظ المساعد'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
