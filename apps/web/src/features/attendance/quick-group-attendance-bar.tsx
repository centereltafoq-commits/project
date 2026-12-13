import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Users } from 'lucide-react';
import { PERMISSIONS } from '@edu-center/shared';
import { Button, Card, DatePicker, Select, useToast } from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { getTodayIsoDate } from '@/lib/formatters';
import { AttendanceLookups } from './attendance.types';

interface QuickGroupAttendanceBarProps {
  lookups?: AttendanceLookups;
}

interface CompleteGroupForDateResponse {
  id: string;
  groupName?: string;
  alreadyCompleted?: boolean;
  sessionSequenceInMonth?: number | null;
  completedSessionsInMonth?: number;
  monthlySessionsCount?: number;
  isExtraSession?: boolean;
}

export function QuickGroupAttendanceBar({ lookups }: QuickGroupAttendanceBarProps) {
  const { hasPermission } = useAuth();
  const { notify } = useToast();
  const queryClient = useQueryClient();

  const canCompleteGroup =
    hasPermission(PERMISSIONS.ATTENDANCE_RECORD) || hasPermission(PERMISSIONS.SESSIONS_MANAGE);

  const [selectedGroupId, setSelectedGroupId] = React.useState('');
  const [selectedDate, setSelectedDate] = React.useState(getTodayIsoDate());

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<CompleteGroupForDateResponse>(
        '/attendance/groups/complete-date',
        {
          groupId: selectedGroupId,
          sessionDate: selectedDate || undefined,
        },
      );
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['attendance-sessions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['group-sessions-summary'] });
      queryClient.invalidateQueries({ queryKey: ['groups'] });

      const seq = data?.sessionSequenceInMonth;
      const total = data?.monthlySessionsCount;

      if (data?.alreadyCompleted) {
        notify(
          typeof seq === 'number' && typeof total === 'number'
            ? `تم تسجيل حضور هذه المجموعة مسبقاً في هذا التاريخ (الحصة ${seq} من ${total})`
            : 'تم تسجيل حضور هذه المجموعة مسبقاً في هذا التاريخ',
          'info',
        );
      } else if (typeof seq === 'number' && typeof total === 'number') {
        notify(
          data.isExtraSession || seq > total
            ? `تم تسجيل حضور المجموعة بنجاح — الحصة ${seq} من ${total} (حصة إضافية) • بدون تعديل كشف الطلاب`
            : `تم تسجيل حضور المجموعة بنجاح (الحصة ${seq} من ${total} في الاشتراك) • بدون تعديل كشف الطلاب`,
          'success',
        );
      } else {
        notify('تم تسجيل حضور المجموعة بنجاح وتحديث عدّاد الاشتراك والتحصيل', 'success');
      }
      setSelectedGroupId('');
    },
    onError: (err) => {
      notify(extractErrorMessage(err), 'error');
    },
  });

  if (!canCompleteGroup) return null;

  return (
    <Card className="border-emerald-500/30 bg-emerald-500/[0.04] p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-black text-foreground">
            <Users className="h-4 w-4 text-emerald-600" />
            <span>تحضير مجموعة اليوم (حضور المجموعة نفسها)</span>
          </div>
          <p className="text-xs text-muted-foreground">
            اختر المجموعة لتسجيل انعقاد حصتها في النظام واحتسابها في عدّاد الاشتراك والتحصيل (مستقل تماماً عن حضور الطلاب الفردي).
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="w-64">
            <Select
              searchable
              clearable
              label="المجموعة"
              placeholder="اختر المجموعة للتحضير..."
              searchPlaceholder="ابحث باسم المجموعة أو الكود..."
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              options={(lookups?.groups ?? []).map((g) => ({
                value: g.id,
                label: `${g.name} (${g.groupCode})`,
              }))}
            />
          </div>

          <div className="w-44">
            <DatePicker
              label="التاريخ"
              value={selectedDate}
              onChange={setSelectedDate}
            />
          </div>

          <Button
            type="button"
            variant="success"
            disabled={!selectedGroupId}
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate()}
            className="h-10 gap-1.5 px-4 font-bold"
          >
            <CheckCircle2 className="h-4 w-4" />
            تسجيل حضور المجموعة
          </Button>
        </div>
      </div>
    </Card>
  );
}
