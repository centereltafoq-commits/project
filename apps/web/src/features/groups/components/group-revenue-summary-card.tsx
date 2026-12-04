import { Building2, TrendingUp, UserCheck } from 'lucide-react';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/design-system';
import { formatCurrency } from '@/lib/formatters';
import { SPLIT_METHOD_LABELS } from '../../teachers/teachers.types';
import { calculateGroupRevenueBreakdown } from '../group-revenue.helper';
import { GroupDetailData } from '../groups.types';

interface GroupRevenueSummaryCardProps {
  group: GroupDetailData;
}

export function GroupRevenueSummaryCard({ group }: GroupRevenueSummaryCardProps) {
  const pol = group.financialPolicy;
  const rev = calculateGroupRevenueBreakdown({
    activeStudentsCount: group.activeStudentsCount,
    monthlyPrice: group.monthlyPrice,
    monthlySessionsCount: group.monthlySessionsCount,
    revenueSplitMethod: pol?.revenueSplitMethod ?? group.revenueSplitMethod,
    teacherSharePerStudent: pol?.teacherSharePerStudent ?? group.teacherSharePerStudent,
    centerSharePerStudent: pol?.centerSharePerStudent ?? group.centerSharePerStudent,
    teacherPercentage: pol?.teacherPercentage ?? group.teacherPercentage,
  });

  const methodLabel = pol?.revenueSplitMethod
    ? SPLIT_METHOD_LABELS[pol.revenueSplitMethod] ?? pol.revenueSplitMethod
    : 'لم تحدد سياسة تقسيم';

  return (
    <Card className="border-primary/20 bg-gradient-to-l from-primary/[0.03] via-card to-card">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base font-extrabold">
            <TrendingUp className="h-4.5 w-4.5 text-primary" />
            ملخص إيراد المجموعة وتقسيمة العائد الشهري
          </CardTitle>
          <Badge variant="info" className="text-xs">
            {methodLabel}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/30 p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>إجمالي إيراد المجموعة</span>
              <TrendingUp className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-1.5 text-xl font-black text-foreground tabular-nums">
              {formatCurrency(rev.totalRevenue)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {rev.activeStudentsCount} طالب نشط × {formatCurrency(rev.monthlyPrice)}
            </p>
          </div>

          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.06] p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              <span>حساب المدرس</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold">
                <UserCheck className="h-3.5 w-3.5" />
                {rev.teacherPercentOfTotal}%
              </span>
            </div>
            <p className="mt-1.5 text-xl font-black text-indigo-700 dark:text-indigo-300 tabular-nums">
              {formatCurrency(rev.teacherShare)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              مستحق المدرس الأساسي من إجمالي الإيراد
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <span>حساب السنتر</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold">
                <Building2 className="h-3.5 w-3.5" />
                {rev.centerPercentOfTotal}%
              </span>
            </div>
            <p className="mt-1.5 text-xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums">
              {formatCurrency(rev.centerShare)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              نصيب السنتر الصافي من إجمالي الإيراد
            </p>
          </div>
        </div>

        {rev.totalRevenue > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>المدرس ({rev.teacherPercentOfTotal}%)</span>
              <span>السنتر ({rev.centerPercentOfTotal}%)</span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="bg-indigo-500 transition-all"
                style={{ width: `${rev.teacherPercentOfTotal}%` }}
              />
              <div
                className="bg-emerald-500 transition-all"
                style={{ width: `${rev.centerPercentOfTotal}%` }}
              />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
