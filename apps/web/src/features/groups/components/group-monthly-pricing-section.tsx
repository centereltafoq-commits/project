import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Lock,
  PencilLine,
  RotateCcw,
} from 'lucide-react';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency } from '@/lib/formatters';
import { ARABIC_MONTH_NAMES } from '@/features/students/components/student-year-grid.helper';
import { GroupMonthlyPricingEntry, GroupMonthlyPricingYearResponse } from '../groups.types';
import { GroupMonthlyPricingModal } from './group-monthly-pricing-modal';

interface GroupMonthlyPricingSectionProps {
  groupId: string;
  selectedYearMonth: string;
  onSelectYearMonth?: (yearMonth: string) => void;
  canManage: boolean;
}

export function GroupMonthlyPricingSection({
  groupId,
  selectedYearMonth,
  onSelectYearMonth,
  canManage,
}: GroupMonthlyPricingSectionProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const initialYear = Number(selectedYearMonth.slice(0, 4)) || new Date().getFullYear();
  const [year, setYear] = React.useState(initialYear);
  const [editingEntry, setEditingEntry] = React.useState<GroupMonthlyPricingEntry | null>(null);

  React.useEffect(() => {
    const parsed = Number(selectedYearMonth.slice(0, 4));
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
      setYear(parsed);
    }
  }, [selectedYearMonth]);

  const { data, isLoading } = useQuery<GroupMonthlyPricingYearResponse>({
    queryKey: ['group-monthly-pricing', groupId, year],
    enabled: Boolean(groupId),
    queryFn: async () =>
      (await apiClient.get(`/groups/${groupId}/monthly-pricing`, { params: { year } })).data,
  });

  const resetMutation = useMutation({
    mutationFn: async (yearMonth: string) =>
      (await apiClient.delete(`/groups/${groupId}/monthly-pricing/${yearMonth}`)).data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['group-monthly-pricing', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-detail', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify(res?.message || 'تم إرجاع تسعير الشهر للسعر الافتراضي للمجموعة', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const customCount = (data?.months ?? []).filter((m) => m.isCustom).length;

  const formatSplitBrief = (m: GroupMonthlyPricingEntry) => {
    if (m.revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
      return `المدرس ${m.teacherPercentage}%`;
    }
    if (m.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
      return `${formatCurrency(m.teacherSharePerStudent)} / حصة`;
    }
    return `مدرس ${formatCurrency(m.teacherSharePerStudent)} • سنتر ${formatCurrency(m.centerSharePerStudent)}`;
  };

  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-primary/10 p-2 text-primary">
              <CalendarRange className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">جدول أسعار الشهور للمجموعة</CardTitle>
                {customCount > 0 && (
                  <Badge variant="warning" className="text-[11px]">
                    {customCount} شهر بسعر مخصص
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                حدّد سعراً وعدد حصص وتوزيعاً مختلفاً لأي شهر على حدة. الشهور غير المخصصة تستخدم السعر الافتراضي للمجموعة
                {data ? ` (${formatCurrency(data.defaultPricing.monthlyPrice)})` : ''}.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 self-start sm:self-auto">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setYear((y) => y - 1)}
              aria-label="السنة السابقة"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <span className="min-w-[64px] text-center font-mono text-sm font-black text-foreground">
              {year}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setYear((y) => y + 1)}
              aria-label="السنة التالية"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {isLoading || !data ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="h-28 animate-pulse rounded-xl bg-muted/60" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {data.months.map((m) => {
                const isSelected = m.yearMonth === selectedYearMonth;
                const isCurrent = m.yearMonth === data.currentYearMonth;
                const monthName = ARABIC_MONTH_NAMES[m.monthNumber - 1] ?? m.yearMonth;

                return (
                  <div
                    key={m.yearMonth}
                    className={`flex flex-col justify-between rounded-xl border p-3 transition-all ${
                      m.isCustom
                        ? 'border-amber-500/50 bg-amber-500/[0.06]'
                        : 'border-border bg-card'
                    } ${isSelected ? 'ring-2 ring-primary/40' : ''}`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectYearMonth?.(m.yearMonth)}
                          className="text-right hover:opacity-80"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-black text-foreground">
                            <span>{monthName}</span>
                            {isCurrent && (
                              <span className="rounded bg-primary/15 px-1 py-0.5 text-[9px] font-bold text-primary">
                                الحالي
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {m.yearMonth}
                          </div>
                        </button>

                        {m.isClosed ? (
                          <Badge variant="purple" className="gap-0.5 text-[10px]">
                            <Lock className="h-2.5 w-2.5" />
                            مغلق
                          </Badge>
                        ) : m.isCustom ? (
                          <Badge variant="warning" className="text-[10px]">
                            سعر مخصص
                          </Badge>
                        ) : (
                          <Badge variant="neutral" className="text-[10px]">
                            افتراضي
                          </Badge>
                        )}
                      </div>

                      <div className="pt-1">
                        <div className="text-sm font-black text-foreground tabular-nums">
                          {formatCurrency(m.monthlyPrice)}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {m.monthlySessionsCount} حصص • {formatCurrency(m.calculatedSessionPrice)} / حصة
                        </div>
                        <div className="mt-0.5 text-[10px] text-muted-foreground">
                          {formatSplitBrief(m)}
                        </div>
                        {m.notes && (
                          <div className="mt-1 truncate rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                            {m.notes}
                          </div>
                        )}
                      </div>
                    </div>

                    {canManage && !m.isClosed && (
                      <div className="mt-2.5 flex items-center gap-1.5 border-t border-border/60 pt-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={m.isCustom ? 'primary' : 'outline'}
                          aria-label={`تعديل سعر ${m.yearMonth}`}
                          onClick={() => setEditingEntry(m)}
                          className="h-7 flex-1 gap-1 px-2 text-[11px] font-bold"
                        >
                          <PencilLine className="h-3 w-3" />
                          {m.isCustom ? 'تعديل' : 'تخصيص السعر'}
                        </Button>
                        {m.isCustom && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`إرجاع ${m.yearMonth} للافتراضي`}
                            title="إرجاع للسعر الافتراضي للمجموعة"
                            disabled={resetMutation.isPending}
                            onClick={() => resetMutation.mutate(m.yearMonth)}
                            className="h-7 px-2 text-[11px] text-muted-foreground hover:text-rose-600"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <GroupMonthlyPricingModal
        groupId={groupId}
        target={editingEntry}
        onClose={() => setEditingEntry(null)}
      />
    </>
  );
}
