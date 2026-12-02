import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CheckCircle2, Clock, DoorOpen, Search, Users } from 'lucide-react';
import { Badge, Button, DatePicker, Input, Modal, Select } from '@/design-system';
import { apiClient } from '@/lib/api-client';
import {
  ARABIC_DAYS,
  formatDateAr,
  formatTimeRangeAr,
  getTodayIsoDate,
} from '@/lib/formatters';
import {
  DailyAvailableSlotsResponse,
  formatDurationAr,
} from './classroom-slots.util';
import { ClassroomRow } from './classrooms.types';

interface AvailableClassroomsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function AvailableClassroomsModal({
  open,
  onOpenChange,
}: AvailableClassroomsModalProps) {
  const [mode, setMode] = React.useState<'slots' | 'range'>('slots');

  // Tab 1: All free slots per classroom on a chosen day
  const [slotsQuery, setSlotsQuery] = React.useState({
    date: getTodayIsoDate(),
    workStart: '08:00',
    workEnd: '23:00',
    minDurationMinutes: '60',
    minCapacity: '1',
  });

  // Tab 2: Exact time-range check
  const [availQuery, setAvailQuery] = React.useState({
    date: getTodayIsoDate(),
    startTime: '16:00',
    endTime: '18:00',
    minCapacity: '10',
  });

  const { data: slotsBoard, isFetching: slotsFetching } =
    useQuery<DailyAvailableSlotsResponse>({
      queryKey: ['classrooms-available-slots', slotsQuery],
      enabled: open && mode === 'slots' && slotsQuery.workStart < slotsQuery.workEnd,
      queryFn: async () => {
        const res = await apiClient.get('/classrooms/available-slots', {
          params: {
            date: slotsQuery.date,
            workStart: slotsQuery.workStart,
            workEnd: slotsQuery.workEnd,
            minDurationMinutes: Number(slotsQuery.minDurationMinutes) || 60,
            minCapacity: Number(slotsQuery.minCapacity) || 1,
          },
        });
        return res.data;
      },
    });

  const { data: availableRooms = [], isFetching: rangeFetching } = useQuery<ClassroomRow[]>({
    queryKey: ['classrooms-available', availQuery],
    enabled: open && mode === 'range' && availQuery.startTime < availQuery.endTime,
    queryFn: async () => {
      const res = await apiClient.get('/classrooms/available', {
        params: {
          date: availQuery.date,
          startTime: availQuery.startTime,
          endTime: availQuery.endTime,
          minCapacity: Number(availQuery.minCapacity) || 1,
        },
      });
      return res.data;
    },
  });

  const todayIso = getTodayIsoDate();
  const tomorrowIso = addDaysIso(todayIso, 1);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="المواعيد المتاحة والقاعات الفاضية"
      description="عرض فوري للفترات الفاضية في كل قاعة بدون تعارض مع المجموعات أو الحصص أو الصيانة"
    >
      <div className="space-y-4">
        {/* أزرار التبديل بين عرض كل الفترات الفاضية أو فحص موعد محدد */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          <Button
            size="sm"
            variant={mode === 'slots' ? 'primary' : 'outline'}
            className="gap-1.5 text-xs font-bold"
            onClick={() => setMode('slots')}
          >
            <Clock className="h-3.5 w-3.5" />
            المواعيد الفاضية لكل القاعات
          </Button>
          <Button
            size="sm"
            variant={mode === 'range' ? 'primary' : 'outline'}
            className="gap-1.5 text-xs font-bold"
            onClick={() => setMode('range')}
          >
            <Search className="h-3.5 w-3.5" />
            فحص موعد محدد (من - إلى)
          </Button>
        </div>

        {mode === 'slots' ? (
          <div className="space-y-4">
            {/* شريط التحكم السريع لليوم وساعات العمل */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-5">
              <div className="col-span-2 sm:col-span-2">
                <DatePicker
                  label="اختر اليوم / التاريخ"
                  value={slotsQuery.date}
                  onChange={(d) => setSlotsQuery((prev) => ({ ...prev, date: d }))}
                />
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSlotsQuery((prev) => ({ ...prev, date: todayIso }))}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                      slotsQuery.date === todayIso
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    اليوم
                  </button>
                  <button
                    type="button"
                    onClick={() => setSlotsQuery((prev) => ({ ...prev, date: tomorrowIso }))}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                      slotsQuery.date === tomorrowIso
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    غداً
                  </button>
                </div>
              </div>

              <Input
                label="بداية اليوم"
                type="time"
                value={slotsQuery.workStart}
                onChange={(e) =>
                  setSlotsQuery((prev) => ({ ...prev, workStart: e.target.value }))
                }
              />
              <Input
                label="نهاية اليوم"
                type="time"
                value={slotsQuery.workEnd}
                onChange={(e) =>
                  setSlotsQuery((prev) => ({ ...prev, workEnd: e.target.value }))
                }
              />
              <Select
                label="أقل مدة متاحة"
                value={slotsQuery.minDurationMinutes}
                onChange={(e) =>
                  setSlotsQuery((prev) => ({ ...prev, minDurationMinutes: e.target.value }))
                }
                options={[
                  { value: '30', label: '30 دقيقة فأكثر' },
                  { value: '60', label: 'ساعة فأكثر' },
                  { value: '90', label: 'ساعة ونصف فأكثر' },
                  { value: '120', label: 'ساعتان فأكثر' },
                ]}
              />
            </div>

            {slotsBoard && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-1.5 font-bold text-foreground">
                  <CalendarDays className="h-4 w-4 text-primary" />
                  <span>
                    يوم {ARABIC_DAYS[slotsBoard.dayOfWeek] ?? ''} — {formatDateAr(slotsBoard.date)}
                  </span>
                </div>
                <span>
                  إجمالي القاعات المتاحة للعمل: <strong>{slotsBoard.rooms.length} قاعة</strong>
                </span>
              </div>
            )}

            {slotsFetching ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
            ) : !slotsBoard || slotsBoard.rooms.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
                لا توجد قاعات متاحة حالياً
              </div>
            ) : (
              <div className="max-h-[52vh] space-y-3 overflow-y-auto pl-1">
                {slotsBoard.rooms.map((item) => {
                  const hasFree = item.freeSlots.length > 0;
                  return (
                    <div
                      key={item.classroom.id}
                      className={`rounded-xl border p-3.5 ${
                        hasFree
                          ? 'border-emerald-500/30 bg-card'
                          : 'border-border bg-muted/20'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <DoorOpen className="h-4 w-4 text-primary" />
                          <span className="text-sm font-black text-foreground">
                            {item.classroom.name}
                          </span>
                          <span className="rounded bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-bold text-primary">
                            {item.classroom.roomNumber}
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Users className="h-3.5 w-3.5" />
                            سعة {item.classroom.maxCapacity} طالب
                          </span>
                        </div>

                        {hasFree ? (
                          <Badge variant="success">
                            {item.freeSlots.length} فترة متاحة ({formatDurationAr(item.totalFreeMinutes)})
                          </Badge>
                        ) : (
                          <Badge variant="danger">محجوزة بالكامل</Badge>
                        )}
                      </div>

                      {/* الفترات الفاضية المتاحة */}
                      <div className="mt-2.5 space-y-2">
                        <div>
                          <span className="mb-1.5 block text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                            المواعيد الفاضية المتاحة:
                          </span>
                          {hasFree ? (
                            <div className="flex flex-wrap gap-2">
                              {item.freeSlots.map((slot, idx) => (
                                <div
                                  key={`${item.classroom.id}-free-${idx}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-extrabold text-emerald-700 dark:text-emerald-300"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>{formatTimeRangeAr(slot.startTime, slot.endTime)}</span>
                                  <span className="rounded bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-bold">
                                    {formatDurationAr(slot.durationMinutes)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              لا توجد فترات فاضية تطابق المدة المطلوبة في هذا اليوم
                            </p>
                          )}
                        </div>

                        {/* المواعيد المحجوزة في نفس اليوم للمرجع */}
                        {item.busySlots.length > 0 && (
                          <div className="pt-1">
                            <span className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                              المحجوز في نفس اليوم ({item.busySlots.length}):
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {item.busySlots.map((b, idx) => (
                                <span
                                  key={`${item.classroom.id}-busy-${idx}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground"
                                >
                                  <strong className="text-foreground">{b.label}</strong>
                                  <span>({formatTimeRangeAr(b.startTime, b.endTime)})</span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <DatePicker
                label="التاريخ"
                value={availQuery.date}
                onChange={(d) => setAvailQuery({ ...availQuery, date: d })}
              />
              <Input
                label="من الساعة"
                type="time"
                value={availQuery.startTime}
                onChange={(e) => setAvailQuery({ ...availQuery, startTime: e.target.value })}
              />
              <Input
                label="إلى الساعة"
                type="time"
                value={availQuery.endTime}
                onChange={(e) => setAvailQuery({ ...availQuery, endTime: e.target.value })}
              />
              <Input
                label="الحد الأدنى للسعة"
                type="number"
                min={1}
                value={availQuery.minCapacity}
                onChange={(e) => setAvailQuery({ ...availQuery, minCapacity: e.target.value })}
              />
            </div>
            {rangeFetching ? (
              <div className="h-20 animate-pulse rounded-lg bg-muted" />
            ) : availableRooms.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                لا توجد قاعات شاغرة تطابق الشروط المحددة في هذا الموعد
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {availableRooms.map((rm) => (
                  <div
                    key={rm.id}
                    className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm"
                  >
                    <div>
                      <p className="font-bold">{rm.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {rm.roomNumber} • السعة: {rm.maxCapacity} طالب
                      </p>
                    </div>
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
