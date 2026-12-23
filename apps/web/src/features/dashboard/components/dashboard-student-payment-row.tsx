import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Coins,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import {
  StudentBillingPaymentScope,
  StudentBillingPaymentStatus,
} from '@edu-center/shared';
import { Badge, Card } from '@/design-system';
import { formatCurrency } from '@/lib/formatters';
import { DashboardSummaryData } from '../dashboard.types';

interface DashboardStudentPaymentRowProps {
  data: DashboardSummaryData;
}

export function DashboardStudentPaymentRow({ data }: DashboardStudentPaymentRowProps) {
  const uniqueStats = data.uniqueStudentPaymentStats;
  if (!uniqueStats) return null;

  const totalStudents = uniqueStats.totalBilledStudentsCount;
  const pct = (count: number) =>
    totalStudents > 0 ? Math.min(100, Math.round((count / totalStudents) * 100)) : 0;

  const paidPercent = pct(uniqueStats.fullyPaidStudentsCount);
  const partialPercent = pct(uniqueStats.partialStudentsCount);
  const unpaidPercent =
    uniqueStats.unpaidStudentsCount === 0
      ? 0
      : Math.max(0, 100 - paidPercent - partialPercent);
  const owingPercent = pct(uniqueStats.owingStudentsCount);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-xs font-bold text-foreground">
          <Users className="h-3.5 w-3.5 text-primary" />
          <span>حالة سداد الطلاب الفعليين</span>
          <span className="text-[11px] font-normal text-muted-foreground">
            (بدون تكرار الطالب المشترك في أكتر من مجموعة)
          </span>
        </div>
        <Badge variant="info" className="px-2 py-0.5 text-[10px]">
          إجمالي: {totalStudents.toLocaleString('en-US')} طالب
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {/* 1. الطلاب اللي دفعت بالكامل */}
        <Card className="border-emerald-500/25 bg-emerald-500/[0.03] p-4 transition-all hover:border-emerald-500/45 hover:shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  الطلاب اللي دفعت
                </span>
                <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                  {paidPercent}%
                </Badge>
              </div>
              <p className="text-2xl font-black tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums">
                {uniqueStats.fullyPaidStudentsCount.toLocaleString('en-US')}{' '}
                <span className="text-sm font-bold text-emerald-700/80 dark:text-emerald-300/80">
                  طالب مسدد بالكامل
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <UserCheck className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-emerald-500/15">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${paidPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="truncate">
                المحصّل منهم:{' '}
                <strong className="text-foreground">
                  {formatCurrency(uniqueStats.fullyPaidStudentsCollectedAmount)}
                </strong>
              </span>
              <Link
                to={`/finance?tab=student-billing&yearMonth=${data.yearMonth}&paymentStatus=${StudentBillingPaymentStatus.PAID}&paymentScope=${StudentBillingPaymentScope.STUDENT}`}
                className="font-bold text-primary hover:underline shrink-0"
              >
                عرض المسددين
              </Link>
            </div>
          </div>
        </Card>

        {/* 2. طلاب دفع جزئي */}
        <Card className="border-orange-500/25 bg-orange-500/[0.03] p-4 transition-all hover:border-orange-500/45 hover:shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-orange-800 dark:text-orange-300">
                  طلاب سددوا جزءاً
                </span>
                <Badge
                  variant={uniqueStats.partialStudentsCount > 0 ? 'warning' : 'neutral'}
                  className="px-1.5 py-0 text-[10px]"
                >
                  {partialPercent}%
                </Badge>
              </div>
              <p className="text-2xl font-black tracking-tight text-orange-600 dark:text-orange-400 tabular-nums">
                {uniqueStats.partialStudentsCount.toLocaleString('en-US')}{' '}
                <span className="text-sm font-bold text-orange-700/80 dark:text-orange-300/80">
                  طالب (جزئي / بعض المجموعات)
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400">
              <Coins className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-orange-500/15">
              <div
                className="h-full rounded-full bg-orange-500 transition-all duration-500"
                style={{ width: `${partialPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="truncate">
                متبقي:{' '}
                <strong className="text-orange-600 dark:text-orange-400">
                  {formatCurrency(uniqueStats.partialStudentsRemainingAmount)}
                </strong>
              </span>
              <Link
                to={`/finance?tab=student-billing&yearMonth=${data.yearMonth}&paymentStatus=${StudentBillingPaymentStatus.PARTIAL}&paymentScope=${StudentBillingPaymentScope.STUDENT}`}
                className="font-bold text-primary hover:underline shrink-0"
              >
                استكمال الطلاب
              </Link>
            </div>
          </div>
        </Card>

        {/* 3. الطلاب اللي مدفعتش خالص */}
        <Card className="border-rose-500/25 bg-rose-500/[0.03] p-4 transition-all hover:border-rose-500/45 hover:shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                  الطلاب اللي مدفعتش
                </span>
                <Badge
                  variant={uniqueStats.unpaidStudentsCount > 0 ? 'danger' : 'success'}
                  className="px-1.5 py-0 text-[10px]"
                >
                  {unpaidPercent}%
                </Badge>
              </div>
              <p className="text-2xl font-black tracking-tight text-rose-600 dark:text-rose-400 tabular-nums">
                {uniqueStats.unpaidStudentsCount.toLocaleString('en-US')}{' '}
                <span className="text-sm font-bold text-rose-700/80 dark:text-rose-300/80">
                  طالب لم يدفع
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <UserX className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-500/15">
              <div
                className="h-full rounded-full bg-rose-500 transition-all duration-500"
                style={{ width: `${unpaidPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="truncate">
                متأخرات:{' '}
                <strong className="text-rose-600 dark:text-rose-400">
                  {formatCurrency(uniqueStats.unpaidStudentsRemainingAmount)}
                </strong>
              </span>
              <Link
                to={`/finance?tab=student-billing&yearMonth=${data.yearMonth}&paymentStatus=${StudentBillingPaymentStatus.UNPAID}&paymentScope=${StudentBillingPaymentScope.STUDENT}`}
                className="font-bold text-primary hover:underline shrink-0"
              >
                تحصيل الطلاب
              </Link>
            </div>
          </div>
        </Card>

        {/* 4. إجمالي الطلاب اللي عليها فلوس (جزئي + لم يدفع) */}
        <Card className="border-amber-500/30 bg-amber-500/[0.04] p-4 transition-all hover:border-amber-500/50 hover:shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  الطلاب اللي عليها فلوس
                </span>
                <Badge
                  variant={uniqueStats.owingStudentsCount > 0 ? 'warning' : 'success'}
                  className="px-1.5 py-0 text-[10px]"
                >
                  {owingPercent}%
                </Badge>
              </div>
              <p className="text-2xl font-black tracking-tight text-amber-600 dark:text-amber-400 tabular-nums">
                {uniqueStats.owingStudentsCount.toLocaleString('en-US')}{' '}
                <span className="text-sm font-bold text-amber-700/80 dark:text-amber-300/80">
                  طالب عليه باقي
                </span>
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-500/15">
              <div
                className="h-full rounded-full bg-amber-500 transition-all duration-500"
                style={{ width: `${owingPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="truncate">
                المتبقي:{' '}
                <strong className="text-amber-600 dark:text-amber-400">
                  {formatCurrency(uniqueStats.owingStudentsRemainingAmount)}
                </strong>{' '}
                (جزئي + لم يدفع)
              </span>
              <Link
                to={`/finance?tab=student-billing&yearMonth=${data.yearMonth}&paymentStatus=${StudentBillingPaymentStatus.ALL_DUE}&paymentScope=${StudentBillingPaymentScope.STUDENT}`}
                className="font-bold text-primary hover:underline shrink-0"
              >
                متابعة الكل
              </Link>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
