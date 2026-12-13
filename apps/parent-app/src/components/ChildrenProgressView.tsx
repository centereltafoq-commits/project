import * as React from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  Clock,
  GraduationCap,
  Wallet,
} from 'lucide-react';
import type {
  ParentChildMonthSummary,
  ParentChildSummary,
} from '../types/parent.types';
import { formatArabicMonthName, formatCurrencyEgp } from '../utils/date.util';
import { MonthDetailSheet, type MonthDetailMode } from './MonthDetailSheet';

interface ChildrenProgressViewProps {
  childrenList: ParentChildSummary[];
}

function buildFallbackMonth(child: ParentChildSummary): ParentChildMonthSummary {
  const remaining = Math.max(0, child.monthRemainingBalance);
  return {
    yearMonth: child.monthYear || new Date().toISOString().slice(0, 7),
    presentCount: child.monthPresentCount,
    absentCount: child.monthAbsentCount,
    totalSessions: child.monthTotalSessions,
    attendanceRate: child.attendanceRate,
    totalDue: remaining,
    totalPaid: 0,
    remaining,
    paymentStatus: remaining > 0.009 ? 'UNPAID' : 'PAID',
  };
}

export function ChildrenProgressView({ childrenList }: ChildrenProgressViewProps) {
  const [selectedChildIdx, setSelectedChildIdx] = React.useState(0);
  const [detailMode, setDetailMode] = React.useState<MonthDetailMode | null>(null);
  const child = childrenList[selectedChildIdx] ?? childrenList[0];

  const months = React.useMemo(() => {
    if (!child) return [];
    if (child.monthsHistory && child.monthsHistory.length > 0) {
      return child.monthsHistory;
    }
    return [buildFallbackMonth(child)];
  }, [child]);

  const [selectedYearMonth, setSelectedYearMonth] = React.useState<string>('');

  React.useEffect(() => {
    if (months.length === 0) return;
    const exists = months.some((m) => m.yearMonth === selectedYearMonth);
    if (!exists) {
      const preferred =
        months.find((m) => m.yearMonth === child?.monthYear) ?? months[months.length - 1]!;
      setSelectedYearMonth(preferred.yearMonth);
    }
  }, [child?.centerStudentId, child?.monthYear, months, selectedYearMonth]);

  if (!child) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-white px-6 py-20 text-center">
        <GraduationCap className="h-11 w-11 text-slate-300" />
        <p className="mt-3 text-sm font-bold text-slate-700">لا توجد بيانات أبناء بعد</p>
        <p className="mt-1 text-xs text-slate-500">
          ستظهر هنا متابعة الحضور والاشتراكات فور تحديثها من السنتر.
        </p>
      </div>
    );
  }

  const activeMonth =
    months.find((m) => m.yearMonth === selectedYearMonth) ?? months[months.length - 1]!;

  // شاشة التفاصيل الكاملة عند الضغط على بطاقة الحضور أو بطاقة الاشتراك
  if (detailMode) {
    return (
      <MonthDetailSheet
        child={child}
        month={activeMonth}
        mode={detailMode}
        onChangeMode={setDetailMode}
        onClose={() => setDetailMode(null)}
      />
    );
  }

  const paidMonthsCount = months.filter(
    (m) => m.paymentStatus === 'PAID' || m.paymentStatus === 'EXEMPT',
  ).length;
  const unpaidMonthsCount = months.length - paidMonthsCount;
  const hasRemaining = activeMonth.remaining > 0.009;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F9F8]">
      {/* هيدر بسيط وواضح */}
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 pb-4 safe-top">
        <h1 className="pt-1 text-[22px] font-bold text-slate-900">مستوى أبنائي</h1>

        {childrenList.length > 1 && (
          <div className="mt-3 flex gap-2 overflow-x-auto no-scrollbar">
            {childrenList.map((item, idx) => (
              <button
                key={item.centerStudentId}
                type="button"
                onClick={() => {
                  setSelectedChildIdx(idx);
                  setSelectedYearMonth('');
                }}
                className={`shrink-0 rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors ${
                  idx === selectedChildIdx
                    ? 'bg-[#0D7A5F] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {item.studentName}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {/* بطاقة واحدة واضحة: بيانات الطالب + ملخص واختيار الشهر + بطاقتي تفاصيل قابلتين للضغط */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center gap-3.5 border-b border-slate-100 px-4 py-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-[#0D7A5F]">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-base font-bold text-slate-900">{child.studentName}</h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {child.gradeLevel || 'طالب بالسنتر'} • كود {child.studentCode}
              </p>
            </div>
          </div>

          {/* شريط الشهور المختصر (يوضح المدفوع وغير المدفوع + يتيح اختيار أي شهر) */}
          <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">اختر الشهر للمتابعة</span>
              <span className="text-[11px] font-semibold text-slate-500">
                {unpaidMonthsCount === 0 ? (
                  <span className="text-[#0D7A5F]">كل الشهور مدفوعة ({paidMonthsCount})</span>
                ) : (
                  <>
                    <span className="text-[#0D7A5F]">{paidMonthsCount} مدفوع</span>
                    {' • '}
                    <span className="text-rose-600">{unpaidMonthsCount} غير مكتمل</span>
                  </>
                )}
              </span>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-0.5 no-scrollbar">
              {months.map((m) => {
                const isSelected = m.yearMonth === activeMonth.yearMonth;
                const isPaid = m.paymentStatus === 'PAID' || m.paymentStatus === 'EXEMPT';
                const isPartial = m.paymentStatus === 'PARTIAL';

                return (
                  <button
                    key={m.yearMonth}
                    type="button"
                    onClick={() => setSelectedYearMonth(m.yearMonth)}
                    aria-pressed={isSelected}
                    className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      isSelected
                        ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <span>{formatArabicMonthName(m.yearMonth)}</span>
                    {isPaid ? (
                      <CheckCircle2
                        className={`h-3.5 w-3.5 ${isSelected ? 'text-emerald-200' : 'text-[#0D7A5F]'}`}
                        aria-label="مدفوع"
                      />
                    ) : isPartial ? (
                      <Clock
                        className={`h-3.5 w-3.5 ${isSelected ? 'text-amber-200' : 'text-amber-500'}`}
                        aria-label="مدفوع جزئياً"
                      />
                    ) : (
                      <AlertCircle
                        className={`h-3.5 w-3.5 ${isSelected ? 'text-rose-200' : 'text-rose-500'}`}
                        aria-label="غير مدفوع"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* خانتان تفاعليتان: الضغط على أي منهما يفتح التفاصيل الكاملة */}
          <div className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-100">
            <button
              type="button"
              onClick={() => setDetailMode('attendance')}
              className="flex flex-col justify-between p-4 text-right transition-colors hover:bg-slate-50 active:bg-emerald-50/40"
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-xs font-medium text-slate-500">
                  <span className="flex items-center gap-1.5 truncate">
                    <CalendarCheck2 className="h-4 w-4 shrink-0 text-[#0D7A5F]" />
                    <span className="truncate">حضور {formatArabicMonthName(activeMonth.yearMonth)}</span>
                  </span>
                  <ChevronLeft className="h-4 w-4 shrink-0 text-slate-400" />
                </div>
                <p className="mt-2 text-2xl font-bold text-slate-900">
                  {activeMonth.attendanceRate}%
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  حضر <strong className="font-semibold text-[#0D7A5F]">{activeMonth.presentCount}</strong>
                  {' • '}
                  غاب <strong className="font-semibold text-rose-600">{activeMonth.absentCount}</strong>
                </p>
              </div>
              <span className="mt-2.5 text-[11px] font-semibold text-[#0D7A5F]">
                عرض سجل الحصص
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDetailMode('finance')}
              className="flex flex-col justify-between p-4 text-right transition-colors hover:bg-slate-50 active:bg-emerald-50/40"
            >
              <div>
                <div className="flex items-center justify-between gap-1 text-xs font-medium text-slate-500">
                  <span className="flex items-center gap-1.5 truncate">
                    <Wallet className="h-4 w-4 shrink-0 text-sky-600" />
                    <span className="truncate">اشتراك {formatArabicMonthName(activeMonth.yearMonth)}</span>
                  </span>
                  <ChevronLeft className="h-4 w-4 shrink-0 text-slate-400" />
                </div>
                {hasRemaining ? (
                  <>
                    <p className="mt-2 text-[15px] font-bold text-rose-700 leading-snug">
                      المتبقي: {formatCurrencyEgp(activeMonth.remaining)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeMonth.paymentStatus === 'PARTIAL' && activeMonth.totalPaid > 0
                        ? `تم سداد ${formatCurrencyEgp(activeMonth.totalPaid)}`
                        : 'غير مدفوع بعد'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-[15px] font-bold text-[#0D7A5F] leading-snug">
                      {activeMonth.paymentStatus === 'EXEMPT' ? 'معفى من الاشتراك' : 'مدفوع بالكامل'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeMonth.totalPaid > 0
                        ? `تم سداد ${formatCurrencyEgp(activeMonth.totalPaid)}`
                        : 'لا توجد متأخرات'}
                    </p>
                  </>
                )}
              </div>
              <span className="mt-2.5 text-[11px] font-semibold text-sky-700">
                عرض التفصيل والإيصالات
              </span>
            </button>
          </div>
        </section>

        {/* قائمة المجموعات بشكل نظيف وبسيط */}
        <section>
          <h3 className="mb-2.5 px-1 text-[13px] font-bold text-slate-600">
            المجموعات المشترك بها ({child.groups.length})
          </h3>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            {child.groups.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-slate-500">
                لا توجد مجموعات مسجلة حالياً.
              </p>
            ) : (
              child.groups.map((grp, i) => (
                <div key={`${grp.groupName}-${i}`} className="flex items-center gap-3.5 px-4 py-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0D7A5F]">
                    <BookOpen className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">{grp.groupName}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {grp.subject} • {grp.teacherName}
                    </p>
                    {grp.scheduleSummary && (
                      <p className="mt-0.5 text-[11px] font-medium text-[#0D7A5F]">
                        {grp.scheduleSummary}
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
