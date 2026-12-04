import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, Loader2, Search, UserPlus } from 'lucide-react';
import { EnrollmentStatus, PaginatedResult } from '@edu-center/shared';
import { Badge, Button, DatePicker, Modal, Textarea, useToast } from '@/design-system';
import { GroupRow } from '@/features/groups/groups.types';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, getTodayIsoDate } from '@/lib/formatters';

interface EnrollStudentInGroupsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  student: {
    id: string;
    fullName: string;
    studentCode: string;
    gradeLevel: string;
  };
  existingEnrollments: Array<{
    groupId: string;
    status: string;
  }>;
}

const EMPTY_GROUPS: GroupRow[] = [];

export function EnrollStudentInGroupsModal({
  open,
  onOpenChange,
  student,
  existingEnrollments,
}: EnrollStudentInGroupsModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [search, setSearch] = React.useState('');
  const [sameGradeOnly, setSameGradeOnly] = React.useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = React.useState<Set<string>>(new Set());
  const [startDate, setStartDate] = React.useState(getTodayIsoDate());
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (open) {
      setSearch('');
      setSameGradeOnly(false);
      setSelectedGroupIds(new Set());
      setStartDate(getTodayIsoDate());
      setNotes('');
    }
  }, [open, student.id]);

  const activeEnrolledGroupIds = React.useMemo(
    () =>
      new Set(
        existingEnrollments
          .filter((e) => e.status === EnrollmentStatus.ACTIVE)
          .map((e) => e.groupId),
      ),
    [existingEnrollments],
  );

  const { data: groups = EMPTY_GROUPS, isLoading } = useQuery<GroupRow[]>({
    queryKey: ['active-groups-for-student-link'],
    enabled: open,
    queryFn: async () => {
      const collected: GroupRow[] = [];
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages && page <= 20) {
        const res = await apiClient.get<PaginatedResult<GroupRow>>('/groups', {
          params: { page, limit: 100, isActive: 'true' },
        });
        collected.push(...(res.data.data ?? []));
        totalPages = res.data.meta?.totalPages ?? 1;
        page += 1;
      }
      return collected;
    },
  });

  const filteredGroups = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (sameGradeOnly && g.gradeLevel !== student.gradeLevel) {
        return false;
      }
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.groupCode.toLowerCase().includes(q) ||
        g.subject.toLowerCase().includes(q) ||
        g.primaryTeacherName.toLowerCase().includes(q) ||
        g.gradeLevel.toLowerCase().includes(q)
      );
    });
  }, [groups, search, sameGradeOnly, student.gradeLevel]);

  const toggleGroup = (groupId: string) => {
    setSelectedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const enrollMutation = useMutation({
    mutationFn: async () => {
      const ids = Array.from(selectedGroupIds);
      const succeeded: string[] = [];
      const failed: Array<{ groupName: string; reason: string }> = [];

      for (const groupId of ids) {
        const grp = groups.find((g) => g.id === groupId);
        try {
          await apiClient.post(`/groups/${groupId}/enrollments`, {
            studentId: student.id,
            startDate: startDate || undefined,
            notes: notes.trim() || undefined,
          });
          succeeded.push(grp?.name ?? groupId);
        } catch (err) {
          failed.push({
            groupName: grp?.name ?? groupId,
            reason: extractErrorMessage(err),
          });
        }
      }

      return { succeeded, failed };
    },
    onSuccess: ({ succeeded, failed }) => {
      queryClient.invalidateQueries({ queryKey: ['student-profile', student.id] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['active-groups-for-student-link'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['group-detail'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });

      if (succeeded.length > 0 && failed.length === 0) {
        notify(
          `تم ربط الطالب (${student.fullName}) بعدد ${succeeded.length} مجموعة بنجاح`,
          'success',
        );
        onOpenChange(false);
      } else if (succeeded.length > 0 && failed.length > 0) {
        notify(
          `تم الربط بـ ${succeeded.length} مجموعة، وتعذر الربط بـ ${failed.length} (${failed[0]!.groupName}: ${failed[0]!.reason})`,
          'info',
        );
        onOpenChange(false);
      } else if (failed.length > 0) {
        notify(`${failed[0]!.groupName}: ${failed[0]!.reason}`, 'error');
      }
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`ربط الطالب بمجموعات: ${student.fullName}`}
      description={`الكود: ${student.studentCode} • الصف: ${student.gradeLevel}`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (selectedGroupIds.size === 0) return;
          enrollMutation.mutate();
        }}
        className="space-y-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم المجموعة أو الكود أو المادة أو المدرس..."
              className="h-10 w-full rounded-lg border border-input bg-card pr-9 pl-3 text-sm"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs font-bold text-foreground">
            <input
              type="checkbox"
              checked={sameGradeOnly}
              onChange={(e) => setSameGradeOnly(e.target.checked)}
              className="h-4 w-4 rounded border-input accent-primary"
            />
            <span>صف الطالب فقط ({student.gradeLevel})</span>
          </label>
        </div>

        <div className="max-h-64 overflow-y-auto rounded-xl border border-border divide-y divide-border bg-card">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>جاري تحميل المجموعات النشطة...</span>
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              لا توجد مجموعات نشطة مطابقة للبحث.
            </div>
          ) : (
            filteredGroups.map((grp) => {
              const isAlreadyEnrolled = activeEnrolledGroupIds.has(grp.id);
              const isFull = grp.activeStudentsCount >= grp.maxStudents;
              const isDisabled = isAlreadyEnrolled || isFull;
              const isSelected = selectedGroupIds.has(grp.id);

              return (
                <label
                  key={grp.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                    isDisabled
                      ? 'cursor-not-allowed bg-muted/30 opacity-65'
                      : isSelected
                        ? 'cursor-pointer bg-primary/10'
                        : 'cursor-pointer hover:bg-muted/30'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      disabled={isDisabled}
                      checked={isSelected || isAlreadyEnrolled}
                      onChange={() => !isDisabled && toggleGroup(grp.id)}
                      className="h-4 w-4 shrink-0 rounded border-input accent-primary"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="font-bold text-foreground truncate">{grp.name}</span>
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                          {grp.groupCode}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground truncate">
                        {grp.subject} • {grp.gradeLevel} • المدرس: {grp.primaryTeacherName}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-bold text-foreground tabular-nums">
                      {formatCurrency(grp.monthlyPrice)}
                    </span>
                    {isAlreadyEnrolled ? (
                      <Badge variant="success" className="gap-1 text-[10px]">
                        <CheckCircle2 className="h-3 w-3" />
                        مشترك بالفعل
                      </Badge>
                    ) : isFull ? (
                      <Badge variant="danger" className="text-[10px]">
                        مكتملة ({grp.activeStudentsCount}/{grp.maxStudents})
                      </Badge>
                    ) : (
                      <Badge variant="neutral" className="text-[10px]">
                        {grp.activeStudentsCount}/{grp.maxStudents}
                      </Badge>
                    )}
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DatePicker
            label="تاريخ بدء الاشتراك"
            value={startDate}
            onChange={setStartDate}
          />
          <Textarea
            label="ملاحظات (اختياري)"
            placeholder="مثال: اشتراك من ملف الطالب مباشرة..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-xs font-semibold text-muted-foreground">
            المحدد حالياً: <strong className="text-primary">{selectedGroupIds.size}</strong> مجموعة
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={enrollMutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={selectedGroupIds.size === 0}
              isLoading={enrollMutation.isPending}
              className="gap-1.5 font-bold"
            >
              <UserPlus className="h-4 w-4" />
              ربط الطالب ({selectedGroupIds.size})
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
