import * as React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CalendarRange,
  CheckCircle2,
  ExternalLink,
  Filter,
  Lock,
  UserSearch,
  XCircle,
} from 'lucide-react';
import { PERMISSIONS } from '@edu-center/shared';
import { Badge, Button, Modal, Select } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import {
  StudentMonthlyBreakdownItem,
  StudentMonthOverviewItem,
  StudentProfileData,
} from '@/features/students/students.types';
import { apiClient } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';
import { FinanceLookups, PaymentRow } from '../finance.types';
import {
  CollectPaymentModal,
  PresetStudentPaymentTarget,
} from './collect-payment-modal';

type AuditViewFilter = 'ALL' | 'UNPAID' | 'CURRENT_MONTH';

interface StudentFinanceAuditModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialStudentId?: string | null;
  currentYearMonth: string;
  lookups?: FinanceLookups;
  onReceiptCreated: (receipt: PaymentRow) => void;
}

interface FilteredMonthEntry {
  yearMonth: string;
  isClosed: boolean;
  groups: StudentMonthlyBreakdownItem[];
  totalDue: number;
  totalPaid: number;
  remaining: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function getGroupPaymentBadge(g: StudentMonthlyBreakdownItem) {
  if (g.totalDue <= 0.009) {
    return <Badge variant="neutral">بدون مستحقات</Badge>;
  }
  if (g.remaining <= 0.009) {
    return (
      <Badge variant="success" className="gap-1">
        <CheckCircle2 className="h-3 w-3" />
        مدفوعة بالكامل
      </Badge>
    );
  }
  if (g.totalPaid > 0.009) {
    return (
      <Badge variant="warning" className="gap-1">
        <AlertTriangle className="h-3 w-3" />
        سداد جزئي
      </Badge>
    );
  }
  return (
    <Badge variant="danger" className="gap-1">
      <XCircle className="h-3 w-3" />
      لم تُدفع
    </Badge>
  );
}

function getMonthStatusBadge(m: FilteredMonthEntry) {
  if (m.totalDue <= 0.009) {
    return <Badge variant="neutral">لا توجد مستحقات</Badge>;
  }
  if (m.remaining <= 0.009) {
    return <Badge variant="success">مسدد بالكامل</Badge>;
  }
  if (m.totalPaid > 0.009) {
    return <Badge variant="warning">سداد جزئي</Badge>;
  }
  return <Badge variant="danger">غير مسدد</Badge>;
}

export function StudentFinanceAuditModal({
  open,
  onOpenChange,
  initialStudentId,
  currentYearMonth,
  lookups,
  onReceiptCreated,
}: StudentFinanceAuditModalProps) {
  const { hasPermission } = useAuth();
  const canCollect = hasPermission(PERMISSIONS.FINANCE_COLLECT_PAYMENT);

  const [selectedStudentId, setSelectedStudentId] = React.useState<string>('');
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>('');
  const [viewFilter, setViewFilter] = React.useState<AuditViewFilter>('ALL');

  const [collectOpen, setCollectOpen] = React.useState(false);
  const [collectYearMonth, setCollectYearMonth] = React.useState(currentYearMonth);
  const [collectTarget, setCollectTarget] =
    React.useState<PresetStudentPaymentTarget | null>(null);

  React.useEffect(() => {
    if (open) {
      if (initialStudentId) {
        setSelectedStudentId(initialStudentId);
      }
      setSelectedGroupId('');
      setViewFilter('ALL');
    }
  }, [open, initialStudentId]);

  const { data: profile, isLoading, isFetching } = useQuery<StudentProfileData>({
    queryKey: ['student-profile', selectedStudentId, currentYearMonth],
    queryFn: async () =>
      (
        await apiClient.get(`/students/${selectedStudentId}/profile`, {
          params: { yearMonth: currentYearMonth },
        })
      ).data,
    enabled: open && Boolean(selectedStudentId),
  });

  // Collect all unique groups across all months & enrollments for the group filter dropdown
  const studentGroupOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const enr of profile?.enrollments ?? []) {
      map.set(enr.groupId, enr.groupName);
    }
    for (const m of profile?.monthsOverview ?? []) {
      for (const g of m.groups ?? []) {
        map.set(g.groupId, g.groupName);
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [profile]);

  // Normalize all months with their per-group breakdown (filtered by selectedGroupId if chosen)
  const allMonthEntries = React.useMemo<FilteredMonthEntry[]>(() => {
    const overview: StudentMonthOverviewItem[] = profile?.monthsOverview ?? [];
    return overview
      .map((m) => {
        const rawGroups =
          m.groups ??
          (m.yearMonth === profile?.yearMonth ? profile.monthlyBreakdown : []);
        const groups = selectedGroupId
          ? rawGroups.filter((g) => g.groupId === selectedGroupId)
          : rawGroups;

        const totalDue = round2(groups.reduce((s, g) => s + g.totalDue, 0));
        const totalPaid = round2(groups.reduce((s, g) => s + g.totalPaid, 0));
        const remaining = round2(groups.reduce((s, g) => s + g.remaining, 0));

        return {
          yearMonth: m.yearMonth,
          isClosed: m.isClosed,
          groups,
          totalDue,
          totalPaid,
          remaining,
        };
      })
      .filter((m) => m.groups.length > 0 || m.yearMonth === currentYearMonth);
  }, [profile, selectedGroupId, currentYearMonth]);

  const summary = React.useMemo(() => {
    let totalDueAll = 0;
    let totalPaidAll = 0;
    let totalRemainingAll = 0;
    let unpaidMonthsCount = 0;
    let unpaidGroupsEntriesCount = 0;

    for (const m of allMonthEntries) {
      totalDueAll += m.totalDue;
      totalPaidAll += m.totalPaid;
      totalRemainingAll += m.remaining;
      if (m.remaining > 0.009) {
        unpaidMonthsCount += 1;
      }
      for (const g of m.groups) {
        if (g.remaining > 0.009) {
          unpaidGroupsEntriesCount += 1;
        }
      }
    }

    return {
      totalDueAll: round2(totalDueAll),
      totalPaidAll: round2(totalPaidAll),
      totalRemainingAll: round2(totalRemainingAll),
      unpaidMonthsCount,
      unpaidGroupsEntriesCount,
    };
  }, [allMonthEntries]);

  const visibleMonths = React.useMemo(() => {
    if (viewFilter === 'CURRENT_MONTH') {
      return allMonthEntries.filter((m) => m.yearMonth === currentYearMonth);
    }
    if (viewFilter === 'UNPAID') {
      return allMonthEntries
        .map((m) => ({
          ...m,
          groups: m.groups.filter((g) => g.remaining > 0.009),
        }))
        .filter((m) => m.groups.length > 0);
    }
    return allMonthEntries;
  }, [allMonthEntries, viewFilter, currentYearMonth]);

  const studentOptions = React.useMemo(
    () =>
      (lookups?.students ?? []).map((s) => ({
        value: s.id,
        label: `${s.fullName} (${s.code})${s.phone ? ` — ${s.phone}` : ''}`,
      })),
    [lookups?.students],
  );

  const handleOpenCollect = (
    yearMonth: string,
    group: StudentMonthlyBreakdownItem,
  ) => {
    if (!profile) return;
    setCollectYearMonth(yearMonth);
    setCollectTarget({
      id: profile.student.id,
      fullName: profile.student.fullName,
      studentCode: profile.student.studentCode,
      groupId: group.groupId,
      groupName: group.groupName,
      remainingBalance: group.remaining,
    });
    setCollectOpen(true);
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title="الفحص السريع لحساب الطالب (كل الشهور والمجموعات)"
        description="اعرف في ثانية واحدة إيه المجموعات اللي الطالب دفعها، وإيه اللي عليه متبقي، وإيه الشهور المتأخرة بدون ما تغير الشهر من فوق"
        size="xl"
      >
        <div className="space-y-4">
          {/* شريط اختيار الطالب والفلترة السريعة */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/30 p-3.5 md:grid-cols-12">
            <div className="md:col-span-7">
              <Select
                label="اختر الطالب للفحص"
                searchable
                clearable
                searchPlaceholder="ابحث باسم الطالب أو الكود أو رقم الهاتف..."
                placeholder="اختر طالباً لعرض موقفه المالي الشامل..."
                value={selectedStudentId}
                onChange={(e) => {
                  setSelectedStudentId(e.target.value);
                  setSelectedGroupId('');
                }}
                options={studentOptions}
              />
            </div>

            <div className="md:col-span-5">
              <Select
                label="تصفية على مجموعة معينة (اختياري)"
                searchable
                clearable
                disabled={!selectedStudentId || studentGroupOptions.length === 0}
                searchPlaceholder="ابحث في مجموعات الطالب..."
                placeholder="كل مجموعات الطالب"
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                options={studentGroupOptions}
              />
            </div>
          </div>

          {!selectedStudentId ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/10 px-6 py-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <UserSearch className="h-6 w-6" />
              </div>
              <h4 className="text-sm font-extrabold text-foreground">
                اختاري اسم الطالب أو كوده من القائمة فوق
              </h4>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                هيظهرلك فوراً كشف منظم بكل الشهور والمجموعات: إيه اللي اتدفع، إيه اللي لسه متبقي، مع زر تحصيل مباشر لأي شهر متأخر.
              </p>
            </div>
          ) : isLoading ? (
            <div className="space-y-3 py-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
              <div className="h-44 animate-pulse rounded-xl bg-muted/50" />
            </div>
          ) : profile ? (
            <div className="space-y-4">
              {/* ترويسة بيانات الطالب + ملخص الموقف المالي الكلي */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-black text-foreground">
                      {profile.student.fullName}
                    </span>
                    <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                      {profile.student.studentCode}
                    </span>
                    {profile.student.gradeLevel && (
                      <Badge variant="info">{profile.student.gradeLevel}</Badge>
                    )}
                    {isFetching && (
                      <span className="text-[11px] text-muted-foreground">
                        جاري التحديث...
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {profile.student.phone ? `هاتف الطالب: ${profile.student.phone}` : ''}
                    {profile.student.phone && profile.student.guardianPhone ? ' • ' : ''}
                    {profile.student.guardianPhone
                      ? `ولي الأمر: ${profile.student.guardianPhone}`
                      : ''}
                  </p>
                </div>

                <Link
                  to={`/students/${profile.student.id}`}
                  onClick={() => onOpenChange(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-primary hover:bg-accent"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  فتح ملف الطالب الكامل
                </Link>
              </div>

              {/* 4 بطاقات ملخص واضحة جداً */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div
                  className={`rounded-xl border p-3 ${
                    summary.totalRemainingAll > 0
                      ? 'border-rose-500/35 bg-rose-500/5'
                      : 'border-emerald-500/35 bg-emerald-500/5'
                  }`}
                >
                  <span className="block text-[11px] font-bold text-muted-foreground">
                    إجمالي المتبقي (كل الشهور)
                  </span>
                  <strong
                    className={`mt-1 block text-lg font-black ${
                      summary.totalRemainingAll > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {summary.totalRemainingAll > 0
                      ? formatCurrency(summary.totalRemainingAll)
                      : 'خالص (0 ج.م)'}
                  </strong>
                </div>

                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                  <span className="block text-[11px] font-bold text-muted-foreground">
                    شهور ومجموعات متأخرة
                  </span>
                  <strong className="mt-1 block text-lg font-black text-amber-600 dark:text-amber-400">
                    {summary.unpaidMonthsCount > 0
                      ? `${summary.unpaidMonthsCount} شهر (${summary.unpaidGroupsEntriesCount} مجموعة)`
                      : 'لا توجد متأخرات'}
                  </strong>
                </div>

                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <span className="block text-[11px] font-bold text-muted-foreground">
                    إجمالي المدفوع
                  </span>
                  <strong className="mt-1 block text-lg font-black text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(summary.totalPaidAll)}
                  </strong>
                </div>

                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <span className="block text-[11px] font-bold text-muted-foreground">
                    إجمالي المستحق
                  </span>
                  <strong className="mt-1 block text-lg font-black text-foreground">
                    {formatCurrency(summary.totalDueAll)}
                  </strong>
                </div>
              </div>

              {/* أزرار التبديل السريع بين كل الشهور / المتأخرات فقط / الشهر الحالي */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-muted-foreground">
                    <Filter className="h-3.5 w-3.5" />
                    عرض:
                  </span>
                  <Button
                    size="sm"
                    variant={viewFilter === 'ALL' ? 'primary' : 'outline'}
                    className="h-8 px-3 text-xs font-bold"
                    onClick={() => setViewFilter('ALL')}
                  >
                    كل الشهور ({allMonthEntries.length})
                  </Button>
                  <Button
                    size="sm"
                    variant={viewFilter === 'UNPAID' ? 'danger' : 'outline'}
                    className="h-8 gap-1.5 px-3 text-xs font-bold"
                    onClick={() => setViewFilter('UNPAID')}
                  >
                    المتأخرات والغير مدفوع فقط
                    {summary.unpaidGroupsEntriesCount > 0 && (
                      <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">
                        {summary.unpaidGroupsEntriesCount}
                      </span>
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant={viewFilter === 'CURRENT_MONTH' ? 'primary' : 'outline'}
                    className="h-8 px-3 text-xs font-bold"
                    onClick={() => setViewFilter('CURRENT_MONTH')}
                  >
                    شهر {formatYearMonthAr(currentYearMonth)} فقط
                  </Button>
                </div>

                {selectedGroupId && (
                  <Badge variant="info" className="text-xs">
                    مفلتر على مجموعة:{' '}
                    {studentGroupOptions.find((g) => g.value === selectedGroupId)?.label}
                  </Badge>
                )}
              </div>

              {/* عرض الشهور بشكل منظم وواضح جداً */}
              <div className="max-h-[46vh] space-y-3 overflow-y-auto pl-1">
                {visibleMonths.length === 0 ? (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-6 py-8 text-center">
                    <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-600" />
                    <p className="text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                      {viewFilter === 'UNPAID'
                        ? 'ممتاز! لا توجد أي متأخرات أو مجموعات غير مدفوعة على الطالب'
                        : 'لا توجد بيانات مالية مطابقة للفلاتر المختارة'}
                    </p>
                  </div>
                ) : (
                  visibleMonths.map((month) => {
                    const isCurrent = month.yearMonth === currentYearMonth;
                    return (
                      <div
                        key={month.yearMonth}
                        className={`overflow-hidden rounded-xl border ${
                          month.remaining > 0.009
                            ? 'border-rose-500/30 bg-card'
                            : 'border-border bg-card'
                        }`}
                      >
                        {/* ترويسة الشهر */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <CalendarRange className="h-4 w-4 text-primary" />
                            <span className="text-sm font-black text-foreground">
                              {formatYearMonthAr(month.yearMonth)}
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                              {month.yearMonth}
                            </span>
                            {isCurrent && <Badge variant="info">الشهر المفتوح حالياً</Badge>}
                            {getMonthStatusBadge(month)}
                            {month.isClosed && (
                              <Badge variant="neutral" className="gap-1">
                                <Lock className="h-3 w-3" />
                                مغلق
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <span className="text-muted-foreground">
                              المستحق:{' '}
                              <strong className="text-foreground">
                                {formatCurrency(month.totalDue)}
                              </strong>
                            </span>
                            <span className="text-muted-foreground">
                              المدفوع:{' '}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {formatCurrency(month.totalPaid)}
                              </strong>
                            </span>
                            <span className="text-muted-foreground">
                              المتبقي:{' '}
                              <strong
                                className={
                                  month.remaining > 0.009
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }
                              >
                                {formatCurrency(month.remaining)}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {/* جدول المجموعات داخل الشهر */}
                        {month.groups.length === 0 ? (
                          <div className="px-4 py-4 text-center text-xs text-muted-foreground">
                            لا توجد مجموعات مسجلة للطالب في هذا الشهر
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-right text-xs">
                              <thead>
                                <tr className="border-b border-border bg-muted/20 font-bold text-muted-foreground">
                                  <th className="px-3.5 py-2">المجموعة</th>
                                  <th className="px-3.5 py-2">المستحق</th>
                                  <th className="px-3.5 py-2">المدفوع</th>
                                  <th className="px-3.5 py-2">المتبقي</th>
                                  <th className="px-3.5 py-2">حالة السداد</th>
                                  {canCollect && (
                                    <th className="px-3.5 py-2 text-left">تحصيل سريع</th>
                                  )}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border">
                                {month.groups.map((g) => (
                                  <tr
                                    key={`${month.yearMonth}-${g.groupId}`}
                                    className="hover:bg-accent/25"
                                  >
                                    <td className="px-3.5 py-2.5 font-bold text-foreground">
                                      {g.groupName}
                                    </td>
                                    <td className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                                      {formatCurrency(g.totalDue)}
                                    </td>
                                    <td className="px-3.5 py-2.5 font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                      {formatCurrency(g.totalPaid)}
                                    </td>
                                    <td className="px-3.5 py-2.5 font-extrabold whitespace-nowrap">
                                      {g.remaining > 0.009 ? (
                                        <span className="text-rose-600 dark:text-rose-400">
                                          {formatCurrency(g.remaining)}
                                        </span>
                                      ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400">
                                          0 ج.م
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                                      {getGroupPaymentBadge(g)}
                                    </td>
                                    {canCollect && (
                                      <td className="px-3.5 py-2.5 text-left whitespace-nowrap">
                                        {g.remaining > 0.009 ? (
                                          <Button
                                            size="sm"
                                            variant="primary"
                                            className="h-7 gap-1 px-2.5 text-[11px] font-bold"
                                            onClick={() =>
                                              handleOpenCollect(month.yearMonth, g)
                                            }
                                          >
                                            <Banknote className="h-3.5 w-3.5" />
                                            تحصيل الآن
                                          </Button>
                                        ) : (
                                          <span className="text-[11px] font-semibold text-muted-foreground">
                                            —
                                          </span>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : null}
        </div>
      </Modal>

      <CollectPaymentModal
        open={collectOpen}
        onOpenChange={setCollectOpen}
        yearMonth={collectYearMonth}
        presetStudent={collectTarget}
        lookups={lookups}
        onReceiptCreated={onReceiptCreated}
      />
    </>
  );
}
