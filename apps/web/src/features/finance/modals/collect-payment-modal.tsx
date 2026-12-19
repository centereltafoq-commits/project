import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCircle2, Loader2, Lock } from 'lucide-react';
import {
  PartialPaymentSplitPriority,
  PaymentMethod,
} from '@edu-center/shared';
import { useCenterSettings } from '@/features/settings/center-settings-context';
import {
  computePaymentSplitPreview,
  GroupPolicyPreviewSource,
} from '../utils/payment-split.util';
import {
  Badge,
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
  getCurrentYearMonth,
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

interface StudentDuesPreviewResponse {
  yearMonth: string;
  monthTotals: {
    totalDue: number;
    totalPaid: number;
    remaining: number;
  };
  monthlyBreakdown: Array<{
    groupId: string;
    groupName: string;
    totalDue: number;
    totalPaid: number;
    allocatedTeacherAmount?: number;
    remaining: number;
    effectiveMonthPolicy?: GroupPolicyPreviewSource;
  }>;
  monthsOverview?: Array<{
    yearMonth: string;
    paymentStatus: string;
    totalDue: number;
    totalPaid: number;
    remaining: number;
  }>;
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
  const { settings } = useCenterSettings();
  const partialSplitPriority =
    settings?.partialPaymentSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST
      ? PartialPaymentSplitPriority.TEACHER_FIRST
      : PartialPaymentSplitPriority.CENTER_FIRST;

  const [studentId, setStudentId] = React.useState('');
  const [groupId, setGroupId] = React.useState('');
  const [targetYearMonth, setTargetYearMonth] = React.useState(yearMonth);
  const [amount, setAmount] = React.useState('');
  const [paymentMethod, setPaymentMethod] = React.useState<string>(PaymentMethod.CASH);
  const [paymentDate, setPaymentDate] = React.useState(getTodayIsoDate());
  const [receiptNumber, setReceiptNumber] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [sendWhatsapp, setSendWhatsapp] = React.useState<boolean | undefined>(undefined);
  const userEditedAmountRef = React.useRef(false);

  const { data: waSettings } = useQuery<{
    enabled?: boolean;
    provider?: string;
    autoNotifyPayment?: boolean;
    allowOperatorOverride?: boolean;
  } | null>({
    queryKey: ['whatsapp-settings'],
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => {
      try {
        return (await apiClient.get('/whatsapp/settings')).data ?? null;
      } catch {
        return null;
      }
    },
  });
  const canToggleWhatsappPayment =
    Boolean(waSettings?.enabled) &&
    waSettings?.provider === 'BAILEYS' &&
    waSettings?.allowOperatorOverride !== false;
  const effectiveSendWhatsapp =
    sendWhatsapp !== undefined ? sendWhatsapp : Boolean(waSettings?.autoNotifyPayment);

  React.useEffect(() => {
    if (!open) return;
    userEditedAmountRef.current = false;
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
    setSendWhatsapp(undefined);
  }, [open, presetRecord, presetStudent, yearMonth]);

  const { data: liveDues, isFetching: isFetchingDues } = useQuery<StudentDuesPreviewResponse | null>({
    queryKey: ['student-payment-dues-preview', studentId, targetYearMonth],
    enabled: open && Boolean(studentId) && Boolean(targetYearMonth),
    staleTime: 15_000,
    queryFn: async () => {
      try {
        const res = await apiClient.get<StudentDuesPreviewResponse>(
          `/students/${studentId}/profile`,
          { params: { yearMonth: targetYearMonth } },
        );
        return res.data ?? null;
      } catch {
        return null;
      }
    },
  });

  const initialMonth = presetRecord?.yearMonth || yearMonth;
  const isSameInitialMonth = targetYearMonth === initialMonth;
  const effectiveGroupId =
    groupId || (!liveDues && isSameInitialMonth ? (presetRecord?.groupId || presetStudent?.groupId || '') : '');

  const handleSelectMonth = React.useCallback((nextMonth: string) => {
    userEditedAmountRef.current = false;
    setTargetYearMonth(nextMonth);
    setGroupId('');
    setAmount('');
  }, []);

  const liveGroupDue = React.useMemo(() => {
    if (!liveDues?.monthlyBreakdown) return null;
    if (!effectiveGroupId) return null;
    return liveDues.monthlyBreakdown.find((g) => g.groupId === effectiveGroupId) ?? null;
  }, [liveDues?.monthlyBreakdown, effectiveGroupId]);

  const unpaidGroupsInMonth = React.useMemo(
    () => (liveDues?.monthlyBreakdown ?? []).filter((g) => g.remaining > 0.009),
    [liveDues?.monthlyBreakdown],
  );

  const currentYearMonth = getCurrentYearMonth();
  const unpaidMonthsList = React.useMemo(
    () =>
      (liveDues?.monthsOverview ?? [])
        .filter((m) => m.yearMonth <= currentYearMonth && Number(m.remaining || 0) > 0.009)
        .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth)),
    [liveDues?.monthsOverview, currentYearMonth],
  );

  // When month or student changes and liveDues finishes loading, sync group & amount cleanly
  // without silently switching away from an explicitly chosen/preset group or overwriting user-typed amount
  React.useEffect(() => {
    if (!open || !liveDues || liveDues.yearMonth !== targetYearMonth) return;

    const lockedGroupId =
      groupId || (isSameInitialMonth ? (presetRecord?.groupId || presetStudent?.groupId || '') : '');

    if (lockedGroupId) {
      if (groupId !== lockedGroupId) {
        setGroupId(lockedGroupId);
      }
      if (!userEditedAmountRef.current) {
        const matchedLocked = liveDues.monthlyBreakdown.find((g) => g.groupId === lockedGroupId);
        if (matchedLocked && matchedLocked.remaining > 0.009) {
          setAmount(String(matchedLocked.remaining));
        } else {
          setAmount('');
        }
      }
      return;
    }

    if (unpaidGroupsInMonth.length === 0) {
      if (!userEditedAmountRef.current) {
        setAmount('');
      }
      return;
    }

    if (unpaidGroupsInMonth.length === 1) {
      const onlyGrp = unpaidGroupsInMonth[0]!;
      setGroupId(onlyGrp.groupId);
      if (!userEditedAmountRef.current) {
        setAmount(String(onlyGrp.remaining));
      }
      return;
    }

    if (!userEditedAmountRef.current) {
      setAmount('');
    }
  }, [
    open,
    liveDues,
    targetYearMonth,
    isSameInitialMonth,
    unpaidGroupsInMonth,
    presetRecord?.groupId,
    presetStudent?.groupId,
  ]);

  const effectiveRemainingBalance = liveDues
    ? liveGroupDue
      ? liveGroupDue.remaining
      : liveDues.monthTotals.remaining
    : isSameInitialMonth
      ? (presetRecord?.remainingBalance ?? presetStudent?.remainingBalance)
      : undefined;

  const isCrossMonthPayment =
    Boolean(paymentDate) && targetYearMonth !== paymentDate.slice(0, 7);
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

  const activeGroupPolicy =
    liveGroupDue?.effectiveMonthPolicy ?? groupFromLookups ?? fetchedGroupDetail ?? null;
  const alreadyPaidInGroup = liveGroupDue
    ? liveGroupDue.totalPaid
    : isSameInitialMonth && presetRecord && presetRecord.groupId === effectiveGroupId
      ? presetRecord.totalPaid
      : 0;
  const splitPreview = React.useMemo(
    () =>
      computePaymentSplitPreview(
        Number(amount),
        activeGroupPolicy,
        partialSplitPriority,
        alreadyPaidInGroup,
        liveGroupDue?.allocatedTeacherAmount,
      ),
    [amount, activeGroupPolicy, partialSplitPriority, alreadyPaidInGroup, liveGroupDue?.allocatedTeacherAmount],
  );

  const collectMutation = useMutation({
    mutationFn: async () => {
      const numericAmount = Number(amount);
      const targetGroupId = effectiveGroupId || undefined;
      const payload = {
        studentId,
        yearMonth: targetYearMonth,
        amount: numericAmount,
        paymentDate,
        paymentMethod,
        receiptNumber: receiptNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        allocations: targetGroupId ? [{ groupId: targetGroupId, amount: numericAmount }] : undefined,
        ...(canToggleWhatsappPayment ? { sendWhatsapp: effectiveSendWhatsapp } : {}),
      };
      const res = await apiClient.post<PaymentRow>('/finance/payments', payload);
      return res.data;
    },
    onSuccess: (createdReceipt) => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['student-payment-dues-preview'] });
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
          if (unpaidGroupsInMonth.length > 0 && !effectiveGroupId) {
            notify('يرجى اختيار المجموعة المراد تسجيل السداد لها أولاً', 'error');
            return;
          }
          if (
            effectiveRemainingBalance !== undefined &&
            effectiveRemainingBalance > 0 &&
            numericAmount > effectiveRemainingBalance
          ) {
            notify(
              `المبلغ المدفوع لا يمكن أن يتجاوز الرصيد المتبقي (${effectiveRemainingBalance} ج.م)`,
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
              <strong>{formatYearMonthAr(targetYearMonth)}</strong>
              {effectiveRemainingBalance !== undefined ? (
                <>
                  {' '}
                  — المتبقي الحالي:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    {formatCurrency(effectiveRemainingBalance)}
                  </strong>
                </>
              ) : null}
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
              {effectiveRemainingBalance !== undefined ? (
                <>
                  {' '}
                  — المتبقي الحالي:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    {formatCurrency(effectiveRemainingBalance)}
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
              onChange={(e) => {
                userEditedAmountRef.current = false;
                setStudentId(e.target.value);
                setGroupId('');
                setAmount('');
              }}
              options={(lookups?.students ?? []).map((s) => ({
                value: s.id,
                label: `${s.fullName} (${s.code})`,
              }))}
            />
            {(!liveDues || liveDues.monthlyBreakdown.length === 0) && (
              <Select
                label="المجموعة المسدّد لها"
                searchable
                clearable
                searchPlaceholder="ابحث باسم المجموعة أو الكود..."
                placeholder="اختر المجموعة..."
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                options={(lookups?.groups ?? []).map((g) => ({
                  value: g.id,
                  label: `${g.name} (${g.code})`,
                }))}
              />
            )}
          </>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <MonthPicker
            label="الشهر المستحق السداد عنه"
            value={targetYearMonth}
            onChange={handleSelectMonth}
            className="w-full"
          />
          <DatePicker
            label="تاريخ السداد الفعلي (اليوم)"
            value={paymentDate}
            onChange={setPaymentDate}
          />
        </div>

        {studentId && (
          <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-extrabold text-foreground">
                <Calendar className="h-3.5 w-3.5 text-primary" />
                <span>مستحقات الطالب عن شهر {formatYearMonthAr(targetYearMonth)}</span>
              </div>
              {isFetchingDues ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  جاري التحديث...
                </span>
              ) : liveDues ? (
                liveGroupDue && liveGroupDue.remaining > 0.009 ? (
                  <button
                    type="button"
                    onClick={() => {
                      userEditedAmountRef.current = false;
                      setAmount(String(liveGroupDue.remaining));
                    }}
                    className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground hover:bg-primary/90"
                  >
                    تعبئة متبقي المجموعة ({formatCurrency(liveGroupDue.remaining)})
                  </button>
                ) : unpaidGroupsInMonth.length > 1 && !effectiveGroupId ? (
                  <Badge variant="warning" className="text-[10px]">
                    اختر المجموعة بالأسفل للسداد
                  </Badge>
                ) : liveDues.monthTotals.remaining <= 0.009 ? (
                  <Badge variant="success" className="gap-1 text-[10px]">
                    <CheckCircle2 className="h-3 w-3" />
                    الشهر مسدد بالكامل
                  </Badge>
                ) : null
              ) : null}
            </div>

            {liveDues && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
                    <span className="block text-[10px] text-muted-foreground">المستحق</span>
                    <strong className="font-extrabold text-foreground tabular-nums">
                      {formatCurrency(liveDues.monthTotals.totalDue)}
                    </strong>
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
                    <span className="block text-[10px] text-muted-foreground">المدفوع</span>
                    <strong className="font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatCurrency(liveDues.monthTotals.totalPaid)}
                    </strong>
                  </div>
                  <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5">
                    <span className="block text-[10px] text-muted-foreground">المتبقي</span>
                    <strong
                      className={`font-extrabold tabular-nums ${
                        liveDues.monthTotals.remaining > 0.009
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {formatCurrency(liveDues.monthTotals.remaining)}
                    </strong>
                  </div>
                </div>

                {liveDues.monthlyBreakdown.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-bold text-foreground">
                      اختر المجموعة المراد تسجيل السداد لها في {formatYearMonthAr(targetYearMonth)}:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {liveDues.monthlyBreakdown.map((grp) => {
                        const isSelected = effectiveGroupId === grp.groupId;
                        return (
                          <button
                            key={grp.groupId}
                            type="button"
                            onClick={() => {
                              userEditedAmountRef.current = false;
                              setGroupId(grp.groupId);
                              if (grp.remaining > 0) {
                                setAmount(String(grp.remaining));
                              } else {
                                setAmount('');
                              }
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                              isSelected
                                ? 'border-primary bg-primary/15 text-primary ring-1 ring-primary/30'
                                : 'border-border bg-card text-foreground hover:border-primary/40'
                            }`}
                          >
                            {grp.groupName}:{' '}
                            <span
                              className={
                                grp.remaining > 0.009
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }
                            >
                              {grp.remaining > 0.009
                                ? `متبقي ${formatCurrency(grp.remaining)}`
                                : 'خالص'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {unpaidGroupsInMonth.length > 1 && !effectiveGroupId && (
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        اضغط على المجموعة المطلوب تحصيلها ليُربط الإيصال بها في قاعدة البيانات.
                      </p>
                    )}
                  </div>
                )}

                {unpaidMonthsList.length > 0 && (
                  <div className="space-y-1 border-t border-border/60 pt-2">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      شهور عليها متأخرات (اضغط لاختيار الشهر ثم اختر المجموعة):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {unpaidMonthsList.map((m) => {
                        const active = m.yearMonth === targetYearMonth;
                        return (
                          <button
                            key={m.yearMonth}
                            type="button"
                            onClick={() => handleSelectMonth(m.yearMonth)}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-bold transition-colors ${
                              active
                                ? 'border-rose-500 bg-rose-600 text-white'
                                : 'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                            }`}
                          >
                            {formatYearMonthAr(m.yearMonth)} ({formatCurrency(m.remaining)})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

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
            onChange={(e) => {
              userEditedAmountRef.current = true;
              setAmount(e.target.value);
            }}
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
            {(groupFromLookups?.name || liveGroupDue?.groupName || presetRecord?.groupName) && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-foreground">
                <span>
                  توزيع المجموعة:{' '}
                  <strong className="text-primary">
                    {groupFromLookups?.name || liveGroupDue?.groupName || presetRecord?.groupName}
                  </strong>
                </span>
                {activeGroupPolicy?.monthlyPrice && Number(activeGroupPolicy.monthlyPrice) > 0 && (
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    اشتراك الشهر: {formatCurrency(Number(activeGroupPolicy.monthlyPrice))}
                  </span>
                )}
              </div>
            )}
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
                توزيع نصيب المدرس والسنتر للعرض فقط حسب إعدادات المجموعة ونظام{' '}
                <strong>
                  {partialSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST
                    ? 'أولوية المدرس أولاً'
                    : 'أولوية السنتر أولاً'}
                </strong>{' '}
                (يمكن تغييره من الإعدادات).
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

        {canToggleWhatsappPayment && (
          <label className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-3 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 cursor-pointer">
            <input
              type="checkbox"
              checked={effectiveSendWhatsapp}
              onChange={(e) => setSendWhatsapp(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>إرسال إيصال السداد تلقائياً عبر واتساب لولي الأمر (في الخلفية بدون فتح المتصفح)</span>
          </label>
        )}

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
