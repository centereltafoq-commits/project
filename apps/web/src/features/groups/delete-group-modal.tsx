import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, ShieldAlert, Trash2 } from 'lucide-react';
import { Badge, Button, Modal, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';

interface GroupDeleteTarget {
  id: string;
  name: string;
  groupCode: string;
  isActive?: boolean;
}

interface GroupDeleteCheckResponse {
  groupId: string;
  groupName: string;
  groupCode: string;
  isActive: boolean;
  enrollmentsCount: number;
  activeEnrollmentsCount: number;
  sessionsCount: number;
  completedSessionsCount: number;
  paymentAllocationsCount: number;
  teacherPayoutsCount: number;
  closedOrPaidRecordsCount: number;
  canHardDelete: boolean;
  reasons: string[];
}

interface DeleteGroupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: GroupDeleteTarget | null;
  onDeleted?: () => void;
  onCancelled?: () => void;
}

export function DeleteGroupModal({
  open,
  onOpenChange,
  group,
  onDeleted,
  onCancelled,
}: DeleteGroupModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const { data: check, isLoading } = useQuery<GroupDeleteCheckResponse>({
    queryKey: ['group-delete-check', group?.id],
    enabled: Boolean(open && group?.id),
    queryFn: async () => (await apiClient.get(`/groups/${group!.id}/delete-check`)).data,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['groups'] });
    queryClient.invalidateQueries({ queryKey: ['group-detail'] });
    queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['classrooms'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    queryClient.invalidateQueries({ queryKey: ['report-data'] });
  };

  const deleteMutation = useMutation({
    mutationFn: async () => apiClient.delete(`/groups/${group!.id}`),
    onSuccess: () => {
      invalidateAll();
      notify(`تم حذف المجموعة «${group?.name}» نهائياً بنجاح`, 'success');
      onOpenChange(false);
      onDeleted?.();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => apiClient.post(`/groups/${group!.id}/cancel`),
    onSuccess: (res) => {
      invalidateAll();
      const data = res.data as {
        cancelledEnrollmentsCount?: number;
        cancelledSessionsCount?: number;
      };
      notify(
        `تم إلغاء وإيقاف المجموعة «${group?.name}» بنجاح (إنهاء ${data.cancelledEnrollmentsCount ?? 0} اشتراك وإلغاء ${data.cancelledSessionsCount ?? 0} حصة مجدولة) مع الحفاظ الكامل على الحسابات التاريخية`,
        'success',
      );
      onOpenChange(false);
      onCancelled?.();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!group) return null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={`حذف / إلغاء المجموعة: ${group.name}`}
      description={`كود المجموعة: ${group.groupCode}`}
    >
      <div className="space-y-4">
        {isLoading || !check ? (
          <div className="space-y-2.5 py-4">
            <div className="h-16 animate-pulse rounded-xl bg-muted/60" />
            <div className="h-20 animate-pulse rounded-xl bg-muted/40" />
          </div>
        ) : (
          <>
            {/* ملخص حالة المجموعة */}
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl border border-border bg-muted/30 p-2.5">
                <span className="block text-[11px] text-muted-foreground">الطلاب المسجلين</span>
                <strong className="text-base font-black text-foreground">
                  {check.enrollmentsCount}
                </strong>
                {check.activeEnrollmentsCount > 0 && (
                  <span className="block text-[10px] text-primary">
                    ({check.activeEnrollmentsCount} نشط)
                  </span>
                )}
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-2.5">
                <span className="block text-[11px] text-muted-foreground">الحصص المسجلة</span>
                <strong className="text-base font-black text-foreground">
                  {check.sessionsCount}
                </strong>
                {check.completedSessionsCount > 0 && (
                  <span className="block text-[10px] text-emerald-600">
                    ({check.completedSessionsCount} مكتملة)
                  </span>
                )}
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-2.5">
                <span className="block text-[11px] text-muted-foreground">الحركات المالية</span>
                <strong className="text-base font-black text-foreground">
                  {check.paymentAllocationsCount + check.teacherPayoutsCount}
                </strong>
                <span className="block text-[10px] text-muted-foreground">إيصال / صرف</span>
              </div>
            </div>

            {check.canHardDelete ? (
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/5 p-3.5 text-xs space-y-2">
                <div className="flex items-center gap-2 font-extrabold text-rose-700 dark:text-rose-400">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>المجموعة جاهزة للحذف النهائي بدون التأثير على الحسابات التاريخية</span>
                </div>
                <p className="leading-relaxed text-muted-foreground">
                  لا توجد إيصالات تحصيل أو سندات صرف أو شهور مالية مقفولة مرتبطة بهذه المجموعة.
                  سيتم حذف المجموعة نهائياً مع مواعيدها وحصصها واشتراكاتها المفتوحة ولا يمكن التراجع عن هذا الإجراء.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-2">
                <div className="flex items-center gap-2 font-extrabold text-amber-800 dark:text-amber-300">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>لا يمكن الحذف النهائي لوجود تاريخ مالي مرتبط بالمجموعة</span>
                </div>
                <ul className="list-disc pr-5 space-y-1 text-amber-900/90 dark:text-amber-200/90">
                  {check.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                <p className="pt-1 text-muted-foreground leading-relaxed">
                  لحماية التقارير والإيصالات السابقة، يمكنك الضغط على{' '}
                  <strong>«إلغاء وإيقاف المجموعة»</strong> لإيقافها فوراً وإنهاء الاشتراكات النشطة وإلغاء الحصص المستقبلية فتختفي من القاعات والجدول مع الاحتفاظ الكامل بالحسابات.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={deleteMutation.isPending || cancelMutation.isPending}
              >
                تراجع
              </Button>

              {check.isActive && (
                <Button
                  type="button"
                  variant={check.canHardDelete ? 'outline' : 'danger'}
                  isLoading={cancelMutation.isPending}
                  disabled={deleteMutation.isPending}
                  onClick={() => cancelMutation.mutate()}
                  className="gap-1.5 font-bold"
                >
                  <Ban className="h-4 w-4" />
                  إلغاء وإيقاف المجموعة
                </Button>
              )}

              {check.canHardDelete && (
                <Button
                  type="button"
                  variant="danger"
                  isLoading={deleteMutation.isPending}
                  disabled={cancelMutation.isPending}
                  onClick={() => deleteMutation.mutate()}
                  className="gap-1.5 font-bold"
                >
                  <Trash2 className="h-4 w-4" />
                  حذف المجموعة نهائياً
                </Button>
              )}

              {!check.canHardDelete && !check.isActive && (
                <Badge variant="neutral">المجموعة موقوفة ومؤرشفة بالفعل</Badge>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
