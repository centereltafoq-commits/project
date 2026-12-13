import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Receipt,
  Wallet,
  XCircle,
} from 'lucide-react';
import type {
  ParentChildMonthSummary,
  ParentChildSummary,
} from '../types/parent.types';
import {
  formatArabicMonthName,
  formatArabicSessionDate,
  formatCurrencyEgp,
  formatPaymentMethodAr,
} from '../utils/date.util';

export type MonthDetailMode = 'attendance' | 'finance';

interface MonthDetailSheetProps {
  child: ParentChildSummary;
  month: ParentChildMonthSummary;
  mode: MonthDetailMode;
  onChangeMode: (mode: MonthDetailMode) => void;
  onClose: () => void;
}

function PaymentStatusBadge({ status }: { status: ParentChildMonthSummary['paymentStatus'] }) {
  if (status === 'PAID') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#0D7A5F]">
        <CheckCircle2 className="h-3 w-3" />
        مدفوع
      </span>
    );
  }
  if (status === 'EXEMPT') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
        <CheckCircle2 className="h-3 w-3" />
        معفى
      </span>
    );
  }
  if (status === 'PARTIAL') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
        <Clock className="h-3 w-3" />
        جزئي
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
      <AlertCircle className="h-3 w-3" />
      غير مدفوع
    </span>
  );
}

function AttendanceStatusBadge({ status }: { status: string }) {
  const normalized = String(status || '').toUpperCase();
  if (normalized === 'PRESENT') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#0D7A5F]">
        <CheckCircle2 className="h-3.5 w-3.5" />
        حاضر
      </span>
    );
  }
  if (normalized === 'EXCUSED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700">
        <Clock className="h-3.5 w-3.5" />
        بعذر
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
      <XCircle className="h-3.5 w-3.5" />
      غائب
    </span>
  );
}

export function MonthDetailSheet({
  child,
  month,
  mode,
  onChangeMode,
  onClose,
}: MonthDetailSheetProps) {
  const monthLabel = formatArabicMonthName(month.yearMonth, true);
  const groupBreakdown = month.groupBreakdown ?? [];
  const attendanceRecords = month.attendanceRecords ?? [];
  const payments = month.payments ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F9F8]">
      {/* هيدر شاشة التفاصيل مع زر رجوع وتبديل سريع بين الحضور والاشتراك */}
      <header className="shrink-0 border-b border-slate-200 bg-white safe-top">
        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200"
            aria-label="رجوع لمستوى أبنائي"
          >
            <ArrowRight className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[16px] font-bold text-slate-900">
              {mode === 'attendance' ? `تفاصيل حضور ${monthLabel}` : `تفاصيل اشتراك ${monthLabel}`}
            </h1>
            <p className="truncate text-xs text-slate-500">
              {child.studentName}
              {child.gradeLevel ? ` • ${child.gradeLevel}` : ''}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 border-t border-slate-100 px-4">
          <button
            type="button"
            onClick={() => onChangeMode('attendance')}
            className={`flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-[13px] transition-colors ${
              mode === 'attendance'
                ? 'border-[#0D7A5F] font-bold text-[#0D7A5F]'
                : 'border-transparent font-medium text-slate-500'
            }`}
          >
            <CalendarCheck2 className="h-4 w-4" />
            <span>الحضور والغياب</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('finance')}
            className={`flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-[13px] transition-colors ${
              mode === 'finance'
                ? 'border-[#0D7A5F] font-bold text-[#0D7A5F]'
                : 'border-transparent font-medium text-slate-500'
            }`}
          >
            <Wallet className="h-4 w-4" />
            <span>الاشتراك والإيصالات</span>
          </button>
        </div>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {mode === 'attendance' ? (
          <>
            {/* ملخص أرقام الحضور للشهر */}
            <section className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white text-center">
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">الالتزام</span>
                <strong className="mt-1 block text-xl font-bold text-slate-900">
                  {month.attendanceRate}%
                </strong>
              </div>
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">حضر</span>
                <strong className="mt-1 block text-xl font-bold text-[#0D7A5F]">
                  {month.presentCount}
                </strong>
              </div>
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">غاب</span>
                <strong className="mt-1 block text-xl font-bold text-rose-600">
                  {month.absentCount}
                </strong>
              </div>
            </section>

            {/* توزيع الحضور حسب المجموعة */}
            {groupBreakdown.length > 0 && (
              <section>
                <h2 className="mb-2.5 px-1 text-[13px] font-bold text-slate-600">
                  الحضور حسب المجموعة
                </h2>
                <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {groupBreakdown.map((grp, idx) => (
                    <div
                      key={`${grp.groupName}-${idx}`}
                      className="flex items-center justify-between gap-3 px-4 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">{grp.groupName}</p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {grp.subject} • {grp.teacherName}
                        </p>
                      </div>
                      <div className="shrink-0 text-left text-xs">
                        <span className="font-semibold text-[#0D7A5F]">حضر {grp.presentCount}</span>
                        <span className="mx-1.5 text-slate-300">|</span>
                        <span className="font-semibold text-rose-600">غاب {grp.absentCount}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* سجل الحصص بالتاريخ */}
            <section>
              <h2 className="mb-2.5 px-1 text-[13px] font-bold text-slate-600">
                سجل الحصص بالتاريخ ({attendanceRecords.length})
              </h2>
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {attendanceRecords.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-500">
                    لا توجد حصص مسجلة بالتفصيل لهذا الشهر بعد.
                  </p>
                ) : (
                  attendanceRecords.map((rec, idx) => (
                    <div
                      key={`${rec.sessionDate}-${rec.groupName}-${idx}`}
                      className="flex items-start justify-between gap-3 px-4 py-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900">
                          {formatArabicSessionDate(rec.sessionDate)}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-600">
                          {rec.groupName}
                          {rec.startTime ? ` • ${rec.startTime}` : ''}
                        </p>
                        {rec.teacherName && (
                          <p className="mt-0.5 text-[11px] text-slate-400">{rec.teacherName}</p>
                        )}
                        {rec.notes && (
                          <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                            ملاحظة: {rec.notes}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 pt-0.5">
                        <AttendanceStatusBadge status={rec.status} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        ) : (
          <>
            {/* ملخص مالي واضح للشهر */}
            <section className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white text-center">
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">الإجمالي</span>
                <strong className="mt-1 block text-[15px] font-bold text-slate-900">
                  {formatCurrencyEgp(month.totalDue)}
                </strong>
              </div>
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">المدفوع</span>
                <strong className="mt-1 block text-[15px] font-bold text-[#0D7A5F]">
                  {formatCurrencyEgp(month.totalPaid)}
                </strong>
              </div>
              <div className="py-4 px-2">
                <span className="block text-xs text-slate-500">المتبقي</span>
                <strong
                  className={`mt-1 block text-[15px] font-bold ${
                    month.remaining > 0.009 ? 'text-rose-600' : 'text-slate-400'
                  }`}
                >
                  {formatCurrencyEgp(month.remaining)}
                </strong>
              </div>
            </section>

            {/* تفصيل الاشتراك لكل مجموعة */}
            {groupBreakdown.length > 0 && (
              <section>
                <h2 className="mb-2.5 px-1 text-[13px] font-bold text-slate-600">
                  تفصيل الاشتراك حسب المجموعة
                </h2>
                <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  {groupBreakdown.map((grp, idx) => (
                    <div key={`${grp.groupName}-${idx}`} className="px-4 py-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#0D7A5F]">
                            <BookOpen className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-slate-900">
                              {grp.groupName}
                            </p>
                            <p className="truncate text-xs text-slate-500">{grp.teacherName}</p>
                          </div>
                        </div>
                        <PaymentStatusBadge status={grp.paymentStatus} />
                      </div>

                      <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                        <span className="text-slate-500">
                          المطلوب: <strong className="text-slate-800">{formatCurrencyEgp(grp.totalDue)}</strong>
                        </span>
                        <span className="text-slate-500">
                          المدفوع: <strong className="text-[#0D7A5F]">{formatCurrencyEgp(grp.totalPaid)}</strong>
                        </span>
                        <span className="text-slate-500">
                          المتبقي:{' '}
                          <strong className={grp.remaining > 0.009 ? 'text-rose-600' : 'text-slate-700'}>
                            {formatCurrencyEgp(grp.remaining)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* سجل الإيصالات والدفعات */}
            <section>
              <h2 className="mb-2.5 px-1 text-[13px] font-bold text-slate-600">
                سجل الإيصالات والدفعات ({payments.length})
              </h2>
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {payments.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-slate-500">
                    لا توجد إيصالات دفع مسجلة لهذا الشهر.
                  </p>
                ) : (
                  payments.map((pay, idx) => (
                    <div
                      key={`${pay.receiptNumber}-${idx}`}
                      className="flex items-start justify-between gap-3 px-4 py-3.5"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0D7A5F]">
                          <Receipt className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">
                            {formatCurrencyEgp(pay.amount)}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {formatArabicSessionDate(pay.paymentDate)} • {formatPaymentMethodAr(pay.paymentMethod)}
                          </p>
                          {pay.groupName && (
                            <p className="mt-0.5 truncate text-[11px] text-slate-500">
                              {pay.groupName}
                            </p>
                          )}
                          <p className="mt-1 font-mono text-[11px] text-slate-400" dir="ltr">
                            #{pay.receiptNumber}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#0D7A5F]">
                        مؤكد
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
