import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarCheck2,
  CalendarClock,
  CalendarX2,
  CheckCircle2,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { PERMISSIONS, SessionStatus } from '@edu-center/shared';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, MonthPicker } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { apiClient } from '@/lib/api-client';
import {
  ARABIC_DAYS,
  formatDateAr,
  formatTimeRangeAr,
  formatYearMonthAr,
} from '@/lib/formatters';
import { GroupSessionsSummaryResponse } from '../groups.types';

interface GroupSessionsProgressCardProps {
  groupId: string;
  monthlySessionsCount: number;
  yearMonth: string;
  onYearMonthChange: (nextYearMonth: string) => void;
}

export function GroupSessionsProgressCard({
  groupId,
  monthlySessionsCount,
  yearMonth,
  onYearMonthChange,
}: GroupSessionsProgressCardProps) {
  const { hasPermission } = useAuth();
  const canViewAttendance =
    hasPermission(PERMISSIONS.ATTENDANCE_VIEW) || hasPermission(PERMISSIONS.SESSIONS_VIEW);

  const { data, isLoading } = useQuery<GroupSessionsSummaryResponse>({
    queryKey: ['group-sessions-summary', groupId, yearMonth],
    enabled: Boolean(groupId && yearMonth),
    queryFn: async () =>
      (
        await apiClient.get(`/groups/${groupId}/sessions-summary`, {
          params: { yearMonth },
        })
      ).data,
  });

  const target = data?.monthlySessionsCount ?? Math.max(1, monthlySessionsCount || 1);
  const completed = data?.completedCount ?? 0;
  const scheduled = data?.scheduledCount ?? 0;
  const cancelled = data?.cancelledCount ?? 0;
  const extra = data?.extraSessionsCount ?? 0;
  const percent = data?.completionPercent ?? 0;
  const sessions = data?.sessions ?? [];
  const monthLabel = formatYearMonthAr(yearMonth);

  const isCompletedTarget = completed >= target;
  const progressBarColor =
    extra > 0
      ? 'bg-amber-500'
      : isCompletedTarget
        ? 'bg-emerald-500'
        : 'bg-primary';

  return (
    <Card className="border-primary/20 bg-gradient-to-l from-primary/[0.02] via-card to-card">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-base font-extrabold">
              <CalendarCheck2 className="h-4.5 w-4.5 text-primary" />
              متابعة حصص المجموعة لشهر {monthLabel}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              عدّاد الحصص المنفّذة فعلياً مقارنة بحصص الاشتراك الشهري ({target} حصص)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MonthPicker
              value={yearMonth}
              onChange={onYearMonthChange}
              className="w-40"
            />
            {canViewAttendance && (
              <Link to="/attendance">
                <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold">
                  <ExternalLink className="h-3.5 w-3.5" />
                  إدارة الحصص
                </Button>
              </Link>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="h-20 animate-pulse rounded-xl bg-muted/60" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <span>الحصص المنفّذة فعلياً</span>
                  {extra > 0 ? (
                    <Badge variant="warning" className="gap-1 text-[10px]">
                      <Sparkles className="h-3 w-3" />+{extra} إضافية
                    </Badge>
                  ) : isCompletedTarget ? (
                    <Badge variant="success" className="gap-1 text-[10px]">
                      <CheckCircle2 className="h-3 w-3" />
                      مكتمل
                    </Badge>
                  ) : (
                    <Badge variant="info" className="text-[10px]">
                      {percent}%
                    </Badge>
                  )}
                </div>
                <p className="mt-1.5 text-2xl font-black text-foreground tabular-nums">
                  {completed}{' '}
                  <span className="text-sm font-bold text-muted-foreground">
                    من {target} حصص
                  </span>
                </p>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${progressBarColor}`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                  <span>الحصص المجدولة المتبقية</span>
                  <CalendarClock className="h-4 w-4 text-primary" />
                </div>
                <p className="mt-1.5 text-2xl font-black text-foreground tabular-nums">
                  {scheduled}{' '}
                  <span className="text-sm font-bold text-muted-foreground">حصة</span>
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {scheduled > 0
                    ? 'في انتظار انعقاد الحصة وتحضير المجموعة'
                    : 'لا توجد حصص مجدولة متبقية في هذا الشهر'}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                  <span>الحصص الملغاة</span>
                  <CalendarX2 className="h-4 w-4 text-rose-500" />
                </div>
                <p className="mt-1.5 text-2xl font-black text-foreground tabular-nums">
                  {cancelled}{' '}
                  <span className="text-sm font-bold text-muted-foreground">حصة</span>
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  لا تُحتسب ضمن عدّاد الحصص المنفّذة
                </p>
              </div>
            </div>

            {sessions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-3 text-center text-xs text-muted-foreground">
                لا توجد حصص مسجّلة لهذه المجموعة في شهر {monthLabel} حتى الآن.
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-bold text-muted-foreground">
                  جدول حصص شهر {monthLabel} ({sessions.length}):
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {sessions.map((session) => {
                    const dateObj = new Date(`${session.sessionDate}T00:00:00`);
                    const dayName = Number.isNaN(dateObj.getTime())
                      ? ''
                      : ARABIC_DAYS[dateObj.getDay()];
                    const isCompleted = session.status === SessionStatus.COMPLETED;
                    const isCancelled = session.status === SessionStatus.CANCELLED;
                    const isExtra =
                      isCompleted &&
                      session.sequenceInMonth !== null &&
                      session.sequenceInMonth > target;

                    return (
                      <div
                        key={session.id}
                        className={`rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                          isCompleted
                            ? isExtra
                              ? 'border-amber-500/35 bg-amber-500/[0.05]'
                              : 'border-emerald-500/30 bg-emerald-500/[0.04]'
                            : isCancelled
                              ? 'border-rose-500/25 bg-rose-500/[0.03] opacity-75'
                              : 'border-border bg-card'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          {isCompleted && session.sequenceInMonth !== null ? (
                            <Badge variant={isExtra ? 'warning' : 'success'} className="text-[10px]">
                              {isExtra
                                ? `الحصة ${session.sequenceInMonth} من ${target} (إضافية)`
                                : `الحصة ${session.sequenceInMonth} من ${target}`}
                            </Badge>
                          ) : isCancelled ? (
                            <Badge variant="danger" className="text-[10px]">
                              ملغاة
                            </Badge>
                          ) : (
                            <Badge variant="info" className="text-[10px]">
                              مجدولة
                            </Badge>
                          )}
                          {session.recordedCount > 0 && (
                            <span className="text-[10px] font-bold text-muted-foreground">
                              حضر {session.presentCount}/{session.recordedCount}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 font-bold text-foreground">
                          {dayName} — {formatDateAr(session.sessionDate)}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                          {formatTimeRangeAr(session.startTime, session.endTime)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
