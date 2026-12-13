import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  CheckCheck,
  CheckCircle2,
  Layers,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
  Search,
  UserSearch,
  Users,
  XCircle,
} from 'lucide-react';
import { PartialPaymentSplitPriority, PaymentMethod, PERMISSIONS } from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DatePicker,
  Input,
  Select,
  useToast,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useCenterSettings } from '@/features/settings/center-settings-context';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import {
  formatCurrency,
  formatYearMonthAr,
  getTodayIsoDate,
} from '@/lib/formatters';
import {
  BatchGroupPaymentResult,
  FinanceLookups,
  GroupCollectionSheetResponse,
  GroupCollectionStudentRow,
  PAYMENT_METHOD_OPTIONS,
  PaymentRow,
} from '../finance.types';
import {
  ReversePaymentConfirmModal,
  ReversePaymentTarget,
} from '../modals/reverse-payment-confirm-modal';
import { computePaymentSplitPreview } from '../utils/payment-split.util';

interface GroupCollectionTabProps {
  yearMonth: string;
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  lookups?: FinanceLookups;
  onShowReceipt: (receipt: PaymentRow) => void;
  onInspectStudent?: (studentId: string) => void;
}

type StatusFilter = 'ALL' | 'UNPAID' | 'PAID';

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function GroupCollectionTab({
  yearMonth,
  selectedGroupId,
  onSelectGroup,
  lookups,
  onShowReceipt,
  onInspectStudent,
}: GroupCollectionTabProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const { settings } = useCenterSettings();
  const canCollect = hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);

  const partialSplitPriority =
    settings?.partialPaymentSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST
      ? PartialPaymentSplitPriority.TEACHER_FIRST
      : PartialPaymentSplitPriority.CENTER_FIRST;

  const [paymentDate, setPaymentDate] = React.useState(getTodayIsoDate());
  const [paymentMethod, setPaymentMethod] = React.useState<string>(PaymentMethod.CASH);
  const [batchNotes, setBatchNotes] = React.useState('');
  const [studentSearch, setStudentSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('ALL');

  // Map of studentId -> amount string currently selected for batch collection
  const [selectedAmounts, setSelectedAmounts] = React.useState<Record<string, string>>({});
  const [reverseTarget, setReverseTarget] = React.useState<ReversePaymentTarget | null>(null);

  // Reset selections when switching group or month
  React.useEffect(() => {
    setSelectedAmounts({});
    setStudentSearch('');
    setStatusFilter('ALL');
  }, [selectedGroupId, yearMonth]);

  const { data: sheet, isLoading, isFetching, isError, error } = useQuery<GroupCollectionSheetResponse>({
    queryKey: ['finance', 'group-collection', selectedGroupId, yearMonth],
    enabled: Boolean(selectedGroupId) && Boolean(yearMonth),
    queryFn: async () =>
      (
        await apiClient.get<GroupCollectionSheetResponse>('/finance/group-collection', {
          params: { groupId: selectedGroupId, yearMonth },
        })
      ).data,
  });

  const groupOptions = React.useMemo(
    () =>
      (lookups?.groups ?? []).map((g) => ({
        value: g.id,
        label: `${g.name} (${g.code}) — ${formatCurrency(Number(g.monthlyPrice || 0))}`,
      })),
    [lookups?.groups],
  );

  const filteredStudents = React.useMemo(() => {
    const list = sheet?.students ?? [];
    const q = studentSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (statusFilter === 'UNPAID' && s.remainingBalance <= 0.009) return false;
      if (statusFilter === 'PAID' && s.status !== 'PAID') return false;
      if (!q) return true;
      return (
        s.studentName.toLowerCase().includes(q) ||
        s.studentCode.toLowerCase().includes(q) ||
        (s.studentPhone ?? '').toLowerCase().includes(q) ||
        (s.guardianPhone ?? '').toLowerCase().includes(q)
      );
    });
  }, [sheet?.students, studentSearch, statusFilter]);

  const unpaidVisibleStudents = React.useMemo(
    () => filteredStudents.filter((s) => s.remainingBalance > 0.009),
    [filteredStudents],
  );

  const studentById = React.useMemo(
    () => new Map((sheet?.students ?? []).map((s) => [s.studentId, s])),
    [sheet?.students],
  );

  const selectedEntries = React.useMemo(() => {
    const entries: Array<{
      student: GroupCollectionStudentRow;
      amount: number;
      isValid: boolean;
      error?: string;
    }> = [];

    for (const [studentId, rawVal] of Object.entries(selectedAmounts)) {
      const student = studentById.get(studentId);
      if (!student || student.remainingBalance <= 0.009) continue;
      const numeric = Number(rawVal);
      if (!Number.isFinite(numeric) || numeric <= 0) {
        entries.push({
          student,
          amount: 0,
          isValid: false,
          error: 'أدخل مبلغاً أكبر من صفر',
        });
      } else if (numeric > student.remainingBalance + 0.009) {
        entries.push({
          student,
          amount: round2(numeric),
          isValid: false,
          error: `يتجاوز المتبقي (${formatCurrency(student.remainingBalance)})`,
        });
      } else {
        entries.push({
          student,
          amount: round2(numeric),
          isValid: true,
        });
      }
    }
    return entries;
  }, [selectedAmounts, studentById]);

  const validSelectedEntries = React.useMemo(
    () => selectedEntries.filter((e) => e.isValid),
    [selectedEntries],
  );

  const hasInvalidSelection = selectedEntries.some((e) => !e.isValid);

  const batchPreviewTotals = React.useMemo(() => {
    let totalAmount = 0;
    let totalTeacher = 0;
    let totalCenter = 0;

    for (const entry of validSelectedEntries) {
      totalAmount = round2(totalAmount + entry.amount);
      const split = computePaymentSplitPreview(
        entry.amount,
        sheet?.group,
        partialSplitPriority,
        entry.student.totalPaid,
        entry.student.allocatedTeacherAmount,
      );
      if (split && !split.isPerSession) {
        totalTeacher = round2(totalTeacher + split.teacherAmount);
        totalCenter = round2(totalCenter + split.centerAmount);
      }
    }

    return {
      count: validSelectedEntries.length,
      totalAmount,
      totalTeacher,
      totalCenter,
    };
  }, [validSelectedEntries, sheet?.group, partialSplitPriority]);

  const handleToggleStudent = (student: GroupCollectionStudentRow) => {
    if (student.remainingBalance <= 0.009) return;
    setSelectedAmounts((prev) => {
      if (student.studentId in prev) {
        const next = { ...prev };
        delete next[student.studentId];
        return next;
      }
      return {
        ...prev,
        [student.studentId]: String(student.remainingBalance),
      };
    });
  };

  const handleAmountChange = (student: GroupCollectionStudentRow, value: string) => {
    if (value === '') {
      setSelectedAmounts((prev) => {
        const next = { ...prev };
        delete next[student.studentId];
        return next;
      });
      return;
    }
    setSelectedAmounts((prev) => ({
      ...prev,
      [student.studentId]: value,
    }));
  };

  const handleSelectAllUnpaid = () => {
    if (unpaidVisibleStudents.length === 0) return;
    setSelectedAmounts((prev) => {
      const next = { ...prev };
      for (const s of unpaidVisibleStudents) {
        if (!(s.studentId in next)) {
          next[s.studentId] = String(s.remainingBalance);
        }
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedAmounts({});
  };

  const batchMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        groupId: selectedGroupId,
        yearMonth,
        paymentDate,
        paymentMethod,
        notes: batchNotes.trim() || undefined,
        items: validSelectedEntries.map((e) => ({
          studentId: e.student.studentId,
          amount: e.amount,
        })),
      };
      const res = await apiClient.post<BatchGroupPaymentResult>(
        '/finance/payments/batch-group',
        payload,
      );
      return res.data;
    },
    onSuccess: (result) => {
      setSelectedAmounts({});
      setBatchNotes('');
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['student-payment-dues-preview'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      notify(
        `تم تحصيل دفعات ${result.count} طالب بنجاح بإجمالي ${formatCurrency(result.totalCollected)} في مجموعة ${result.groupName}`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const handleSubmitBatch = () => {
    if (hasInvalidSelection) {
      notify('يرجى مراجعة المبالغ المحددة والتأكد أنها لا تتجاوز الرصيد المتبقي لكل طالب', 'error');
      return;
    }
    if (validSelectedEntries.length === 0) {
      notify('يرجى تحديد طالب واحد على الأقل للتحصيل', 'error');
      return;
    }
    batchMutation.mutate();
  };

  const openReceiptFromRow = (student: GroupCollectionStudentRow) => {
    const latest = student.payments.find((payment) => payment.amount > 0 && !payment.isReversed);
    if (!latest || !sheet) return;
    onShowReceipt({
      id: latest.paymentId,
      receiptNumber: latest.receiptNumber,
      studentId: student.studentId,
      studentCode: student.studentCode,
      studentName: student.studentName,
      studentPhone: student.studentPhone,
      guardianPhone: student.guardianPhone,
      yearMonth,
      amount: latest.amount,
      paymentDate: latest.paymentDate,
      paymentMethod: latest.paymentMethod,
      receivedByName: latest.receivedByName,
      notes: latest.notes,
      createdAt: latest.createdAt,
      allocations: [
        {
          groupId: sheet.group.id,
          groupName: sheet.group.name,
          groupCode: sheet.group.code,
          allocatedAmount: latest.allocatedAmount,
        },
      ],
    });
  };

  return (
    <div className="space-y-4">
      {/* شريط اختيار المجموعة والتنقل السريع + إعدادات التحصيل الجماعي */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-end">
            <div className="lg:col-span-5">
              <Select
                label="اختر أو ابحث عن المجموعة (للتبديل الفوري بين المجموعات)"
                searchable
                clearable
                searchPlaceholder="ابحث باسم المجموعة أو الكود..."
                placeholder="اختر المجموعة للبدء في التحصيل الجماعي..."
                value={selectedGroupId}
                onChange={(e) => onSelectGroup(e.target.value)}
                options={groupOptions}
              />
            </div>
            <div className="lg:col-span-2">
              <DatePicker
                label="تاريخ السداد الفعلي"
                value={paymentDate}
                onChange={setPaymentDate}
              />
            </div>
            <div className="lg:col-span-2">
              <Select
                searchable
                label="وسيلة الدفع"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                options={PAYMENT_METHOD_OPTIONS}
              />
            </div>
            <div className="lg:col-span-3">
              <Input
                label="ملاحظات على الدفعة (اختياري)"
                placeholder="مثال: تحصيل حصة اليوم..."
                value={batchNotes}
                onChange={(e) => setBatchNotes(e.target.value)}
              />
            </div>
          </div>

          {!selectedGroupId && (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 py-12 px-4 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary mb-3">
                <Layers className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-extrabold text-foreground">
                التحصيل الجماعي السريع حسب المجموعة
              </h3>
              <p className="mt-1 max-w-md text-xs text-muted-foreground leading-relaxed">
                اختر أي مجموعة من القائمة بالأعلى لعرض جميع طلابها في صفحة كاملة وواضحة، وتحصيل
                دفعات عدة طلاب معاً بضغطة واحدة، مع إمكانية التراجع عن أي دفعة بجانب اسم الطالب مباشرة.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {selectedGroupId && isLoading && (
        <Card>
          <CardContent className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <span>جاري تحميل طلاب المجموعة ومستحقات شهر {formatYearMonthAr(yearMonth)}...</span>
          </CardContent>
        </Card>
      )}

      {selectedGroupId && isError && (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="p-6 text-center text-xs text-rose-700 dark:text-rose-300 space-y-1">
            <div className="font-extrabold">تعذر تحميل بيانات طلاب المجموعة</div>
            <div>{extractErrorMessage(error)}</div>
          </CardContent>
        </Card>
      )}

      {selectedGroupId && sheet && (
        <>
          {/* بطاقة ملخص المجموعة */}
          <Card className="border-primary/25 bg-primary/[0.02]">
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold text-foreground">{sheet.group.name}</h3>
                    <Badge variant="info" className="font-mono text-[11px]">
                      {sheet.group.code}
                    </Badge>
                    <Badge variant="neutral" className="text-[11px]">
                      {formatYearMonthAr(yearMonth)}
                    </Badge>
                    {sheet.isMonthClosed && (
                      <Badge variant="purple" className="gap-1 text-[11px]">
                        <Lock className="h-3 w-3" />
                        شهر مغلق
                      </Badge>
                    )}
                    {isFetching && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    المدرس: <strong className="text-foreground">{sheet.group.teacherName || '—'}</strong>
                    {' • '}
                    الاشتراك الشهري:{' '}
                    <strong className="text-foreground">{formatCurrency(sheet.group.monthlyPrice)}</strong>
                    {sheet.group.hasCustomMonthPricing && (
                      <Badge variant="warning" className="mr-1.5 text-[10px]">
                        سعر مخصص للشهر
                      </Badge>
                    )}
                    {' • '}
                    نظام التوزيع الجزئي:{' '}
                    <strong className="text-primary">
                      {partialSplitPriority === PartialPaymentSplitPriority.TEACHER_FIRST
                        ? 'أولوية المدرس أولاً'
                        : 'أولوية السنتر أولاً'}
                    </strong>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="rounded-lg border border-border bg-card px-3 py-1.5">
                    <span className="text-muted-foreground block text-[10px]">طلاب المجموعة</span>
                    <strong className="font-extrabold text-foreground">
                      {sheet.summary.totalStudents} طالب
                    </strong>{' '}
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      ({sheet.summary.paidStudentsCount} خالص)
                    </span>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-1.5">
                    <span className="text-muted-foreground block text-[10px]">المستحق</span>
                    <strong className="font-extrabold text-foreground tabular-nums">
                      {formatCurrency(sheet.summary.totalDue)}
                    </strong>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-1.5">
                    <span className="text-muted-foreground block text-[10px]">المحصّل الفعلي</span>
                    <strong className="font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatCurrency(sheet.summary.totalPaid)}
                    </strong>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-3 py-1.5">
                    <span className="text-muted-foreground block text-[10px]">المتبقي</span>
                    <strong className="font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">
                      {formatCurrency(sheet.summary.remainingBalance)}
                    </strong>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* شريط الفلاتر والتحكم الجماعي */}
          <Card>
            <CardContent className="p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={studentSearch}
                      onChange={(e) => setStudentSearch(e.target.value)}
                      placeholder="ابحث باسم الطالب أو الكود أو الهاتف داخل المجموعة..."
                      className="h-9 w-full rounded-lg border border-border bg-background pr-9 pl-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>

                  <div className="flex items-center rounded-lg border border-border bg-muted/30 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ALL')}
                      className={`rounded-md px-2.5 py-1 font-bold transition-colors ${
                        statusFilter === 'ALL'
                          ? 'bg-card text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      الكل ({sheet.summary.totalStudents})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('UNPAID')}
                      className={`rounded-md px-2.5 py-1 font-bold transition-colors ${
                        statusFilter === 'UNPAID'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      غير المسدّدين ({sheet.summary.unpaidStudentsCount + sheet.summary.partialStudentsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusFilter('PAID')}
                      className={`rounded-md px-2.5 py-1 font-bold transition-colors ${
                        statusFilter === 'PAID'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      المسدّدين ({sheet.summary.paidStudentsCount})
                    </button>
                  </div>
                </div>

                {canCollect && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={unpaidVisibleStudents.length === 0}
                      onClick={handleSelectAllUnpaid}
                      className="h-9 gap-1.5 text-xs font-bold"
                    >
                      <CheckCheck className="h-4 w-4 text-primary" />
                      تحديد كل غير المسدّدين ({unpaidVisibleStudents.length})
                    </Button>
                    {Object.keys(selectedAmounts).length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={handleClearSelection}
                        className="h-9 gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <XCircle className="h-4 w-4" />
                        إلغاء التحديد
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* شريط تنفيذ التحصيل الجماعي عند وجود طلاب محددين */}
              {canCollect && selectedEntries.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-extrabold text-emerald-950 dark:text-emerald-200 flex items-center gap-2">
                      <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        جاهز لتحصيل <strong>{batchPreviewTotals.count}</strong> طالب بإجمالي{' '}
                        <strong className="text-sm">{formatCurrency(batchPreviewTotals.totalAmount)}</strong>
                      </span>
                      {sheet.isMonthClosed && (
                        <Badge variant="purple" className="text-[10px]">
                          تحصيل متأخرات شهر مغلق
                        </Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-emerald-900/80 dark:text-emerald-300/90">
                      نصيب المدرس من هذه الدفعة:{' '}
                      <strong>{formatCurrency(batchPreviewTotals.totalTeacher)}</strong>
                      {' • '}
                      نصيب السنتر من هذه الدفعة:{' '}
                      <strong>{formatCurrency(batchPreviewTotals.totalCenter)}</strong>
                      {hasInvalidSelection && (
                        <span className="mr-2 font-bold text-rose-600 dark:text-rose-400">
                          (يوجد طالب بمبلغ غير صالح — يرجى مراجعته)
                        </span>
                      )}
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="success"
                    isLoading={batchMutation.isPending}
                    disabled={hasInvalidSelection || batchPreviewTotals.count === 0}
                    onClick={handleSubmitBatch}
                    className="gap-1.5 font-extrabold shadow-sm"
                  >
                    <Banknote className="h-4 w-4" />
                    تأكيد تحصيل المحددين ({batchPreviewTotals.count} طالب —{' '}
                    {formatCurrency(batchPreviewTotals.totalAmount)})
                  </Button>
                </div>
              )}

              {/* جدول طلاب المجموعة الكامل */}
              {filteredStudents.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  لا يوجد طلاب مطابقون للبحث أو الفلتر داخل هذه المجموعة في شهر {formatYearMonthAr(yearMonth)}.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-muted/50 text-muted-foreground border-b border-border">
                      <tr>
                        {canCollect && (
                          <th className="w-10 px-3 py-3 text-center">تحديد</th>
                        )}
                        <th className="px-3 py-3 font-bold">الطالب</th>
                        <th className="px-3 py-3 font-bold">الحالة</th>
                        <th className="px-3 py-3 font-bold">المستحق</th>
                        <th className="px-3 py-3 font-bold">المدفوع</th>
                        <th className="px-3 py-3 font-bold">المتبقي</th>
                        {canCollect && (
                          <th className="px-3 py-3 font-bold min-w-[200px]">مبلغ التحصيل الآن (ج.م)</th>
                        )}
                        <th className="px-3 py-3 font-bold text-left pl-4">إجراءات / تراجع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {filteredStudents.map((student) => {
                        const isChecked = student.studentId in selectedAmounts;
                        const rawAmount = selectedAmounts[student.studentId] ?? '';
                        const numericAmount = Number(rawAmount);
                        const isAmountInvalid =
                          isChecked &&
                          (!Number.isFinite(numericAmount) ||
                            numericAmount <= 0 ||
                            numericAmount > student.remainingBalance + 0.009);
                        const rowSplit =
                          isChecked && !isAmountInvalid && numericAmount > 0
                            ? computePaymentSplitPreview(
                                numericAmount,
                                sheet.group,
                                partialSplitPriority,
                                student.totalPaid,
                                student.allocatedTeacherAmount,
                              )
                            : null;
                        const canPayRow = canCollect && student.remainingBalance > 0.009;
                        const activeReceipts = student.payments.filter(
                          (payment) => payment.amount > 0 && !payment.isReversed,
                        );
                        const reversiblePayments = activeReceipts.filter(
                          (payment) => !sheet.isMonthClosed || payment.isClosedAdjustment,
                        );
                        const canReverseRow = canCollect && reversiblePayments.length > 0;

                        return (
                          <tr
                            key={student.recordId}
                            className={`transition-colors ${
                              isChecked
                                ? 'bg-emerald-500/[0.06]'
                                : 'hover:bg-muted/30'
                            }`}
                          >
                            {canCollect && (
                              <td className="px-3 py-3 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`تحديد الطالب ${student.studentName}`}
                                  disabled={!canPayRow}
                                  checked={isChecked}
                                  onChange={() => handleToggleStudent(student)}
                                  className="h-4 w-4 rounded accent-primary cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                                />
                              </td>
                            )}

                            <td className="px-3 py-3">
                              <div className="font-bold text-foreground">{student.studentName}</div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {student.studentCode}
                                {student.studentPhone ? ` • ${student.studentPhone}` : ''}
                              </div>
                            </td>

                            <td className="px-3 py-3 whitespace-nowrap">
                              {(() => {
                                const creditBalance = round2(student.totalPaid - student.totalDue);
                                if (student.remainingBalance > 0.009) {
                                  return student.status === 'PARTIAL' ? (
                                    <Badge variant="warning">سداد جزئي</Badge>
                                  ) : (
                                    <Badge variant="danger">لم يسدد</Badge>
                                  );
                                }
                                if (creditBalance > 0.009) {
                                  return (
                                    <Badge
                                      variant="warning"
                                      title="المبلغ المدفوع يتجاوز المستحق (رصيد دائن / اشتراك ملغي)"
                                    >
                                      فائض +{formatCurrency(creditBalance)}
                                    </Badge>
                                  );
                                }
                                if (student.totalDue <= 0.009 && student.totalPaid <= 0.009) {
                                  return <Badge variant="neutral">معفى / 0</Badge>;
                                }
                                return (
                                  <Badge variant="success" className="gap-1">
                                    <CheckCircle2 className="h-3 w-3" />
                                    خالص
                                  </Badge>
                                );
                              })()}
                            </td>

                            <td className="px-3 py-3 font-bold tabular-nums whitespace-nowrap">
                              {formatCurrency(student.totalDue)}
                            </td>

                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                {formatCurrency(student.totalPaid)}
                              </div>
                              {activeReceipts.length > 0 && (
                                <div className="text-[10px] text-muted-foreground">
                                  {activeReceipts.length === 1
                                    ? `إيصال ${activeReceipts[0]!.receiptNumber}`
                                    : `${activeReceipts.length} إيصالات`}
                                </div>
                              )}
                            </td>

                            <td className="px-3 py-3 whitespace-nowrap">
                              {student.remainingBalance > 0.009 ? (
                                <span className="font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">
                                  {formatCurrency(student.remainingBalance)}
                                </span>
                              ) : (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                  0 ج.م
                                </span>
                              )}
                            </td>

                            {canCollect && (
                              <td className="px-3 py-2.5">
                                {canPayRow ? (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        max={student.remainingBalance}
                                        aria-label={`مبلغ التحصيل للطالب ${student.studentName}`}
                                        placeholder={String(student.remainingBalance)}
                                        value={rawAmount}
                                        onChange={(e) => handleAmountChange(student, e.target.value)}
                                        className={`h-8 w-28 rounded-lg border bg-background px-2.5 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 ${
                                          isAmountInvalid
                                            ? 'border-rose-500 text-rose-600 focus:ring-rose-500/20'
                                            : isChecked
                                              ? 'border-emerald-500 text-foreground focus:ring-emerald-500/20'
                                              : 'border-border text-foreground focus:border-primary focus:ring-primary/20'
                                        }`}
                                      />
                                      {!isChecked && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleStudent(student)}
                                          className="rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-[10px] font-bold text-primary hover:bg-primary/20 whitespace-nowrap"
                                        >
                                          كامل ({student.remainingBalance})
                                        </button>
                                      )}
                                    </div>
                                    {isAmountInvalid && (
                                      <div className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                                        الحد الأقصى {formatCurrency(student.remainingBalance)}
                                      </div>
                                    )}
                                    {rowSplit && !rowSplit.isPerSession && (
                                      <div className="text-[10px] text-muted-foreground">
                                        مدرس: <strong>{formatCurrency(rowSplit.teacherAmount)}</strong>
                                        {' • '}
                                        سنتر: <strong>{formatCurrency(rowSplit.centerAmount)}</strong>
                                      </div>
                                    )}
                                  </div>
                                ) : student.status === 'EXEMPT' ? (
                                  <span className="text-[11px] text-muted-foreground">معفى</span>
                                ) : (
                                  <span className="text-[11px] text-muted-foreground">مسدد بالكامل</span>
                                )}
                              </td>
                            )}

                            <td className="px-3 py-3 text-left pl-4 whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                {canReverseRow && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      setReverseTarget({
                                        studentName: student.studentName,
                                        studentCode: student.studentCode,
                                        groupName: sheet.group.name,
                                        payments: reversiblePayments.map((p) => ({
                                          paymentId: p.paymentId,
                                          receiptNumber: p.receiptNumber,
                                          amount: p.amount,
                                          paymentDate: p.paymentDate,
                                        })),
                                      })
                                    }
                                    className="h-8 gap-1 border-rose-500/40 px-2.5 text-xs font-bold text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    تراجع عن الدفع
                                  </Button>
                                )}

                                {activeReceipts.length > 0 && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openReceiptFromRow(student)}
                                    className="h-8 gap-1 px-2 text-xs font-semibold"
                                    title="عرض وطباعة آخر إيصال"
                                  >
                                    <Printer className="h-3.5 w-3.5 text-primary" />
                                    إيصال
                                  </Button>
                                )}

                                {onInspectStudent && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => onInspectStudent(student.studentId)}
                                    className="h-8 px-2 text-xs"
                                    title="فحص ملف الطالب المالي"
                                  >
                                    <UserSearch className="h-3.5 w-3.5 text-muted-foreground" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ReversePaymentConfirmModal
        target={reverseTarget}
        onClose={() => setReverseTarget(null)}
      />
    </div>
  );
}
