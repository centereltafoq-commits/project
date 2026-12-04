import * as React from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  DoorOpen,
  MapPin,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { Badge, Card } from '@/design-system';
import { cn } from '@/lib/cn';
import { ARABIC_DAYS, formatDateAr, formatTimeRangeAr } from '@/lib/formatters';
import {
  CalendarViewMode,
  resolveEventVisualState,
  toIsoDate,
  UnifiedCalendarEvent,
} from './calendar.types';
import {
  buildAllClassroomsDaySchedule,
  ClassroomDaySchedule,
  ClassroomScheduleRoom,
  ClassroomTimelineSegment,
  formatDurationAr,
} from './classroom-schedule.helper';

type RoomQuickFilter = 'all' | 'free_only' | 'has_sessions';

interface ClassroomScheduleViewProps {
  rooms: ClassroomScheduleRoom[];
  days: Date[];
  anchorDate: Date;
  eventsByDate: Map<string, UnifiedCalendarEvent[]>;
  classroomFilterId?: string;
  viewMode?: CalendarViewMode;
  rangeOccupancyByRoomId?: Map<string, number>;
  onSelectEvent: (ev: UnifiedCalendarEvent) => void;
}

export function ClassroomScheduleView({
  rooms,
  days,
  anchorDate,
  eventsByDate,
  classroomFilterId,
  viewMode = 'day',
  rangeOccupancyByRoomId,
  onSelectEvent,
}: ClassroomScheduleViewProps) {
  const todayIso = toIsoDate(new Date());
  const anchorIso = toIsoDate(anchorDate);

  const [selectedIso, setSelectedIso] = React.useState<string>(anchorIso);
  const [quickFilter, setQuickFilter] = React.useState<RoomQuickFilter>('all');

  React.useEffect(() => {
    const dayIsos = days.map(toIsoDate);
    if (dayIsos.includes(anchorIso)) {
      setSelectedIso(anchorIso);
    } else if (dayIsos.includes(todayIso)) {
      setSelectedIso(todayIso);
    } else if (dayIsos.length > 0) {
      setSelectedIso(dayIsos[0]);
    }
  }, [days, anchorIso, todayIso]);

  const selectedDateObj = React.useMemo(() => {
    const match = days.find((d) => toIsoDate(d) === selectedIso);
    return match ?? anchorDate;
  }, [days, selectedIso, anchorDate]);

  const dayEvents = eventsByDate.get(selectedIso) ?? [];

  const { schedules, unassignedEvents } = React.useMemo(
    () =>
      buildAllClassroomsDaySchedule({
        rooms,
        dayEvents,
        classroomFilterId,
      }),
    [rooms, dayEvents, classroomFilterId],
  );

  const dayStats = React.useMemo(() => {
    let fullyFree = 0;
    let withSessions = 0;
    let unavailable = 0;
    for (const sc of schedules) {
      if (sc.isUnavailable) {
        unavailable += 1;
      } else if (sc.occupiedCount > 0 || sc.maintenanceCount > 0) {
        withSessions += 1;
      } else {
        fullyFree += 1;
      }
    }
    return { fullyFree, withSessions, unavailable };
  }, [schedules]);

  const visibleSchedules = React.useMemo(() => {
    if (quickFilter === 'free_only') {
      return schedules.filter(
        (sc) => !sc.isUnavailable && sc.occupiedCount === 0 && sc.maintenanceCount === 0,
      );
    }
    if (quickFilter === 'has_sessions') {
      return schedules.filter(
        (sc) => sc.occupiedCount > 0 || sc.maintenanceCount > 0,
      );
    }
    return schedules;
  }, [schedules, quickFilter]);

  if (rooms.length === 0) {
    return (
      <Card className="p-12 text-center text-sm text-muted-foreground">
        لا توجد قاعات دراسية مسجلة لعرض جدولها.
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {days.length > 1 && (
        <Card className="p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-bold text-foreground">
              اختر اليوم لعرض جدول القاعات (متاحة / مشغولة):
            </span>
            <span>{days.length} يوم في النطاق</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {days.map((d) => {
              const iso = toIsoDate(d);
              const isSelected = iso === selectedIso;
              const isToday = iso === todayIso;
              const count = (eventsByDate.get(iso) ?? []).filter(
                (ev) => ev.status !== 'CANCELLED',
              ).length;

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedIso(iso)}
                  className={cn(
                    'flex min-w-[104px] shrink-0 flex-col items-center rounded-xl border px-3 py-2 text-center transition-all',
                    isSelected
                      ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                      : isToday
                        ? 'border-primary/40 bg-primary/5 text-foreground hover:bg-primary/10'
                        : 'border-border bg-muted/30 text-foreground hover:bg-accent/50',
                  )}
                >
                  <span className="text-[11px] font-bold">
                    {ARABIC_DAYS[d.getDay()]}
                  </span>
                  <span className="mt-0.5 text-xs font-extrabold">
                    {d.getDate()}/{d.getMonth() + 1}
                  </span>
                  <span
                    className={cn(
                      'mt-1 rounded-full px-2 py-0.5 text-[10px] font-bold',
                      isSelected
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : count > 0
                          ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                    )}
                  >
                    {count > 0 ? `${count} موعد` : 'فاضي'}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-base font-extrabold text-foreground">
            <Building2 className="h-4 w-4 text-primary" />
            جدول القاعات ليوم {ARABIC_DAYS[selectedDateObj.getDay()]} —{' '}
            {formatDateAr(selectedIso)}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="success">
              متاحة بالكامل: {dayStats.fullyFree}
            </Badge>
            <Badge variant="info">
              بها حصص / حجوزات: {dayStats.withSessions}
            </Badge>
            {dayStats.unavailable > 0 && (
              <Badge variant="danger">
                صيانة / متوقفة: {dayStats.unavailable}
              </Badge>
            )}
          </div>
        </div>

        <div className="inline-flex self-start rounded-xl border border-border bg-muted/40 p-1 sm:self-auto">
          {(
            [
              { id: 'all', label: `الكل (${schedules.length})` },
              { id: 'free_only', label: `متاحة بالكامل (${dayStats.fullyFree})` },
              {
                id: 'has_sessions',
                label: `بها حصص (${dayStats.withSessions})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setQuickFilter(tab.id)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-bold transition-all',
                quickFilter === tab.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </Card>

      {visibleSchedules.length === 0 ? (
        <Card className="p-10 text-center text-sm text-muted-foreground">
          لا توجد قاعات مطابقة للتصفية الحالية في هذا اليوم.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visibleSchedules.map((schedule) => (
            <ClassroomDayCard
              key={schedule.room.id}
              schedule={schedule}
              viewMode={viewMode}
              rangeOccupiedMinutes={rangeOccupancyByRoomId?.get(schedule.room.id)}
              onSelectEvent={onSelectEvent}
            />
          ))}
        </div>
      )}

      {unassignedEvents.length > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            مواعيد مجموعات بدون قاعة في هذا اليوم ({unassignedEvents.length}) — اضغط
            لتخصيص قاعة متاحة
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {unassignedEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev)}
                className="flex flex-col gap-1 rounded-xl border border-dashed border-amber-500/60 bg-background/80 p-3 text-right transition-colors hover:bg-amber-500/15"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {formatTimeRangeAr(ev.startTime, ev.endTime)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" />
                    اختر قاعة
                  </span>
                </div>
                <div className="font-bold text-foreground">
                  {ev.groupName ?? ev.title}
                </div>
                <div className="text-xs text-muted-foreground">
                  {ev.teacherName ? `أ/ ${ev.teacherName}` : ev.subtitle}
                </div>
              </button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function ClassroomDayCard({
  schedule,
  viewMode,
  rangeOccupiedMinutes,
  onSelectEvent,
}: {
  schedule: ClassroomDaySchedule;
  viewMode: CalendarViewMode;
  rangeOccupiedMinutes?: number;
  onSelectEvent: (ev: UnifiedCalendarEvent) => void;
}) {
  const { room, isUnavailable, unavailableReason, segments } = schedule;
  const isCompletelyFree =
    !isUnavailable &&
    schedule.occupiedCount === 0 &&
    schedule.maintenanceCount === 0;
  const rangePeriodLabel = viewMode === 'week' ? 'الأسبوع' : 'الشهر';

  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
              isUnavailable
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                : isCompletelyFree
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-blue-500/40 bg-blue-500/15 text-blue-700 dark:text-blue-300',
            )}
          >
            {isUnavailable ? (
              <Wrench className="h-5 w-5" />
            ) : (
              <Building2 className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-extrabold text-foreground">
                {room.name}
              </h4>
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-bold text-muted-foreground">
                قاعة {room.roomNumber}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3 w-3" />
                السعة: {room.maxCapacity} طالب
              </span>
              {!isUnavailable && (
                <>
                  <span>
                    مشغول:{' '}
                    <strong className="text-foreground">
                      {schedule.totalOccupiedMinutes > 0
                        ? formatDurationAr(schedule.totalOccupiedMinutes)
                        : 'لا يوجد'}
                    </strong>
                  </span>
                  <span>
                    متاح:{' '}
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {formatDurationAr(schedule.totalFreeMinutes)}
                    </strong>
                  </span>
                  {viewMode !== 'day' &&
                    typeof rangeOccupiedMinutes === 'number' && (
                      <span>
                        إجمالي {rangePeriodLabel}:{' '}
                        <strong className="text-primary">
                          {rangeOccupiedMinutes > 0
                            ? formatDurationAr(rangeOccupiedMinutes)
                            : '0 ساعة'}
                        </strong>
                      </span>
                    )}
                </>
              )}
            </div>
          </div>
        </div>

        <div>
          {isUnavailable ? (
            <Badge variant="danger">{unavailableReason}</Badge>
          ) : isCompletelyFree ? (
            <Badge variant="success">متاحة طوال اليوم</Badge>
          ) : (
            <Badge variant="info">
              {schedule.occupiedCount > 0
                ? `${schedule.occupiedCount} ${schedule.occupiedCount === 1 ? 'حصة' : 'حصص'}`
                : 'صيانة مجدولة'}
            </Badge>
          )}
        </div>
      </div>

      <div className="space-y-2 p-4">
        {isUnavailable && segments.length === 0 ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-center text-xs font-semibold text-rose-800 dark:text-rose-200">
            هذه القاعة {unavailableReason} وغير متاحة للحجز حالياً.
          </div>
        ) : (
          segments.map((seg, idx) => (
            <TimelineSegmentRow
              key={
                seg.kind === 'FREE'
                  ? `free-${seg.startTime}-${seg.endTime}-${idx}`
                  : seg.event.id
              }
              segment={seg}
              onSelectEvent={onSelectEvent}
            />
          ))
        )}
      </div>
    </Card>
  );
}

function TimelineSegmentRow({
  segment,
  onSelectEvent,
}: {
  segment: ClassroomTimelineSegment;
  onSelectEvent: (ev: UnifiedCalendarEvent) => void;
}) {
  if (segment.kind === 'FREE') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/5 px-3 py-2.5 text-xs">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 font-bold text-emerald-800 dark:text-emerald-300">
            <DoorOpen className="h-3.5 w-3.5" />
            متاحة / فاضية
          </span>
          <span className="font-bold text-foreground">
            {formatTimeRangeAr(segment.startTime, segment.endTime)}
          </span>
        </div>
        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
          لمدة {formatDurationAr(segment.durationMinutes)}
        </span>
      </div>
    );
  }

  if (segment.kind === 'MAINTENANCE') {
    return (
      <button
        type="button"
        onClick={() => onSelectEvent(segment.event)}
        className="flex w-full flex-col gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-right text-xs transition-colors hover:bg-rose-500/20 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-1 font-bold text-rose-800 dark:text-rose-200">
            <Wrench className="h-3.5 w-3.5" />
            صيانة
          </span>
          <div>
            <div className="font-extrabold text-foreground">
              {segment.event.title}
            </div>
            {segment.event.subtitle && (
              <div className="text-[11px] text-muted-foreground">
                {segment.event.subtitle}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-bold text-rose-800 dark:text-rose-200">
          <Clock className="h-3.5 w-3.5" />
          {formatTimeRangeAr(segment.startTime, segment.endTime)}
        </div>
      </button>
    );
  }

  const ev = segment.event;
  const vState = resolveEventVisualState(ev);
  const isCompleted = vState === 'COMPLETED';

  return (
    <button
      type="button"
      onClick={() => onSelectEvent(ev)}
      className={cn(
        'flex w-full flex-col gap-2 rounded-xl border px-3 py-2.5 text-right text-xs transition-colors sm:flex-row sm:items-center sm:justify-between',
        isCompleted
          ? 'border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20'
          : 'border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20',
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-bold',
            isCompleted
              ? 'bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
              : 'bg-blue-500/20 text-blue-900 dark:text-blue-200',
          )}
        >
          {isCompleted ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <Clock className="h-3.5 w-3.5" />
          )}
          {isCompleted ? 'مشغولة (تم الحضور)' : 'مشغولة'}
        </span>
        <div className="min-w-0">
          <div className="font-extrabold text-foreground">
            {ev.groupName ?? ev.title}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
            {ev.subject && <span>المادة: {ev.subject}</span>}
            {ev.teacherName && (
              <span className="inline-flex items-center gap-1">
                <User className="h-3 w-3" />
                {ev.teacherName}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="font-extrabold text-foreground">
          {formatTimeRangeAr(segment.startTime, segment.endTime)}
        </span>
        <span className="text-[10px] text-muted-foreground">
          {formatDurationAr(segment.durationMinutes)}
        </span>
      </div>
    </button>
  );
}
