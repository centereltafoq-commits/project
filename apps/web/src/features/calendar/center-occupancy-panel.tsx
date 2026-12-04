import * as React from 'react';
import {
  Activity,
  Award,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  Timer,
} from 'lucide-react';
import { Badge, Card } from '@/design-system';
import { cn } from '@/lib/cn';
import { CalendarViewMode } from './calendar.types';
import {
  CenterOccupancySummary,
  formatDurationAr,
  formatHoursCompactAr,
} from './classroom-schedule.helper';

const PERIOD_LABELS: Record<CalendarViewMode, string> = {
  day: 'اليوم',
  week: 'الأسبوع',
  month: 'الشهر',
};

interface CenterOccupancyPanelProps {
  summary: CenterOccupancySummary;
  viewMode: CalendarViewMode;
  rangeLabel: string;
}

export function CenterOccupancyPanel({
  summary,
  viewMode,
  rangeLabel,
}: CenterOccupancyPanelProps) {
  const [expanded, setExpanded] = React.useState(true);
  const periodLabel = PERIOD_LABELS[viewMode];
  const topRoom =
    summary.rooms.length > 0 && summary.rooms[0].totalOccupiedMinutes > 0
      ? summary.rooms[0]
      : null;

  return (
    <Card className="overflow-hidden border-primary/20">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-primary/5 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-foreground">
                ساعات إشغال السنتر والقاعات ({periodLabel})
              </h3>
              <Badge variant="info">{rangeLabel}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              إجمالي ساعات تشغيل السنتر وتفصيل ساعات العمل لكل قاعة خلال{' '}
              {periodLabel} المحدد
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground transition-colors hover:bg-accent"
        >
          {expanded ? (
            <>
              إخفاء تفصيل القاعات
              <ChevronUp className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              عرض تفصيل القاعات ({summary.rooms.length})
              <ChevronDown className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>

      <div className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>إجمالي ساعات إشغال القاعات ({periodLabel})</span>
              <Clock className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-1.5 text-xl font-extrabold text-foreground">
              {summary.totalRoomMinutes > 0
                ? formatDurationAr(summary.totalRoomMinutes)
                : '0 ساعة'}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              مجموع ساعات عمل كل القاعات ({summary.totalSessionsCount} حصة —{' '}
              {summary.completedSessionsCount} مكتملة)
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>ساعات عمل السنتر الفعلية ({periodLabel})</span>
              <Timer className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-1.5 text-xl font-extrabold text-foreground">
              {summary.centerWallClockMinutes > 0
                ? formatDurationAr(summary.centerWallClockMinutes)
                : '0 ساعة'}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              إجمالي الساعات الفعلية التي كان السنتر يعمل فيها (بدون تكرار الحصص
              المتزامنة)
            </div>
          </div>

          <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>أكثر قاعة تشغيلاً ({periodLabel})</span>
              <Award className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            </div>
            {topRoom ? (
              <>
                <div className="mt-1.5 truncate text-lg font-extrabold text-foreground">
                  {topRoom.room.name}{' '}
                  <span className="text-xs font-bold text-muted-foreground">
                    (قاعة {topRoom.room.roomNumber})
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {formatDurationAr(topRoom.totalOccupiedMinutes)} •{' '}
                  {topRoom.sessionsCount} حصة ({topRoom.sharePercent}% من إشغال
                  السنتر)
                </div>
              </>
            ) : (
              <>
                <div className="mt-1.5 text-lg font-extrabold text-muted-foreground">
                  —
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  لا توجد حصص مسجلة على قاعات في هذا {periodLabel}
                </div>
              </>
            )}
          </div>
        </div>

        {summary.unassignedMinutes > 0 && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
            ملاحظة: توجد حصص لم يتم تحديد قاعة لها بعد بإجمالي{' '}
            <strong>{formatDurationAr(summary.unassignedMinutes)}</strong> في
            هذا {periodLabel}.
          </div>
        )}

        {expanded && summary.rooms.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
              <span>تفصيل ساعات التشغيل لكل قاعة خلال {periodLabel}:</span>
              <span>{summary.rooms.length} قاعة</span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {summary.rooms.map((item) => {
                const hasHours = item.totalOccupiedMinutes > 0;
                return (
                  <div
                    key={item.room.id}
                    className={cn(
                      'rounded-xl border p-3 transition-colors',
                      hasHours
                        ? 'border-border bg-card'
                        : 'border-dashed border-border/70 bg-muted/20',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="truncate text-xs font-extrabold text-foreground">
                            {item.room.name}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                            {item.room.roomNumber}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span>{item.sessionsCount} حصة</span>
                          {viewMode !== 'day' && item.activeDaysCount > 0 && (
                            <span>• {item.activeDaysCount} يوم عمل</span>
                          )}
                          {item.completedMinutes > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              • تم حضور {formatHoursCompactAr(item.completedMinutes)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-left">
                        <div
                          className={cn(
                            'text-xs font-extrabold',
                            hasHours ? 'text-primary' : 'text-muted-foreground',
                          )}
                        >
                          {hasHours
                            ? formatDurationAr(item.totalOccupiedMinutes)
                            : '0 ساعة'}
                        </div>
                        {hasHours && (
                          <div className="text-[10px] font-semibold text-muted-foreground">
                            {item.sharePercent}% من الإجمالي
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          hasHours ? 'bg-primary' : 'bg-transparent',
                        )}
                        style={{
                          width: `${Math.min(100, Math.max(hasHours ? 4 : 0, item.sharePercent))}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
