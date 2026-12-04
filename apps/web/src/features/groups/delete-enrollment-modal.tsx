import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Button, Modal, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { EnrollmentRow } from './groups.types';

interface DeleteEnrollmentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  enrollment: EnrollmentRow | null;
  groupId: string;
  groupName: string;
}

export function DeleteEnrollmentModal({
  open,
  onOpenChange,
  enrollment,
  groupId,
  groupName,
}: DeleteEnrollmentModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!enrollment) return;
      const res = await apiClient.delete<{
        deleted: boolean;
        enrollmentId: string;
        studentId: string;
        groupId: string;
      }>(`/groups/enrollments/${enrollment.id}`);
      return res.data;
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['group-enrollments', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-active-student-ids', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-detail', groupId] });
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['classroom-allocated-groups'] });
      queryClient.invalidateQueries({ queryKey: ['classroom-unallocated-groups'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      if (res?.studentId) {
        queryClient.invalidateQueries({ queryKey: ['student-profile', res.studentId] });
      } else {
        queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      }
      notify(`تم حذف الطالب ${enrollment?.studentName ?? ''} من المجموعة بنجاح`, 'success');
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!enrollment) return null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="حذف الطالب من المجموعة"
      description={`المجموعة: ${groupName}`}
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-900 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="space-y-1">
            <p className="font-bold text-sm">
              هل أنت متأكد من حذف الطالب ({enrollment.studentName}) من المجموعة نهائياً؟
            </p>
            <p>
              سيتم إزالة اشتراك الطالب من المجموعة وتحديث الحسابات المفتوحة. لن يُسمح بالحذف النهائي إذا كان للطالب مدفوعات أو سجلات حضور أو شهور مالية مغلقة في هذه المجموعة (وفي هذه الحالة يُستخدم زر «إنهاء»).
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={deleteMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            variant="danger"
            isLoading={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate()}
            className="gap-1.5"
          >
            <Trash2 className="h-4 w-4" />
            تأكيد حذف الطالب من المجموعة
          </Button>
        </div>
      </div>
    </Modal>
  );
}
