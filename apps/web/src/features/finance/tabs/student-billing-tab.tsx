import * as React from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Banknote, Lock, MessageCircle, PencilLine, RotateCcw, UserSearch } from 'lucide-react';
import {
  DEFAULT_PAGE_SIZE,
  PaginatedResult,
  PERMISSIONS,
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import {
  Badge,
  Button,
  Select,
  ServerDataTable,
  TableColumn,
  useToast,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { useDebounce } from '@/hooks/use-debounce';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency } from '@/lib/formatters';
import {
  FinanceLookups,
  GroupCollectionSheetResponse,
  PaymentRow,
  StudentMonthlyRecordRow,
} from '../finance.types';
import { ReversePaymentConfirmModal, ReversePaymentTarget } from '../modals/reverse-payment-confirm-modal';
import { CollectPaymentModal } from '../modals/collect-payment-modal';
import { OverrideStudentDueModal } from '../modals/override-student-due-modal';

interface StudentBillingTabProps {
  yearMonth: string;
  isMonthClosed?: boolean;
  lookups?: FinanceLookups;
  paymentStatus?: StudentBillingPaymentStatus;
  onPaymentStatusChange?: (status?: StudentBillingPaymentStatus) => void;
  paymentScope?: StudentBillingPaymentScope;
  onPaymentScopeChange?: (scope?: StudentBillingPaymentScope) => void;
  onShowReceipt: (receipt: PaymentRow) => void;
  onInspectStudent?: (studentId: string) => void;
}

const STUDENT_SCOPE_DESCRIPTIONS: Record<StudentBillingPaymentStatus, string> = {
  [StudentBillingPaymentStatus.PARTIAL]:
    'تُعرض جميع اشتراكات الطلاب الذين سددوا جزءاً من إجمالي مستحقات الشهر (سواء بدفع جزئي لاشتراك أو بسداد بعض مجموعاتهم فقط) ولا يزال عليهم باقي، مرتّبة حسب الطالب.',
  [StudentBillingPaymentStatus.UNPAID]:
    'تُعرض جميع اشتراكات الطلاب الذين لم يسددوا أي مبلغ خلال هذا الشهر بعد، مرتّبة حسب الطالب.',
  [StudentBillingPaymentStatus.PAID]:
    'تُعرض جميع اشتراكات الطلاب المسددين لكل مجموعاتهم بالكامل في هذا الشهر، مرتّبة حسب الطالب.',
  [StudentBillingPaymentStatus.ALL_DUE]:
    'تُعرض جميع اشتراكات الطلاب الذين عليهم مبالغ متبقية (دفع جزئي أو لم يسدد)، مرتّبة حسب الطالب.',
};

export function StudentBillingTab({
  yearMonth,
  lookups,
  paymentStatus,
  onPaymentStatusChange,
  paymentScope,
  onPaymentScopeChange,
  onShowReceipt,
  onInspectStudent,
}: StudentBillingTabProps) {
  const { hasPermission } = useAuth();
  const canCollect = hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);

  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [groupId, setGroupId] = React.useState('');
  const [internalPaymentStatus, setInternalPaymentStatus] = React.useState<
    StudentBillingPaymentStatus | undefined
  >(paymentStatus);
  const [internalPaymentScope, setInternalPaymentScope] = React.useState<
    StudentBillingPaymentScope | undefined
  >(paymentScope);

  React.useEffect(() => {
    setInternalPaymentStatus(paymentStatus);
    setPage(1);
  }, [paymentStatus]);

  React.useEffect(() => {
    setInternalPaymentScope(paymentScope);
    setPage(1);
  }, [paymentScope]);

  const activePaymentStatus = onPaymentStatusChange ? paymentStatus : internalPaymentStatus;
  const activePaymentScope = onPaymentScopeChange ? paymentScope : internalPaymentScope;

  const updatePaymentStatus = (nextStatus?: StudentBillingPaymentStatus) => {
    if (onPaymentStatusChange) {
      onPaymentStatusChange(nextStatus);
    } else {
      setInternalPaymentStatus(nextStatus);
      if (!nextStatus) {
        setInternalPaymentScope(undefined);
      }
    }
    setPage(1);
  };

  const updatePaymentScope = (nextScope?: StudentBillingPaymentScope) => {
    const normalized =
      nextScope === StudentBillingPaymentScope.STUDENT
        ? StudentBillingPaymentScope.STUDENT
        : undefined;
    if (onPaymentScopeChange) {
      onPaymentScopeChange(normalized);
    } else {
      setInternalPaymentScope(normalized);
    }
    setPage(1);
  };

  const { notify } = useToast();
  const [reverseTarget, setReverseTarget] = React.useState<ReversePaymentTarget | null>(null);
  const { mutate: loadReversiblePayments, isPending: isLoadingReversal } = useMutation({
    mutationFn: async (record: StudentMonthlyRecordRow) => {
      const { data: sheet } = await apiClient.get<GroupCollectionSheetResponse>('/finance/group-collection', {
        params: { groupId: record.groupId, yearMonth: record.yearMonth },
      });
      const student = sheet.students.find((row) => row.studentId === record.studentId);
      const payments = (student?.payments ?? []).filter((payment) =>
        payment.amount > 0 && !payment.isReversed && (!record.isClosed || payment.isClosedAdjustment));
      return { studentName: record.studentName, studentCode: record.studentCode, groupName: record.groupName, payments };
    },
    onSuccess: (target) => {
      if (target.payments.length) setReverseTarget(target);
      else notify('لا توجد إيصالات قابلة للتراجع لهذا الطالب في المجموعة والشهر المحددين.', 'error');
    },
    onError: (error) => notify(extractErrorMessage(error), 'error'),
  });

  const [collectOpen, setCollectOpen] = React.useState(false);
  const [selectedRecord, setSelectedRecord] =
    React.useState<StudentMonthlyRecordRow | null>(null);
  const [overrideDueRecord, setOverrideDueRecord] =
    React.useState<StudentMonthlyRecordRow | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [yearMonth]);

  const { data, isLoading } = useQuery<PaginatedResult<StudentMonthlyRecordRow>>({
    queryKey: [
      'finance',
      'student-records',
      yearMonth,
      page,
      limit,
      debouncedSearch,
      groupId,
      activePaymentStatus,
      activePaymentScope,
    ],
    queryFn: async () =>
      (
        await apiClient.get('/finance/student-records', {
          params: {
            yearMonth,
            page,
            limit,
            search: debouncedSearch || undefined,
            groupId: groupId || undefined,
            paymentStatus: activePaymentStatus || undefined,
            paymentScope:
              activePaymentStatus && activePaymentScope === StudentBillingPaymentScope.STUDENT
                ? StudentBillingPaymentScope.STUDENT
                : undefined,
          },
        })
      ).data,
  });

  const overdueWhatsappMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post<{
          queuedCount: number;
          estimatedMinMinutes: number;
          estimatedMaxMinutes: number;
        }>('/whatsapp/messages/enqueue-overdue', {
          yearMonth,
          groupId: groupId || undefined,
        })
      ).data,
    onSuccess: (summary) => {
      if (summary.queuedCount === 0) {
        notify('لا توجد رسائل متأخرات جديدة لإضافتها (ربما أُرسلت اليوم بالفعل أو لا توجد أرقام)', 'info');
        return;
      }
      notify(
        `تمت إضافة ${summary.queuedCount} تذكير متأخرات لطابور واتساب الآمن (${summary.estimatedMinMinutes}–${summary.estimatedMaxMinutes} دقيقة)`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const columns = React.useMemo<TableColumn<StudentMonthlyRecordRow>[]>(() => {
    const cols: TableColumn<StudentMonthlyRecordRow>[] = [
      {
        key: 'student',
        header: 'الطالب',
        render: (r) => (
          <div>
            <div className="font-bold text-foreground text-xs">{r.studentName}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {r.studentCode}
              {r.studentPhone ? ` • ${r.studentPhone}` : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'group',
        header: 'المجموعة',
        render: (r) => (
          <div className="max-w-[155px]">
            <div className="font-semibold text-foreground text-xs truncate" title={r.groupName}>
              {r.groupName}
            </div>
            <span className="inline-block rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
              {r.groupCode}
            </span>
          </div>
        ),
      },
      {
        key: 'attendance',
        header: 'الحصص / الحضور',
        render: (r) => (
          <div className="text-xs space-y-0.5">
            <span className="font-bold text-foreground">
              {r.eligibleSessions} حصة
            </span>
            <div className="text-[11px] text-muted-foreground">
              حضور {r.presentCount} • غياب {r.absentCount} • إذن {r.excusedCount}
            </div>
          </div>
        ),
      },
      {
        key: 'sessionPrice',
        header: 'سعر الحصة',
        render: (r) => (
          <div>
            <span className="font-medium text-xs">{formatCurrency(r.sessionPriceSnapshot)}</span>
          </div>
        ),
      },
      {
        key: 'totalDue',
        header: 'المستحق',
        className: 'font-bold text-xs',
        render: (r) => formatCurrency(r.totalDue),
      },
      {
        key: 'totalPaid',
        header: 'المدفوع',
        className: 'font-semibold text-emerald-600 dark:text-emerald-400 text-xs',
        render: (r) => formatCurrency(r.totalPaid),
      },
      {
        key: 'remaining',
        header: 'المتبقي',
        render: (r) => {
          const creditBalance = Math.round((r.totalPaid - r.totalDue) * 100) / 100;
          if (r.remainingBalance > 0) {
            return (
              <Badge variant="danger" className="font-bold">
                {formatCurrency(r.remainingBalance)}
              </Badge>
            );
          }
          if (creditBalance > 0.009) {
            return (
              <Badge
                variant="warning"
                className="font-bold"
                title="المبلغ المدفوع يتجاوز المستحق (رصيد دائن / دفعة على اشتراك ملغي)"
              >
                فائض +{formatCurrency(creditBalance)}
              </Badge>
            );
          }
          if (r.totalDue <= 0.009 && r.totalPaid <= 0.009) {
            return <Badge variant="neutral">معفى / 0</Badge>;
          }
          return <Badge variant="success">خالص</Badge>;
        },
      },
      {
        key: 'teacherShare',
        header: 'نصيب المدرس',
        className: 'whitespace-nowrap text-xs',
        render: (r) => {
          if (r.isPerSessionSplit || r.shareSource === 'PER_SESSION') {
            return (
              <Badge
                variant="purple"
                className="text-[10px]"
                title="توزيع هذه المجموعة بمبلغ ثابت لكل حصة منفذة"
              >
                بالحصة{r.sessionRate ? ` (${formatCurrency(r.sessionRate)})` : ''}
              </Badge>
            );
          }
          if (r.teacherAmount === null || r.teacherAmount === undefined) {
            return <span className="text-muted-foreground">—</span>;
          }
          const isExpected = r.shareSource === 'EXPECTED';
          return (
            <div
              title={
                isExpected
                  ? 'نصيب المدرس المتوقع عند سداد المستحق بالكامل حسب سياسة المجموعة'
                  : 'نصيب المدرس الفعلي من المبلغ المدفوع'
              }
            >
              <span
                className={
                  isExpected
                    ? 'font-bold text-violet-600/80 dark:text-violet-400/80'
                    : 'font-extrabold text-violet-700 dark:text-violet-300'
                }
              >
                {formatCurrency(r.teacherAmount)}
              </span>
              {isExpected && r.totalDue > 0 && (
                <div className="text-[10px] text-muted-foreground">متوقع</div>
              )}
            </div>
          );
        },
      },
      {
        key: 'centerShare',
        header: 'نصيب السنتر',
        className: 'whitespace-nowrap text-xs',
        render: (r) => {
          if (r.isPerSessionSplit || r.shareSource === 'PER_SESSION') {
            return (
              <span className="text-[11px] text-muted-foreground">حسب الحصص</span>
            );
          }
          if (r.centerAmount === null || r.centerAmount === undefined) {
            return <span className="text-muted-foreground">—</span>;
          }
          const isExpected = r.shareSource === 'EXPECTED';
          return (
            <div
              title={
                isExpected
                  ? 'نصيب السنتر المتوقع عند سداد المستحق بالكامل حسب سياسة المجموعة'
                  : 'نصيب السنتر الفعلي من المبلغ المدفوع'
              }
            >
              <span
                className={
                  isExpected
                    ? 'font-bold text-primary/80'
                    : 'font-extrabold text-primary'
                }
              >
                {formatCurrency(r.centerAmount)}
              </span>
              {isExpected && r.totalDue > 0 && (
                <div className="text-[10px] text-muted-foreground">متوقع</div>
              )}
            </div>
          );
        },
      },
      {
        key: 'state',
        header: 'الحالة',
        render: (r) =>
          r.isClosed ? (
            <Badge variant="purple" className="gap-1">
              <Lock className="h-3 w-3" />
              مغلق
            </Badge>
          ) : (
            <Badge variant="neutral">مفتوح</Badge>
          ),
      },
    ];

    if (canCollect || onInspectStudent) {
      cols.push({
        key: 'actions',
        header: 'إجراءات',
        className: 'text-left pl-2',
        render: (r) => (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {onInspectStudent && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2 text-xs font-semibold"
                title="فحص سريع لجميع شهور ومجموعات الطالب"
                onClick={() => onInspectStudent(r.studentId)}
              >
                <UserSearch className="h-3.5 w-3.5 text-primary" />
                <span className="hidden 2xl:inline">فحص</span>
              </Button>
            )}
            {canCollect && (
              <Button
                size="sm"
                variant={r.remainingBalance > 0 ? 'primary' : 'outline'}
                className="h-8 gap-1 px-2.5 text-xs font-semibold"
                onClick={() => {
                  setSelectedRecord(r);
                  setCollectOpen(true);
                }}
              >
                <Banknote className="h-3.5 w-3.5" />
                {r.isClosed ? 'متأخرات' : 'تحصيل'}
              </Button>
            )}
            {canCollect && !r.isClosed && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2 text-xs"
                title="تعديل المبلغ المستحق لهذا الشهر فقط (مثلاً نص شهر)"
                onClick={() => setOverrideDueRecord(r)}
              >
                <PencilLine className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">تعديل المستحق</span>
              </Button>
            )}
            {canCollect && r.totalPaid > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2 text-xs"
                isLoading={isLoadingReversal}
                onClick={() => loadReversiblePayments(r)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                تراجع عن تحصيل
              </Button>
            )}
          </div>
        ),
      });
    }

    return cols;
  }, [canCollect, onInspectStudent, isLoadingReversal, loadReversiblePayments]);

  return (
    <div className="space-y-4">
      {activePaymentStatus && activePaymentScope === StudentBillingPaymentScope.STUDENT && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground">
          <div className="space-y-0.5">
            <span className="font-extrabold text-primary">نطاق التصفية: على مستوى الطالب ككل</span>
            <p className="text-[11px] text-muted-foreground">
              {STUDENT_SCOPE_DESCRIPTIONS[activePaymentStatus]}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-[11px]"
            onClick={() => updatePaymentScope(StudentBillingPaymentScope.SUBSCRIPTION)}
          >
            التبديل لفلتر الاشتراك الفردي
          </Button>
        </div>
      )}
      <ServerDataTable
        columns={columns}
        data={data?.data ?? []}
        meta={data?.meta}
        isLoading={isLoading}
        rowKey={(r) => r.id}
        onRowClick={
          canCollect
            ? (r) => {
                setSelectedRecord(r);
                setCollectOpen(true);
              }
            : undefined
        }
        searchPlaceholder="ابحث باسم الطالب أو الكود أو الهاتف أو اسم المجموعة..."
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        page={page}
        onPageChange={setPage}
        limit={limit}
        onLimitChange={(l) => {
          setLimit(l);
          setPage(1);
        }}
        emptyTitle="لا توجد سجلات مستحقات طلاب لهذا الشهر"
        emptyDescription="اضغط «إعادة احتساب الشهر» لتوليد وتحديث مستحقات الطلاب حسب حصص المجموعة المنفذة."
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              searchable
              clearable
              searchPlaceholder="ابحث في المجموعات..."
              placeholder="كل المجموعات الدراسية"
              value={groupId}
              onChange={(e) => {
                setGroupId(e.target.value);
                setPage(1);
              }}
              options={(lookups?.groups ?? []).map((g) => ({
                value: g.id,
                label: `${g.name} (${g.code})`,
              }))}
              className="w-52"
            />
            <Select
              aria-label="تصفية حالة السداد"
              value={activePaymentStatus ?? ''}
              onChange={(e) => {
                const nextVal = e.target.value as StudentBillingPaymentStatus | '';
                updatePaymentStatus(nextVal || undefined);
              }}
              options={[
                { value: '', label: 'كل حالات السداد' },
                { value: StudentBillingPaymentStatus.PARTIAL, label: 'دفع جزئي (استكمال المتبقي)' },
                { value: StudentBillingPaymentStatus.UNPAID, label: 'لم يسدد إطلاقاً' },
                { value: StudentBillingPaymentStatus.ALL_DUE, label: 'كل المتأخرات' },
                { value: StudentBillingPaymentStatus.PAID, label: 'مسدد بالكامل' },
              ]}
              className="w-52"
            />
            {activePaymentStatus && (
              <Select
                aria-label="نطاق تصفية السداد"
                value={activePaymentScope ?? StudentBillingPaymentScope.SUBSCRIPTION}
                onChange={(e) => {
                  const nextScope = e.target.value as StudentBillingPaymentScope;
                  updatePaymentScope(nextScope);
                }}
                options={[
                  { value: StudentBillingPaymentScope.SUBSCRIPTION, label: 'نطاق: حسب الاشتراك' },
                  { value: StudentBillingPaymentScope.STUDENT, label: 'نطاق: حسب الطالب ككل' },
                ]}
                className="w-44"
              />
            )}
            {(groupId || activePaymentStatus || search) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setGroupId('');
                  updatePaymentStatus(undefined);
                  updatePaymentScope(undefined);
                  setSearch('');
                  setPage(1);
                }}
                className="gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                مسح الفلاتر
              </Button>
            )}
          </div>
        }
        actions={
          canCollect ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-9 gap-1.5 border-emerald-500/40 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                isLoading={overdueWhatsappMutation.isPending}
                onClick={() => overdueWhatsappMutation.mutate()}
              >
                <MessageCircle className="h-4 w-4" />
                تذكير المتأخرات واتساب
              </Button>
              <Button
                size="sm"
                variant="success"
                className="h-9 gap-1.5 px-3.5 text-xs font-semibold shadow-sm"
                onClick={() => {
                  setSelectedRecord(null);
                  setCollectOpen(true);
                }}
              >
                <Banknote className="h-4 w-4" />
                تحصيل مستحقات طالب
              </Button>
            </div>
          ) : null
        }
      />

      <ReversePaymentConfirmModal target={reverseTarget} onClose={() => setReverseTarget(null)} />

      <OverrideStudentDueModal
        record={overrideDueRecord}
        onClose={() => setOverrideDueRecord(null)}
      />

      <CollectPaymentModal
        open={collectOpen}
        onOpenChange={setCollectOpen}
        yearMonth={yearMonth}
        presetRecord={selectedRecord}
        lookups={lookups}
        onReceiptCreated={onShowReceipt}
      />
    </div>
  );
}
