import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CalendarDays,
  Coins,
  GraduationCap,
  Layers,
  Lock,
  Receipt,
  TrendingUp,
  UserCheck,
  UserSearch,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  DatePicker,
  MonthPicker,
  PageHeader,
  StatCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@/design-system';
import {
  PERMISSIONS,
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import { useAuth } from '@/features/auth/auth-context';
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
  MonthExecutiveSummary,
  PaymentRow,
} from './finance.types';
import { CloseMonthModal } from './modals/close-month-modal';
import { ReceiptPrintModal } from './modals/receipt-print-modal';
import { StudentFinanceAuditModal } from './modals/student-finance-audit-modal';
import { AssistantDuesTab } from './tabs/assistant-dues-tab';
import { DailyLedgerTab } from './tabs/daily-ledger-tab';
import { ExpensesTab } from './tabs/expenses-tab';
import { GroupCollectionTab } from './tabs/group-collection-tab';
import { OtherRevenuesTab } from './tabs/other-revenues-tab';
import { PaymentsHistoryTab } from './tabs/payments-history-tab';
import { StudentBillingTab } from './tabs/student-billing-tab';
import { TeacherDuesTab } from './tabs/teacher-dues-tab';

const VALID_FINANCE_TABS = new Set([
  'student-billing',
  'group-collection',
  'daily-ledger',
  'payments-history',
  'teacher-dues',
  'assistant-dues',
  'other-revenues',
  'expenses',
]);

const VALID_PAYMENT_FILTERS = new Set<string>(Object.values(StudentBillingPaymentStatus));
const VALID_PAYMENT_SCOPES = new Set<string>(Object.values(StudentBillingPaymentScope));

export function FinancePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { hasPermission } = useAuth();
  const canViewFullFinance = hasPermission(PERMISSIONS.FINANCE_VIEW);
  const canViewCollections =
    canViewFullFinance || hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
  const canViewPayouts = canViewFullFinance || hasPermission(PERMISSIONS.FINANCE_PAYOUTS);
  const canViewExpenses = canViewFullFinance || hasPermission(PERMISSIONS.FINANCE_EXPENSES);
  const canViewOtherRevenues = canViewCollections || canViewExpenses;
  const canViewDailyLedger = canViewCollections || canViewPayouts || canViewExpenses;
  const canCloseMonth = hasPermission(PERMISSIONS.FINANCE_CLOSE_MONTH);

  const allowedTabs = React.useMemo(() => {
    const list: string[] = [];
    if (canViewCollections) {
      list.push('student-billing');
      list.push('group-collection');
    }
    if (canViewDailyLedger) list.push('daily-ledger');
    if (canViewCollections) list.push('payments-history');
    if (canViewPayouts) {
      list.push('teacher-dues');
      list.push('assistant-dues');
    }
    if (canViewOtherRevenues) list.push('other-revenues');
    if (canViewExpenses) list.push('expenses');
    return list;
  }, [canViewCollections, canViewDailyLedger, canViewExpenses, canViewOtherRevenues, canViewPayouts]);

  const rawTab = searchParams.get('tab');
  const activeTab =
    rawTab && VALID_FINANCE_TABS.has(rawTab) && allowedTabs.includes(rawTab)
      ? rawTab
      : allowedTabs[0] ?? 'student-billing';
  const rawMonth = searchParams.get('yearMonth');
  const initialYearMonth =
    rawMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)
      ? rawMonth
      : getCurrentYearMonth();
  const rawPaymentStatus = searchParams.get('paymentStatus');
  const paymentStatusFilter =
    rawPaymentStatus && VALID_PAYMENT_FILTERS.has(rawPaymentStatus)
      ? (rawPaymentStatus as StudentBillingPaymentStatus)
      : undefined;
  const rawPaymentScope = searchParams.get('paymentScope');
  const paymentScopeFilter =
    rawPaymentScope && VALID_PAYMENT_SCOPES.has(rawPaymentScope)
      ? (rawPaymentScope as StudentBillingPaymentScope)
      : undefined;

  const handlePaymentStatusChange = (nextStatus?: StudentBillingPaymentStatus) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextStatus) {
          next.set('paymentStatus', nextStatus);
        } else {
          next.delete('paymentStatus');
          next.delete('paymentScope');
        }
        return next;
      },
      { replace: true },
    );
  };

  const handlePaymentScopeChange = (nextScope?: StudentBillingPaymentScope) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextScope && nextScope !== StudentBillingPaymentScope.SUBSCRIPTION) {
          next.set('paymentScope', nextScope);
        } else {
          next.delete('paymentScope');
        }
        return next;
      },
      { replace: true },
    );
  };

  const handleTabChange = (nextTab: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', nextTab);
        return next;
      },
      { replace: true },
    );
  };

  const [yearMonth, setYearMonth] = React.useState(initialYearMonth);
  const [selectedGroupId, setSelectedGroupId] = React.useState(
    () => searchParams.get('groupId') ?? '',
  );
  const rawDate = searchParams.get('date');
  const initialDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
  const [selectedDate, setSelectedDate] = React.useState(initialDate);

  const handleSelectCollectionGroup = (nextGroupId: string) => {
    setSelectedGroupId(nextGroupId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextGroupId) {
          next.set('groupId', nextGroupId);
        } else {
          next.delete('groupId');
        }
        return next;
      },
      { replace: true },
    );
  };
  const [closeConfirmOpen, setCloseConfirmOpen] = React.useState(false);
  const [activeReceipt, setActiveReceipt] = React.useState<PaymentRow | null>(null);
  const [auditOpen, setAuditOpen] = React.useState(false);
  const [auditStudentId, setAuditStudentId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (rawMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) && rawMonth !== yearMonth) {
      setYearMonth(rawMonth);
      setSelectedDate('');
    }
    // Sync only when URL query yearMonth changes externally
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawMonth]);

  const handleYearMonthChange = (nextYearMonth: string) => {
    setYearMonth(nextYearMonth);
    setSelectedDate('');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('yearMonth', nextYearMonth);
        next.delete('date');
        return next;
      },
      { replace: true },
    );
  };

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextDate && /^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
          next.set('date', nextDate);
        } else {
          next.delete('date');
        }
        return next;
      },
      { replace: true },
    );
  };

  const { data: lookups } = useQuery<FinanceLookups>({
    queryKey: ['finance', 'lookups'],
    queryFn: async () => (await apiClient.get('/finance/lookups')).data,
  });

  const { data: summary } = useQuery<MonthExecutiveSummary>({
    queryKey: ['finance', 'month-summary', yearMonth],
    queryFn: async () =>
      (await apiClient.get('/finance/month-summary', { params: { yearMonth } })).data,
  });

  const closeMonthMutation = useMutation({
    mutationFn: async () => apiClient.post('/finance/close-month', { yearMonth }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      setCloseConfirmOpen(false);
      notify(
        `تم إغلاق شهر ${formatYearMonthAr(yearMonth)} مالياً وتجميد الأسعار التاريخية بنجاح`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const teachersDuesAmount = summary?.teachers.totalDues ?? 0;
  const assistantsDuesAmount = summary?.assistants.totalDues ?? 0;
  const staffTotalDues = teachersDuesAmount + assistantsDuesAmount;
  const staffRemaining =
    (summary?.teachers.remainingBalance ?? 0) +
    (summary?.assistants.remainingBalance ?? 0);
  const centerDuesAmount = summary?.centerDues ?? summary?.netCenterProfit ?? 0;
  const otherRevenuesAmount = summary?.otherRevenues?.totalAmount ?? 0;
  const expensesAmount = summary?.expenses.totalAmount ?? 0;
  const teachersPaidOutAmount = summary?.teachers.totalPaidOut ?? 0;
  const assistantsPaidOutAmount = summary?.assistants.totalPaidOut ?? 0;
  const totalOutflowAmount = Number(
    (expensesAmount + teachersPaidOutAmount + assistantsPaidOutAmount).toFixed(2),
  );
  const netProfitAmount =
    summary?.netProfitAfterExpenses ??
    centerDuesAmount + otherRevenuesAmount - expensesAmount - assistantsPaidOutAmount;

  return (
    <div className="space-y-6">
      <PageHeader
        title="الإدارة المالية والمحاسبية الشاملة"
        description="احتساب الحضور الفعلي للطلاب، الإيصالات، نسب المدرسين والمساعدين، المصروفات، والإغلاق الشهري"
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <MonthPicker
              value={yearMonth}
              onChange={handleYearMonthChange}
            />
            {summary?.isMonthClosed && (
              <Badge variant="purple" className="gap-1 whitespace-nowrap">
                <Lock className="h-3 w-3" />
                مغلق
              </Badge>
            )}

            {canViewCollections && (
              <Button
                variant="primary"
                onClick={() => {
                  setAuditStudentId(null);
                  setAuditOpen(true);
                }}
                className="gap-1.5 font-bold"
              >
                <UserSearch className="h-4 w-4" />
                فحص سريع لطالب
              </Button>
            )}

            {canCloseMonth && (
              <Button
                variant="danger"
                disabled={summary?.isMonthClosed}
                onClick={() => setCloseConfirmOpen(true)}
                className="gap-1.5"
              >
                <Lock className="h-4 w-4" />
                إغلاق الشهر مالياً
              </Button>
            )}
          </div>
        }
      />

      {/* شريط الفلترة اليومية داخل الشهر */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm no-print">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
            <CalendarDays className="h-4 w-4 text-primary" />
            <span>عرض ومتابعة حركات يوم محدد:</span>
          </div>
          <DatePicker
            value={selectedDate}
            onChange={handleDateChange}
            placeholder="تحديد يوم معين بالشهر..."
            className="w-56"
          />
          <Button
            variant={selectedDate === getTodayIsoDate() ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              const today = getTodayIsoDate();
              const isTogglingOff = selectedDate === today;
              handleDateChange(isTogglingOff ? '' : today);
              if (activeTab === 'student-billing') {
                handleTabChange('daily-ledger');
              }
            }}
            className="h-10 gap-1.5 text-xs font-bold"
          >
            <CalendarDays className="h-4 w-4" />
            حركات اليوم
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {selectedDate ? (
            <>
              <Badge variant="info" className="gap-1.5 px-2.5 py-1 text-xs">
                <span>
                  حركات {formatYearMonthAr(yearMonth)} ليوم: {formatDateAr(selectedDate)}
                </span>
              </Badge>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleDateChange('')}
                className="h-8 text-xs text-muted-foreground hover:text-foreground"
              >
                عرض كل الشهر
              </Button>
            </>
          ) : (
            <span className="text-muted-foreground">
              يتم الآن عرض إجمالي حركات شهر{' '}
              <strong className="text-foreground">{formatYearMonthAr(yearMonth)}</strong>
            </span>
          )}
        </div>
      </div>

      {/* توضيح مبسّط لطريقة الحساب */}
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-2.5 text-xs text-emerald-950 dark:text-emerald-200 no-print">
        <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <p className="leading-relaxed">
          <strong className="font-extrabold">توضيح بسيط:</strong> نصيب المدرسين ونصيب السنتر وصافي الربح بيتحسبوا على{' '}
          <strong className="font-extrabold">الفلوس اللي الطلاب دفعوها فعلياً بس</strong>، وبيتحدثوا تلقائياً أول ما تسجل أي إيصال دفع.
        </p>
      </div>

      <div
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 no-print ${
          canViewFullFinance
            ? 'lg:grid-cols-3'
            : canViewPayouts || canViewExpenses
              ? 'lg:grid-cols-4'
              : 'lg:grid-cols-2'
        }`}
      >
        {canViewCollections && (
          <>
            <StatCard
              title={`إجمالي اشتراكات الطلاب (${formatYearMonthAr(yearMonth)})`}
              value={formatCurrency(summary?.students.totalDue ?? 0)}
              subtitle={`باقي على الطلاب: ${formatCurrency(summary?.students.remainingBalance ?? 0)}`}
              icon={GraduationCap}
              tone="primary"
            />
            <StatCard
              title="إجمالي المحصّل من الطلاب"
              value={formatCurrency(summary?.students.totalPaid ?? 0)}
              subtitle="الفلوس اللي الطلاب دفعوها فعلياً"
              icon={Wallet}
              tone="success"
            />
          </>
        )}
        {canViewPayouts && (
          <StatCard
            title="مستحقات المدرسين والمساعدين"
            value={formatCurrency(staffTotalDues)}
            subtitle={`مدرسين ${formatCurrency(teachersDuesAmount)} + مساعدين ${formatCurrency(assistantsDuesAmount)} (باقي لهم: ${formatCurrency(staffRemaining)})`}
            icon={Users}
            tone="purple"
          />
        )}
        {canViewFullFinance && (
          <StatCard
            title="نصيب السنتر من المحصّل"
            value={formatCurrency(summary?.centerDues ?? summary?.netCenterProfit ?? 0)}
            subtitle="بعد خصم نصيب المدرسين من الفلوس المحصّلة"
            icon={Building2}
            tone="primary"
          />
        )}
        {canViewExpenses && (
          <StatCard
            title={
              canViewFullFinance || canViewPayouts
                ? 'إجمالي المنصرف والمصروفات'
                : 'مصروفات السنتر الشهرية'
            }
            value={formatCurrency(
              canViewFullFinance || canViewPayouts
                ? totalOutflowAmount
                : expensesAmount,
            )}
            subtitle={
              canViewFullFinance || canViewPayouts
                ? `مصروفات ${formatCurrency(expensesAmount)} + مدرسين ${formatCurrency(teachersPaidOutAmount)} + مساعدين ${formatCurrency(assistantsPaidOutAmount)}`
                : 'إيجار ومرافق ومستلزمات وإدارة'
            }
            icon={Building2}
            tone="warning"
          />
        )}
        {canViewFullFinance && (
          <StatCard
            title="صافي ربح السنتر"
            value={formatCurrency(netProfitAmount)}
            subtitle={
              otherRevenuesAmount > 0
                ? `نصيب السنتر ${formatCurrency(centerDuesAmount)} + إيرادات إضافية ${formatCurrency(otherRevenuesAmount)} − صرف مساعدين ${formatCurrency(assistantsPaidOutAmount)} − مصروفات ${formatCurrency(expensesAmount)}`
                : `نصيب السنتر ${formatCurrency(centerDuesAmount)} − صرف مساعدين ${formatCurrency(assistantsPaidOutAmount)} − مصروفات ${formatCurrency(expensesAmount)}`
            }
            icon={TrendingUp}
            tone={netProfitAmount >= 0 ? 'success' : 'danger'}
          />
        )}
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="no-print">
          {canViewCollections && (
            <>
              <TabsTrigger value="student-billing">
                <GraduationCap className="h-4 w-4" />
                تحصيل ومستحقات الطلاب
              </TabsTrigger>
              <TabsTrigger value="group-collection">
                <Layers className="h-4 w-4" />
                تحصيل مجموعة (جماعي)
              </TabsTrigger>
            </>
          )}
          {canViewDailyLedger && (
            <TabsTrigger value="daily-ledger">
              <CalendarDays className="h-4 w-4" />
              سجل اليومية (باليوم)
            </TabsTrigger>
          )}
          {canViewCollections && (
            <TabsTrigger value="payments-history">
              <Receipt className="h-4 w-4" />
              سجل الإيصالات والمدفوعات
            </TabsTrigger>
          )}
          {canViewPayouts && (
            <>
              <TabsTrigger value="teacher-dues">
                <Users className="h-4 w-4" />
                مستحقات وصرفيات المدرسين
              </TabsTrigger>
              <TabsTrigger value="assistant-dues">
                <UserCheck className="h-4 w-4" />
                مستحقات وصرفيات المساعدين
              </TabsTrigger>
            </>
          )}
          {canViewOtherRevenues && (
            <TabsTrigger value="other-revenues">
              <Coins className="h-4 w-4" />
              إيرادات إضافية
            </TabsTrigger>
          )}
          {canViewExpenses && (
            <TabsTrigger value="expenses">
              <Building2 className="h-4 w-4" />
              مصروفات السنتر
            </TabsTrigger>
          )}
        </TabsList>

        {canViewCollections && (
          <>
            <TabsContent value="student-billing">
              <StudentBillingTab
                yearMonth={yearMonth}
                isMonthClosed={Boolean(summary?.isMonthClosed)}
                lookups={lookups}
                paymentStatus={paymentStatusFilter}
                onPaymentStatusChange={handlePaymentStatusChange}
                paymentScope={paymentScopeFilter}
                onPaymentScopeChange={handlePaymentScopeChange}
                onShowReceipt={(r) => setActiveReceipt(r)}
                onInspectStudent={(studentId) => {
                  setAuditStudentId(studentId);
                  setAuditOpen(true);
                }}
              />
            </TabsContent>
            <TabsContent value="group-collection">
              <GroupCollectionTab
                yearMonth={yearMonth}
                selectedGroupId={selectedGroupId}
                onSelectGroup={handleSelectCollectionGroup}
                lookups={lookups}
                onShowReceipt={(r) => setActiveReceipt(r)}
                onInspectStudent={(studentId) => {
                  setAuditStudentId(studentId);
                  setAuditOpen(true);
                }}
              />
            </TabsContent>
          </>
        )}
        {canViewDailyLedger && (
          <TabsContent value="daily-ledger">
            <DailyLedgerTab
              yearMonth={yearMonth}
              selectedDate={selectedDate}
              onSelectDate={handleDateChange}
            />
          </TabsContent>
        )}
        {canViewCollections && (
          <TabsContent value="payments-history">
            <PaymentsHistoryTab
              yearMonth={yearMonth}
              isMonthClosed={Boolean(summary?.isMonthClosed)}
              selectedDate={selectedDate}
              onClearDate={() => handleDateChange('')}
              onShowReceipt={(r) => setActiveReceipt(r)}
            />
          </TabsContent>
        )}
        {canViewPayouts && (
          <>
            <TabsContent value="teacher-dues">
              <TeacherDuesTab
                yearMonth={yearMonth}
                selectedDate={selectedDate}
                isMonthClosed={Boolean(summary?.isMonthClosed)}
                lookups={lookups}
              />
            </TabsContent>
            <TabsContent value="assistant-dues">
              <AssistantDuesTab
                yearMonth={yearMonth}
                selectedDate={selectedDate}
                isMonthClosed={Boolean(summary?.isMonthClosed)}
                lookups={lookups}
              />
            </TabsContent>
          </>
        )}
        {canViewOtherRevenues && (
          <TabsContent value="other-revenues">
            <OtherRevenuesTab
              yearMonth={yearMonth}
              selectedDate={selectedDate}
              onClearDate={() => handleDateChange('')}
              isMonthClosed={Boolean(summary?.isMonthClosed)}
            />
          </TabsContent>
        )}
        {canViewExpenses && (
          <TabsContent value="expenses">
            <ExpensesTab
              yearMonth={yearMonth}
              selectedDate={selectedDate}
              onClearDate={() => handleDateChange('')}
              isMonthClosed={Boolean(summary?.isMonthClosed)}
            />
          </TabsContent>
        )}
      </Tabs>

      <ReceiptPrintModal
        receipt={activeReceipt}
        onClose={() => setActiveReceipt(null)}
      />

      <CloseMonthModal
        open={closeConfirmOpen}
        onOpenChange={setCloseConfirmOpen}
        yearMonth={yearMonth}
        isLoading={closeMonthMutation.isPending}
        onConfirm={() => closeMonthMutation.mutate()}
      />

      <StudentFinanceAuditModal
        open={auditOpen}
        onOpenChange={setAuditOpen}
        initialStudentId={auditStudentId}
        currentYearMonth={yearMonth}
        lookups={lookups}
        onReceiptCreated={(r) => setActiveReceipt(r)}
      />
    </div>
  );
}
