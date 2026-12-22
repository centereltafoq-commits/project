import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle,
  Clock,
  Edit3,
  ExternalLink,
  Plus,
  Search,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Modal,
  Select,
  useToast,
} from '@/design-system';
import {
  apiClient,
  extractErrorMessage,
  extractScheduleConflict,
  ScheduleConflictInfo,
} from '@/lib/api-client';
import { ARABIC_DAYS, formatTimeRangeAr } from '@/lib/formatters';
import { confirmAction } from '@/lib/alerts';
import { AllocatedGroupItem, ClassroomRow } from './classrooms.types';

interface ClassroomAllocationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classroom: ClassroomRow | null;
}

interface UnallocatedGroup {
  id: string;
  groupCode: string;
  name: string;
  subject: string;
  gradeLevel: string;
  teacherName: string;
  defaultClassroomId?: string | null;
  defaultClassroomName?: string | null;
  assignedClassroomNames?: string[];
  maxStudents: number;
  enrolledCount: number;
  scheduleSlots: Array<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    classroomId?: string | null;
  }>;
}

interface DraftSlot {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

type ModalViewMode = 'list' | 'assign' | 'edit';

interface ConflictWarningItem {
  message: string;
  conflictingGroupId?: string;
  conflictingGroupName?: string;
}

export function ClassroomAllocationModal({
  open,
  onOpenChange,
  classroom,
}: ClassroomAllocationModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [viewMode, setViewMode] = React.useState<ModalViewMode>('list');
  const [listSearch, setListSearch] = React.useState('');
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>('');
  const [draftSlots, setDraftSlots] = React.useState<DraftSlot[]>([]);
  const [updateUpcoming, setUpdateUpcoming] = React.useState<boolean>(true);
  const [allowOverCapacity, setAllowOverCapacity] = React.useState<boolean>(false);
  const [includeAll, setIncludeAll] = React.useState<boolean>(false);
  const [serverConflict, setServerConflict] = React.useState<ScheduleConflictInfo | null>(null);

  React.useEffect(() => {
    if (!open) {
      setViewMode('list');
      setListSearch('');
      setSelectedGroupId('');
      setDraftSlots([]);
      setAllowOverCapacity(false);
      setIncludeAll(false);
      setServerConflict(null);
    }
  }, [open, classroom?.id]);

  const {
    data: allocatedData,
    isLoading: isAllocatedLoading,
  } = useQuery<{ classroom: ClassroomRow; groups: AllocatedGroupItem[] }>({
    queryKey: ['classroom-allocated-groups', classroom?.id],
    enabled: Boolean(open && classroom?.id),
    queryFn: async () =>
      (await apiClient.get(`/classrooms/${classroom!.id}/allocated-groups`)).data,
  });

  const { data: unallocatedGroups } = useQuery<UnallocatedGroup[]>({
    queryKey: ['classroom-unallocated-groups', includeAll],
    enabled: Boolean(open && viewMode === 'assign'),
    queryFn: async () =>
      (
        await apiClient.get('/classrooms/unallocated-groups', {
          params: { includeAll: includeAll ? 'true' : 'false' },
        })
      ).data,
  });

  const allocatedGroups = allocatedData?.groups ?? [];

  const filteredAllocatedGroups = React.useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    if (!q) return allocatedGroups;
    return allocatedGroups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.groupCode.toLowerCase().includes(q) ||
        g.teacherName.toLowerCase().includes(q) ||
        g.subject.toLowerCase().includes(q),
    );
  }, [allocatedGroups, listSearch]);

  const selectedGroup = React.useMemo(() => {
    const fromAllocated = allocatedGroups.find((g) => g.id === selectedGroupId);
    if (fromAllocated) {
      return {
        ...fromAllocated,
        defaultClassroomId: classroom?.id ?? null,
        defaultClassroomName: classroom?.name ?? null,
      } as UnallocatedGroup;
    }
    return (unallocatedGroups ?? []).find((g) => g.id === selectedGroupId);
  }, [unallocatedGroups, allocatedGroups, selectedGroupId, classroom]);

  React.useEffect(() => {
    if (!selectedGroup || !classroom) {
      setDraftSlots([]);
      return;
    }
    const existingForThisRoom = (selectedGroup.scheduleSlots ?? []).filter(
      (s) => !s.classroomId || s.classroomId === classroom.id,
    );
    setDraftSlots(
      existingForThisRoom.map((s) => ({
        dayOfWeek: Number(s.dayOfWeek),
        startTime: s.startTime.slice(0, 5),
        endTime: s.endTime.slice(0, 5),
      })),
    );
  }, [selectedGroup?.id, classroom?.id]);

  const conflictWarnings = React.useMemo<ConflictWarningItem[]>(() => {
    if (!selectedGroup || !classroom) return [];
    const warnings: ConflictWarningItem[] = [];

    for (let i = 0; i < draftSlots.length; i++) {
      const slotA = draftSlots[i];
      if (!slotA.startTime || !slotA.endTime || slotA.startTime >= slotA.endTime) {
        const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
        warnings.push({
          message: `موعد غير صالح يوم (${dayName}): وقت النهاية يجب أن يكون بعد وقت البداية`,
        });
        continue;
      }

      for (let j = i + 1; j < draftSlots.length; j++) {
        const slotSelf = draftSlots[j];
        if (
          Number(slotA.dayOfWeek) === Number(slotSelf.dayOfWeek) &&
          slotA.startTime < slotSelf.endTime &&
          slotA.endTime > slotSelf.startTime
        ) {
          const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
          warnings.push({
            message: `تعارض داخلي بين مواعيد المجموعة نفسها يوم (${dayName})`,
          });
        }
      }

      for (const existingGroup of allocatedGroups) {
        if (existingGroup.id === selectedGroup.id) continue;
        for (const slotB of existingGroup.slotsForThisRoom ?? []) {
          const bStart = slotB.startTime.slice(0, 5);
          const bEnd = slotB.endTime.slice(0, 5);
          if (
            Number(slotA.dayOfWeek) === Number(slotB.dayOfWeek) &&
            slotA.startTime < bEnd &&
            slotA.endTime > bStart
          ) {
            const dayName = ARABIC_DAYS[slotA.dayOfWeek] ?? String(slotA.dayOfWeek);
            warnings.push({
              message: `تعارض مع "${existingGroup.name}" يوم (${dayName}) (${formatTimeRangeAr(bStart, bEnd)})`,
              conflictingGroupId: existingGroup.id,
              conflictingGroupName: existingGroup.name,
            });
          }
        }
      }
    }
    return warnings;
  }, [selectedGroup, classroom, allocatedGroups, draftSlots]);

  React.useEffect(() => {
    setServerConflict(null);
  }, [selectedGroupId, viewMode, draftSlots]);

  const isOverCapacity = React.useMemo(() => {
    if (!selectedGroup || !classroom) return false;
    return (
      selectedGroup.enrolledCount > classroom.maxCapacity ||
      selectedGroup.maxStudents > classroom.maxCapacity
    );
  }, [selectedGroup, classroom]);

  const invalidateAll = React.useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['classroom-allocated-groups'] });
    queryClient.invalidateQueries({ queryKey: ['classroom-unallocated-groups'] });
    queryClient.invalidateQueries({ queryKey: ['classroom-schedule'] });
    queryClient.invalidateQueries({ queryKey: ['classrooms'] });
    queryClient.invalidateQueries({ queryKey: ['classrooms-available'] });
    queryClient.invalidateQueries({ queryKey: ['groups'] });
    queryClient.invalidateQueries({ queryKey: ['group-detail'] });
    queryClient.invalidateQueries({ queryKey: ['groups-lookups'] });
    queryClient.invalidateQueries({ queryKey: ['attendance-sessions'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    queryClient.invalidateQueries({ queryKey: ['calendar-events'] });
    queryClient.invalidateQueries({ queryKey: ['cloud-sync-status'] });
  }, [queryClient]);

  const allocateMutation = useMutation({
    mutationFn: async () => {
      if (!classroom || !selectedGroup) return;
      const otherRoomSlots = (selectedGroup.scheduleSlots ?? [])
        .filter((s) => s.classroomId && s.classroomId !== classroom.id)
        .map((s) => ({
          dayOfWeek: Number(s.dayOfWeek),
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
          classroomId: s.classroomId ?? null,
        }));
      const mergedSlots = [
        ...otherRoomSlots,
        ...draftSlots.map((s) => ({
          dayOfWeek: Number(s.dayOfWeek),
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
          classroomId: classroom.id,
        })),
      ];
      return apiClient.post(`/classrooms/${classroom.id}/allocate-group`, {
        groupId: selectedGroup.id,
        slots: mergedSlots,
        updateUpcomingSessions: updateUpcoming,
        allowOverCapacity: isOverCapacity ? allowOverCapacity : undefined,
      });
    },
    onSuccess: () => {
      notify('تم حفظ التسكين والمواعيد في القاعة بنجاح', 'success');
      setSelectedGroupId('');
      setDraftSlots([]);
      setServerConflict(null);
      setViewMode('list');
      invalidateAll();
    },
    onError: (err) => {
      const conflict = extractScheduleConflict(err);
      setServerConflict(conflict);
      notify(extractErrorMessage(err), 'error');
    },
  });

  const handleEditConflictingGroup = React.useCallback((groupId: string) => {
    setServerConflict(null);
    setAllowOverCapacity(false);
    setSelectedGroupId(groupId);
    setViewMode('edit');
  }, []);

  const handleOpenConflictingGroupPage = React.useCallback(
    (groupId: string) => {
      onOpenChange(false);
      navigate(`/groups/${groupId}?edit=1`);
    },
    [navigate, onOpenChange],
  );

  const releaseMutation = useMutation({
    mutationFn: async (groupId: string) => {
      if (!classroom) throw new Error('لم يتم تحديد القاعة');
      return apiClient.delete(`/classrooms/${classroom.id}/allocate-group/${groupId}`);
    },
    onSuccess: (_data, releasedGroupId) => {
      notify('تم إخراج المجموعة وتحرير القاعة بنجاح', 'success');
      if (selectedGroupId === releasedGroupId) {
        setSelectedGroupId('');
        setDraftSlots([]);
        setViewMode('list');
      }
      invalidateAll();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!classroom) return null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={`تسكين القاعة: ${classroom.name} (#${classroom.roomNumber})`}
      description={`السعة القصوى: ${classroom.maxCapacity} طالب • ${allocatedGroups.length} مجموعة مسكنة`}
    >
      <div className="space-y-4">
        {/* Top Bar: Mode Switcher or Back Button */}
        {viewMode === 'edit' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1 px-2.5 text-xs font-bold"
                onClick={() => {
                  setViewMode('list');
                  setSelectedGroupId('');
                  setDraftSlots([]);
                }}
              >
                <ArrowRight className="h-3.5 w-3.5" />
                رجوع للقائمة
              </Button>
              <div>
                <div className="text-xs font-extrabold text-foreground">
                  تعديل مواعيد: {selectedGroup?.name}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  المدرس: {selectedGroup?.teacherName} • الطلاب: {selectedGroup?.enrolledCount} /{' '}
                  {classroom.maxCapacity}
                </div>
              </div>
            </div>
            <Badge variant="info">{selectedGroup?.groupCode}</Badge>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-2">
            <div className="inline-flex rounded-lg bg-background p-1 shadow-xs border border-border/60">
              <button
                type="button"
                onClick={() => {
                  setViewMode('list');
                  setSelectedGroupId('');
                  setDraftSlots([]);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition-all ${
                  viewMode === 'list'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                المجموعات بالقاعة ({allocatedGroups.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('assign');
                  setSelectedGroupId('');
                  setDraftSlots([]);
                  setAllowOverCapacity(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-bold transition-all ${
                  viewMode === 'assign'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                تسكين مجموعة جديدة
              </button>
            </div>

            <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <Building2 className="h-3.5 w-3.5 text-primary" />
              <span>
                سعة القاعة: <strong className="text-foreground">{classroom.maxCapacity}</strong> طالب
              </span>
            </div>
          </div>
        )}

        {/* VIEW 1: Allocated Groups List */}
        {viewMode === 'list' && (
          <div className="space-y-3">
            {allocatedGroups.length > 0 && (
              <div className="relative">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="ابحث بسرعة باسم المجموعة أو المدرس أو الكود..."
                  className="h-9 w-full rounded-lg border border-input bg-card pr-9 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                {listSearch && (
                  <button
                    type="button"
                    onClick={() => setListSearch('')}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {isAllocatedLoading ? (
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-28 animate-pulse rounded-xl bg-muted/40" />
                ))}
              </div>
            ) : allocatedGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-muted-foreground">
                  لا توجد مجموعات مسكنة في هذه القاعة حالياً
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setViewMode('assign')}
                  className="gap-1.5"
                >
                  <Plus className="h-4 w-4" />
                  تسكين أول مجموعة بالقاعة
                </Button>
              </div>
            ) : filteredAllocatedGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                لا توجد مجموعة مطابقة للبحث «{listSearch}»
              </div>
            ) : (
              <div className="grid max-h-[440px] grid-cols-1 gap-2.5 overflow-y-auto pl-1 md:grid-cols-2">
                {filteredAllocatedGroups.map((group) => {
                  const slots = group.slotsForThisRoom?.length
                    ? group.slotsForThisRoom
                    : group.scheduleSlots;
                  const overCap = group.enrolledCount > classroom.maxCapacity;

                  return (
                    <div
                      key={group.id}
                      className="flex flex-col justify-between gap-2.5 rounded-xl border border-border bg-card p-3.5 transition-all hover:border-primary/40 hover:shadow-xs"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h5 className="truncate text-xs font-extrabold text-foreground" title={group.name}>
                              {group.name}
                            </h5>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="font-mono font-bold text-primary">{group.groupCode}</span>
                              <span>•</span>
                              <span>أ/ {group.teacherName}</span>
                            </div>
                          </div>
                          <Badge
                            variant={overCap ? 'danger' : 'neutral'}
                            className="shrink-0 text-[10px]"
                          >
                            {group.enrolledCount} / {classroom.maxCapacity} طالب
                          </Badge>
                        </div>

                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {slots.length === 0 ? (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400">
                              بدون مواعيد محددة
                            </span>
                          ) : (
                            slots.map((s, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary"
                              >
                                <Calendar className="h-3 w-3" />
                                {ARABIC_DAYS[s.dayOfWeek]} {formatTimeRangeAr(s.startTime, s.endTime)}
                              </span>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-1.5 border-t border-border/60 pt-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7.5 flex-1 gap-1 text-xs font-bold"
                          onClick={() => {
                            setSelectedGroupId(group.id);
                            setAllowOverCapacity(overCap);
                            setViewMode('edit');
                          }}
                        >
                          <Clock className="h-3.5 w-3.5 text-primary" />
                          تعديل المواعيد
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7.5 gap-1 px-2.5 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                          title="إخراج المجموعة وتحرير القاعة"
                          isLoading={releaseMutation.isPending}
                          onClick={async () => {
                            const confirmed = await confirmAction({
                              title: 'إخراج المجموعة من القاعة',
                              text: `هل أنت متأكد من إخراج المجموعة "${group.name}" من هذه القاعة وإزالة مواعيدها المرتبطة بها من الجدول؟`,
                              isDestructive: true,
                              confirmButtonText: 'نعم، إخراج وإزالة المواعيد',
                            });
                            if (confirmed) {
                              releaseMutation.mutate(group.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          إخراج
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* VIEW 2: Assign New Group */}
        {viewMode === 'assign' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/15 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-foreground">
                  1. اختر المجموعة المراد تسكينها في القاعة:
                </label>
                <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeAll(false);
                      setSelectedGroupId('');
                    }}
                    className={`rounded-md px-2.5 py-1 font-bold transition-colors ${
                      !includeAll
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    بدون قاعة فقط
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeAll(true);
                      setSelectedGroupId('');
                    }}
                    className={`rounded-md px-2.5 py-1 font-bold transition-colors ${
                      includeAll
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    كل المجموعات (نقل)
                  </button>
                </div>
              </div>

              <Select
                searchable
                searchPlaceholder="ابحث باسم المجموعة أو الكود أو المدرس..."
                placeholder="اختر المجموعة..."
                value={selectedGroupId}
                onChange={(e) => {
                  setSelectedGroupId(e.target.value);
                  setAllowOverCapacity(false);
                }}
                options={(unallocatedGroups ?? []).map((g) => {
                  const roomLabel = g.assignedClassroomNames?.length
                    ? g.assignedClassroomNames.join('، ')
                    : g.defaultClassroomName;
                  return {
                    value: g.id,
                    label: `${g.name} (${g.groupCode}) — أ/ ${g.teacherName} [${g.enrolledCount} طالب]${
                      roomLabel ? ` • حالياً: ${roomLabel}` : ''
                    }`,
                  };
                })}
              />
            </div>

            {selectedGroup && (
              <ScheduleSlotsEditor
                selectedGroup={selectedGroup}
                classroom={classroom}
                draftSlots={draftSlots}
                setDraftSlots={setDraftSlots}
                conflictWarnings={conflictWarnings}
                serverConflict={serverConflict}
                allocatedGroups={allocatedGroups}
                onEditConflictingGroup={handleEditConflictingGroup}
                onOpenConflictingGroupPage={handleOpenConflictingGroupPage}
                isOverCapacity={isOverCapacity}
                allowOverCapacity={allowOverCapacity}
                setAllowOverCapacity={setAllowOverCapacity}
                updateUpcoming={updateUpcoming}
                setUpdateUpcoming={setUpdateUpcoming}
                isSubmitting={allocateMutation.isPending}
                submitLabel="تأكيد تسكين المجموعة في القاعة"
                onSubmit={() => allocateMutation.mutate()}
              />
            )}
          </div>
        )}

        {/* VIEW 3: Focused Edit Schedule for Existing Allocated Group */}
        {viewMode === 'edit' && selectedGroup && (
          <ScheduleSlotsEditor
            selectedGroup={selectedGroup}
            classroom={classroom}
            draftSlots={draftSlots}
            setDraftSlots={setDraftSlots}
            conflictWarnings={conflictWarnings}
            serverConflict={serverConflict}
            allocatedGroups={allocatedGroups}
            onEditConflictingGroup={handleEditConflictingGroup}
            onOpenConflictingGroupPage={handleOpenConflictingGroupPage}
            isOverCapacity={isOverCapacity}
            allowOverCapacity={allowOverCapacity}
            setAllowOverCapacity={setAllowOverCapacity}
            updateUpcoming={updateUpcoming}
            setUpdateUpcoming={setUpdateUpcoming}
            isSubmitting={allocateMutation.isPending}
            submitLabel="حفظ تعديل المواعيد"
            onSubmit={() => allocateMutation.mutate()}
          />
        )}
      </div>
    </Modal>
  );
}

interface ScheduleSlotsEditorProps {
  selectedGroup: UnallocatedGroup;
  classroom: ClassroomRow;
  draftSlots: DraftSlot[];
  setDraftSlots: React.Dispatch<React.SetStateAction<DraftSlot[]>>;
  conflictWarnings: ConflictWarningItem[];
  serverConflict: ScheduleConflictInfo | null;
  allocatedGroups: AllocatedGroupItem[];
  onEditConflictingGroup: (groupId: string) => void;
  onOpenConflictingGroupPage: (groupId: string) => void;
  isOverCapacity: boolean;
  allowOverCapacity: boolean;
  setAllowOverCapacity: (v: boolean) => void;
  updateUpcoming: boolean;
  setUpdateUpcoming: (v: boolean) => void;
  isSubmitting: boolean;
  submitLabel: string;
  onSubmit: () => void;
}

function ScheduleSlotsEditor({
  selectedGroup,
  classroom,
  draftSlots,
  setDraftSlots,
  conflictWarnings,
  serverConflict,
  allocatedGroups,
  onEditConflictingGroup,
  onOpenConflictingGroupPage,
  isOverCapacity,
  allowOverCapacity,
  setAllowOverCapacity,
  updateUpcoming,
  setUpdateUpcoming,
  isSubmitting,
  submitLabel,
  onSubmit,
}: ScheduleSlotsEditorProps) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-extrabold text-foreground">
          المواعيد الأسبوعية في القاعة ({draftSlots.length})
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 gap-1 px-3 text-xs font-bold"
          onClick={() =>
            setDraftSlots((prev) => [
              ...prev,
              { dayOfWeek: 6, startTime: '16:00', endTime: '18:00' },
            ])
          }
        >
          <Plus className="h-3.5 w-3.5 text-primary" />
          إضافة موعد
        </Button>
      </div>

      {draftSlots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center text-muted-foreground">
          لا توجد مواعيد محددة — اضغط «إضافة موعد» لاختيار اليوم والوقت.
        </div>
      ) : (
        <div className="space-y-2">
          {draftSlots.map((slot, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 items-end gap-2 rounded-lg border border-border bg-muted/20 p-2.5 sm:grid-cols-[1.2fr_1fr_1fr_auto]"
            >
              <Select
                searchable
                label="اليوم"
                value={String(slot.dayOfWeek)}
                onChange={(e) =>
                  setDraftSlots((prev) =>
                    prev.map((s, i) =>
                      i === idx ? { ...s, dayOfWeek: Number(e.target.value) } : s,
                    ),
                  )
                }
                options={ARABIC_DAYS.map((d, di) => ({ value: String(di), label: d }))}
              />
              <Input
                label="من الساعة"
                type="time"
                value={slot.startTime}
                onChange={(e) =>
                  setDraftSlots((prev) =>
                    prev.map((s, i) =>
                      i === idx ? { ...s, startTime: e.target.value } : s,
                    ),
                  )
                }
              />
              <Input
                label="إلى الساعة"
                type="time"
                value={slot.endTime}
                onChange={(e) =>
                  setDraftSlots((prev) =>
                    prev.map((s, i) =>
                      i === idx ? { ...s, endTime: e.target.value } : s,
                    ),
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-10 px-2.5 text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                title="حذف الموعد"
                onClick={() =>
                  setDraftSlots((prev) => prev.filter((_, i) => i !== idx))
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {conflictWarnings.length > 0 && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive space-y-2">
          <div className="flex items-center gap-1.5 font-bold">
            <XCircle className="h-4 w-4 shrink-0" />
            تعارض زمني في جدول القاعة:
          </div>
          {conflictWarnings.map((w, idx) => (
            <div
              key={idx}
              className="mr-5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span>{w.message}</span>
              {w.conflictingGroupId && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 border-destructive/40 bg-background/80 px-2.5 text-[11px] font-bold text-destructive hover:bg-destructive hover:text-destructive-foreground"
                    onClick={() => onEditConflictingGroup(w.conflictingGroupId!)}
                  >
                    <Edit3 className="h-3 w-3" />
                    تعديل مواعيدها هنا
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 border-destructive/40 bg-background/80 px-2.5 text-[11px] font-bold text-foreground hover:bg-accent"
                    onClick={() => onOpenConflictingGroupPage(w.conflictingGroupId!)}
                  >
                    <ExternalLink className="h-3 w-3" />
                    فتح صفحة المجموعة
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {serverConflict && serverConflict.conflictingGroupId && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive space-y-2">
          <div className="flex items-center gap-1.5 font-bold">
            <XCircle className="h-4 w-4 shrink-0" />
            {serverConflict.message}
          </div>
          <div className="mr-5 flex flex-wrap items-center gap-2">
            {allocatedGroups.some((g) => g.id === serverConflict.conflictingGroupId) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 border-destructive/40 bg-background/80 px-2.5 text-[11px] font-bold text-destructive hover:bg-destructive hover:text-destructive-foreground"
                onClick={() => onEditConflictingGroup(serverConflict.conflictingGroupId!)}
              >
                <Edit3 className="h-3 w-3" />
                تعديل مواعيدها هنا
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 border-destructive/40 bg-background/80 px-2.5 text-[11px] font-bold text-foreground hover:bg-accent"
              onClick={() => onOpenConflictingGroupPage(serverConflict.conflictingGroupId!)}
            >
              <ExternalLink className="h-3 w-3" />
              الانتقال لصفحة المجموعة{serverConflict.conflictingGroupName ? ` (${serverConflict.conflictingGroupName})` : ''}
            </Button>
          </div>
        </div>
      )}

      {isOverCapacity && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-400 space-y-2">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            عدد طلاب المجموعة ({selectedGroup.enrolledCount} مسجل / {selectedGroup.maxStudents} أقصى) يتجاوز سعة القاعة ({classroom.maxCapacity}).
          </div>
          <label className="flex items-center gap-2 cursor-pointer font-medium text-foreground">
            <input
              type="checkbox"
              checked={allowOverCapacity}
              onChange={(e) => setAllowOverCapacity(e.target.checked)}
              className="rounded border-border text-primary focus:ring-primary"
            />
            الموافقة على تجاوز السعة وتسكين المجموعة رغم ذلك
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <label className="flex items-center gap-2 text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={updateUpcoming}
            onChange={(e) => setUpdateUpcoming(e.target.checked)}
            className="rounded border-border text-primary focus:ring-primary"
          />
          تحديث القاعة في جميع الحصص القادمة تلقائياً
        </label>

        <Button
          type="button"
          disabled={
            conflictWarnings.length > 0 || (isOverCapacity && !allowOverCapacity)
          }
          isLoading={isSubmitting}
          onClick={onSubmit}
          className="gap-1.5 font-bold"
        >
          <CheckCircle className="h-4 w-4" />
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
