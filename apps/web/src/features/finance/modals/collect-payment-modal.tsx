import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { GroupRevenueSplitMethod, PaymentMethod } from '@edu-center/shared';
import {
  Button,
  DatePicker,
  Input,
  Modal,
  MonthPicker,
  Select,
  Textarea,
  useToast,
} from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import {
  formatCurrency,
  formatDateAr,
  formatYearMonthAr,
  getTodayIsoDate,
} from '@/lib/formatters';
import {
  FinanceLookups,
  PAYMENT_METHOD_OPTIONS,
  PaymentRow,
  StudentMonthlyRecordRow,
} from '../finance.types';

export interface PresetStudentPaymentTarget {
  id: string;
  fullName: string;
  studentCode: string;
  remainingBalance?: number;
  groupId?: string;
  groupName?: string;
}

interface CollectPaymentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  yearMonth: string;
  presetRecord?: StudentMonthlyRecordRow | null;
  presetStudent?: PresetStudentPaymentTarget | null;
  lookups?: FinanceLookups;
  onReceiptCreated: (receipt: PaymentRow) => void;
}

interface GroupPolicyPreviewSource {
  monthlyPrice?: string | number | null;
  revenueSplitMethod?: string | null;
  teacherSharePerStudent?: string | number | null;
  centerSharePerStudent?: string | number | null;
  teacherPercentage?: string | number | null;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function computePaymentSplitPreview(
  rawAmount: number,
  policy: GroupPolicyPreviewSource | null | undefined,
): { teacherAmount: number; centerAmount: number; isPerSession: boolean } | null {
  if (!policy) return null;
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? round2(rawAmount) : 0;
  const method = policy.revenueSplitMethod || GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO;

  if (method === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
    return { teacherAmount: 0, centerAmount: 0, isPerSession: true };
  }

  if (method === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
    const pct = Math.min(100, Math.max(0, Number(policy.teacherPercentage ?? 0)));
    const teacherAmount = round2((amount * pct) / 100);
    const centerAmount = round2(amount - teacherAmount);
    return { teacherAmount, centerAmount, isPerSession: false };
  }

  const teacherShare = Math.max(0, Number(policy.teacherSharePerStudent ?? 0));
  const centerShare = Math.max(0, Number(policy.centerSharePerStudent ?? 0));
  const monthlyPrice = Math.max(0, Number(policy.monthlyPrice ?? 0));
  const sharesSum = round2(teacherShare + centerShare);
  const denominator = monthlyPrice > 0 ? monthlyPrice : sharesSum;

  if (denominator <= 0) {
    return { teacherAmount: 0, centerAmount: amount, isPerSession: false };
  }

  const teacherAmount = Math.min(amount, round2((amount * teacherShare) / denominator));
  const centerAmount = round2(Math.max(0, amount - teacherAmount));
  return { teacherAmount, centerAmount, isPerSession: false };
}

export function CollectPaymentModal({
  open,
  onOpenChange,
  yearMonth,
  presetRecord = null,
  presetStudent = null,
  lookups,
  onReceiptCreated,
}: CollectPaymentModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [studentId, setStudentId] = React.useState('');
  const [groupId, setGroupId] = React.useState('');
  const [targetYearMonth, setTargetYearMonth] = React.useState(yearMonth);
  const [amount, setAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<string>(PaymentMethod.CASH);
  const [paymentDate, setPaymentDate] = React.useState(getTodayIsoDate());
  const [receiptNumber, setReceiptNumber] = React.useState('');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    if (presetRecord) {
      setStudentId(presetRecord.studentId);
      setGroupId(presetRecord.groupId);
      setTargetYearMonth(presetRecord.yearMonth || yearMonth);
      setAmount(
        presetRecord.remainingBalance > 0
          ? String(presetRecord.remainingBalance)
          : '',
      );
    } else if (presetStudent) {
      setStudentId(presetStudent.id);
      setGroupId(presetStudent.groupId ?? '');
      setTargetYearMonth(yearMonth);
      setAmount(
        presetStudent.remainingBalance && presetStudent.remainingBalance > 0
          ? String(presetStudent.remainingBalance)
          : '',
      );
    } else {
      setStudentId('');
      setGroupId('');
      setTargetYearMonth(yearMonth);
      setAmount('');
    }
    setPaymentMethod(PaymentMethod.CASH);
    setPaymentDate(getTodayIsoDate());
    setReceiptNumber('');
    setNotes('');
  }, [open, presetRecord, presetStudent, yearMonth]);

  const effectiveRemainingBalance =
    presetRecord?.remainingBalance ?? presetStudent?.remainingBalance;

  const isCrossMonthPayment =
    Boolean(paymentDate) && targetYearMonth !== paymentDate.slice(0, 7);

  const effectiveGroupId = groupId || presetRecord?.groupId || presetStudent?.groupId || '';
  const groupFromLookups = React.useMemo(
    () => (lookups?.groups ?? []).find((g) => g.id === effectiveGroupId) ?? null,
    [lookups?.groups, effectiveGroupId],
  );

  const { data: fetchedGroupDetail } = useQuery<GroupPolicyPreviewSource | null>({
    queryKey: ['group-policy-preview', effectiveGroupId],
    enabled: open && Boolean(effectiveGroupId) && !groupFromLookups,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await apiClient.get(`/groups/${effectiveGroupId}`);
      const g = res.data;
      return {
        monthlyPrice: g?.monthlyPrice,
        revenueSplitMethod: g?.financialPolicy?.revenueSplitMethod ?? g?.revenueSplitMethod,
        teacherSharePerStudent:
          g?.financialPolicy?.teacherSharePerStudent ?? g?.teacherSharePerStudent,
        centerSharePerStudent:
          g?.financialPolicy?.centerSharePerStudent ?? g?.centerSharePerStudent,
        teacherPercentage: g?.financialPolicy?.teacherPercentage ?? g?.teacherPercentage,
      };
    },
  });

  const activeGroupPolicy = groupFromLookups ?? fetchedGroupDetail ?? null;
  const splitPreview = React.useMemo(
    () => computePaymentSplitPreview(Number(amount), activeGroupPolicy),
    [amount, activeGroupPolicy],
  );

  const collectMutation = useMutation({
    mutationFn: async () => {
      const numericAmount = Number(amount);
      const payload = {
        studentId,
        yearMonth: targetYearMonth,
        amount: numericAmount,
        paymentDate,
        paymentMethod,
        receiptNumber: receiptNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        allocations: groupId ? [{ groupId, amount: numericAmount }] : undefined,
      };
      const res = await apiClient.post<PaymentRow>('/finance/payments', payload);
      return res.data;
    },
    onSuccess: (createdReceipt) => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      onOpenChange(false);
      notify('تم تحصيل الدفعة وإصدار الإيصال بنجاح', 'success');
      onReceiptCreated(createdReceipt);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="تسجيل دفعة / إيصال تحصيل طالب"
      description="يدعم التحصيل الكلي أو الجزئي أو تحصيل متأخرات أي شهر سابق مع التوزيع التلقائي أو المحدد"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const numericAmount = Number(amount);
          if (
            effectiveRemainingBalance !== undefined &&
            effectiveRemainingBalance > 0 &&
            numericAmount > effectiveRemainingBalance
          ) {
            notify(
              `المبلغ المدفوع لا يمكن أن يتجاوز الرصيد المتبقي على الطالب (${effectiveRemainingBalance} ج.م)`,
              'error',
            );
            return;
          }
          collectMutation.mutate();
        }}
        className="space-y-4"
      >
        {presetRecord ? (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-sm space-y-1">
            <div className="font-bold text-foreground">
              {presetRecord.studentName} ({presetRecord.studentCode})
            </div>
            <div className="text-xs text-muted-foreground">
              المجموعة: <strong>{presetRecord.groupName}</strong> — الشهر:{' '}
              <strong>{formatYearMonthAr(targetYearMonth)}</strong> — المتبقي الحالي:{' '}
              <strong className="text-rose-600 dark:text-rose-400">
                {formatCurrency(presetRecord.remainingBalance)}
              </strong>
            </div>
          </div>
        ) : presetStudent ? (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-sm space-y-1">
            <div className="font-bold text-foreground">
              {presetStudent.fullName} ({presetStudent.studentCode})
            </div>
            <div className="text-xs text-muted-foreground">
              {presetStudent.groupName ? (
                <>
                  المجموعة: <strong>{presetStudent.groupName}</strong> —{' '}
                </>
              ) : null}
              الشهر المستحق: <strong>{formatYearMonthAr(targetYearMonth)}</strong>
              {presetStudent.remainingBalance !== undefined ? (
                <>
                  {' '}
                  — المتبقي الحالي:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    {formatCurrency(presetStudent.remainingBalance)}
                  </strong>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <Select
              label="الطالب"
              required
              searchable
              searchPlaceholder="ابحث باسم الطالب أو كود الطالب..."
              placeholder="اختر الطالب..."
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              options={(lookups?.students ?? []).map((s) => ({
                value: s.id,
                label: `${s.fullName} (${s.code})`,
              }))}
            />
            <Select
              label="تخصيص لمجموعة محددة (اختياري)"
              searchable
              clearable
              searchPlaceholder="ابحث باسم المجموعة أو الكود..."
              placeholder="توزيع تلقائي على مستحقات الطالب غير المسددة"
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              options={(lookups?.groups ?? []).map((g) => ({
                value: g.id,
                label: `${g.name} (${g.code})`,
              }))}
            />
          </>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <MonthPicker
            label="الشهر المستحق السداد عنه"
            value={targetYearMonth}
            disabled={Boolean(presetRecord)}
            onChange={setTargetYearMonth}
            className="w-full"
          />
          <DatePicker
            label="تاريخ السداد الفعلي (اليوم)"
            value={paymentDate}
            onChange={setPaymentDate}
          />
        </div>

        {isCrossMonthPayment && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-amber-800 dark:text-amber-300">
            سيتم خصم هذه الدفعة من متأخرات شهر{' '}
            <strong>{formatYearMonthAr(targetYearMonth)}</strong>، بينما ستُسجّل حركة النقدية في
            يومية وتقارير تحصيل تاريخ <strong>{formatDateAr(paymentDate)}</strong>.
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="المبلغ المحصّل (ج.م)"
            type="number"
            step="0.01"
            min="0.01"
            required
            placeholder="مثال: 126"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Select
            searchable
            label="وسيلة الدفع"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            options={PAYMENT_METHOD_OPTIONS}
          />
        </div>

        {splitPreview && (
          <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2.5">
            {splitPreview.isPerSession ? (
              <div className="text-xs font-semibold text-foreground">
                توزيع المجموعة بنظام <strong>مبلغ ثابت لكل حصة</strong> (يُحسب نصيب المدرس والسنتر
                وفق الحصص المنفذة في المجموعة).
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="نصيب المدرس (ج.م)"
                  value={formatCurrency(splitPreview.teacherAmount)}
                  readOnly
                  disabled
                />
                <Input
                  label="نصيب السنتر (ج.م)"
                  value={formatCurrency(splitPreview.centerAmount)}
                  readOnly
                  disabled
                />
              </div>
            )}
            <div className="flex items-start gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>
                توزيع نصيب المدرس والسنتر للعرض فقط ولا يمكن تعديله من هنا، لأنه محدد داخل إعدادات
                المجموعة نفسها — لتعديله يرجى تغيير إعدادات المجموعة.
              </span>
            </div>
          </div>
        )}

        <Input
          label="رقم إيصال يدوي (اختياري)"
          placeholder="يُولّد تلقائياً RCP-..."
          value={receiptNumber}
          onChange={(e) => setReceiptNumber(e.target.value)}
        />

        <Textarea
          label="ملاحظات الإيصال"
          placeholder="دفعة تحت الحساب، سداد باقي الشهر..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="submit" variant="success" isLoading={collectMutation.isPending}>
            تأكيد التحصيل وإصدار الإيصال
          </Button>
        </div>
      </form>
    </Modal>
  );
}
