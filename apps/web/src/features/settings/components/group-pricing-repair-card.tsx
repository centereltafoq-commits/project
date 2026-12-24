import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { SystemRole } from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Modal,
  useToast,
} from '@/design-system';
import { useAuth } from '@/features/auth/auth-context';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';

interface GroupPricingRepairGroupPreview {
  groupId: string;
  groupCode: string;
  groupName: string;
  groupMonthlyPrice: number;
  groupSessionsCount: number;
  affectedStudentsCount: number;
  minOldPrice: number;
  maxOldPrice: number;
}

interface MismatchedPaymentSplitGroupPreview {
  groupId: string;
  groupCode: string;
  groupName: string;
  affectedReceiptsCount: number;
  policySummaryLabel: string;
}

interface GroupPricingRepairPreviewResponse {
  currentYearMonth: string;
  alreadySynced: boolean;
  mismatchedGroupsCount: number;
  mismatchedEnrollmentsCount: number;
  priorOpenRecordsToFreezeCount: number;
  affectedGroups: GroupPricingRepairGroupPreview[];
  mismatchedSplitGroupsCount?: number;
  mismatchedSplitReceiptsCount?: number;
  affectedSplitGroups?: MismatchedPaymentSplitGroupPreview[];
}

interface SkippedSplitGroupItem {
  groupId: string;
  groupCode: string;
  groupName: string;
  reason: string;
}

interface GroupPricingRepairRunResponse {
  alreadySynced: boolean;
  currentYearMonth: string;
  backupFileName: string | null;
  updatedGroupsCount: number;
  updatedEnrollmentsCount: number;
  preservedPriorRecordsCount: number;
  updatedSplitGroupsCount?: number;
  updatedSplitReceiptsCount?: number;
  skippedSplitGroups?: SkippedSplitGroupItem[];
  recalculatedMonths: string[];
  message: string;
}

/**
 * Temporary owner-only maintenance card in Settings to safely repair legacy mismatched
 * group enrollment prices on client databases. Remove in the subsequent release.
 */
export function GroupPricingRepairCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [lastResult, setLastResult] = React.useState<GroupPricingRepairRunResponse | null>(null);

  const isOwner = user?.roleCode === SystemRole.OWNER;

  const { data: preview, isLoading, refetch, isFetching } = useQuery<GroupPricingRepairPreviewResponse>({
    queryKey: ['settings', 'group-pricing-repair-preview'],
    enabled: isOwner,
    queryFn: async () =>
      (await apiClient.get('/settings/maintenance/group-pricing-sync/preview')).data,
  });

  const runMutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post<GroupPricingRepairRunResponse>('/settings/maintenance/group-pricing-sync/run')).data,
    onSuccess: async (res) => {
      setLastResult(res);
      setConfirmOpen(false);
      await queryClient.invalidateQueries();
      notify(res.message, 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!isOwner) return null;

  const alreadySynced = Boolean(preview?.alreadySynced);
  const currentMonthLabel = preview?.currentYearMonth
    ? formatYearMonthAr(preview.currentYearMonth)
    : 'الشهر الحالي';

  return (
    <>
      <Card
        className={
          alreadySynced
            ? 'border-emerald-500/35 bg-emerald-500/[0.04] shadow-sm'
            : 'border-amber-500/45 bg-amber-500/[0.05] shadow-sm'
        }
      >
        <CardHeader className="border-b border-border/60 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench
                className={`h-4.5 w-4.5 ${alreadySynced ? 'text-emerald-600' : 'text-amber-600'}`}
              />
              <CardTitle className="text-sm font-extrabold">
                مزامنة وتصحيح أسعار اشتراكات المجموعات وتقسيمة الإيصالات
              </CardTitle>
            </div>
            <Badge variant={alreadySynced ? 'success' : 'warning'} className="text-[10px]">
              {alreadySynced ? 'متطابق بالكامل' : 'توجد فروق للتصحيح'}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-3.5 pt-4 text-xs">
          {isLoading ? (
            <div className="h-20 animate-pulse rounded-lg bg-muted/60" />
          ) : alreadySynced ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-background/80 p-3 text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div className="space-y-1">
                <p className="font-bold">
                  جميع أسعار اشتراكات الطلاب وتقسيمات المدرس/السنتر في الإيصالات متطابقة مع سياسات المجموعات الحالية ({currentMonthLabel}).
                </p>
                <p className="text-[11px] opacity-85">
                  لا توجد أي فروق أسعار أو تقسيمات إيصالات تحتاج إلى تصحيح.
                </p>
              </div>
            </div>
          ) : (
            <>
              {(preview?.mismatchedEnrollmentsCount ?? 0) > 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-background/85 p-3 text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      تم رصد {preview?.mismatchedEnrollmentsCount ?? 0} اشتراك نشط في{' '}
                      {preview?.mismatchedGroupsCount ?? 0} مجموعة بأسعار قديمة تختلف عن السعر الحالي للمجموعة.
                    </p>
                    <p className="text-[11px] opacity-85">
                      سيتم إنشاء نسخة احتياطية تلقائية أولاً، وتثبيت حسابات الشهور السابقة كما هي (
                      {preview?.priorOpenRecordsToFreezeCount ?? 0} سجل مفتوح)، ثم توحيد أسعار{' '}
                      {currentMonthLabel} والشهور القادمة فوراً.
                    </p>
                  </div>
                </div>
              )}

              {(preview?.mismatchedSplitReceiptsCount ?? 0) > 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-violet-500/35 bg-background/85 p-3 text-violet-950 dark:text-violet-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      تم رصد {preview?.mismatchedSplitReceiptsCount ?? 0} إيصال في{' '}
                      {preview?.mismatchedSplitGroupsCount ?? 0} مجموعة بتقسيمة مدرس/سنتر قديمة لا تطابق السياسة المالية الحالية ({currentMonthLabel}).
                    </p>
                    <p className="text-[11px] opacity-85">
                      عند التصحيح سيتم تحديث نصيب المدرس ونصيب السنتر في هذه الإيصالات وإعادة احتساب مستحقات المدرسين وصافي السنتر تلقائياً.
                    </p>
                  </div>
                </div>
              )}

              {(preview?.affectedGroups.length ?? 0) > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-background/80 divide-y divide-border text-[11px]">
                  {preview!.affectedGroups.slice(0, 10).map((grp) => {
                    const oldLabel =
                      grp.minOldPrice === grp.maxOldPrice
                        ? formatCurrency(grp.minOldPrice)
                        : `${formatCurrency(grp.minOldPrice)} - ${formatCurrency(grp.maxOldPrice)}`;
                    return (
                      <div
                        key={grp.groupId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-foreground">{grp.groupName}</span>{' '}
                          <span className="font-mono text-muted-foreground">({grp.groupCode})</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge variant="neutral" className="text-[10px]">
                            {grp.affectedStudentsCount} طالب
                          </Badge>
                          <span className="text-muted-foreground line-through">{oldLabel}</span>
                          <span className="font-extrabold text-emerald-700 dark:text-emerald-300">
                            ← {formatCurrency(grp.groupMonthlyPrice)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  {preview!.affectedGroups.length > 10 && (
                    <div className="px-3 py-1.5 text-center text-muted-foreground">
                      وعدد {preview!.affectedGroups.length - 10} مجموعة أخرى متأثرة
                    </div>
                  )}
                </div>
              )}

              {(preview?.affectedSplitGroups?.length ?? 0) > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-violet-500/25 bg-background/80 divide-y divide-border text-[11px]">
                  {preview!.affectedSplitGroups!.slice(0, 10).map((grp) => (
                    <div
                      key={grp.groupId}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-foreground">{grp.groupName}</span>{' '}
                        <span className="font-mono text-muted-foreground">({grp.groupCode})</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="purple" className="text-[10px]">
                          {grp.affectedReceiptsCount} إيصال
                        </Badge>
                        <span className="font-extrabold text-violet-700 dark:text-violet-300">
                          ← {grp.policySummaryLabel}
                        </span>
                      </div>
                    </div>
                  ))}
                  {preview!.affectedSplitGroups!.length > 10 && (
                    <div className="px-3 py-1.5 text-center text-muted-foreground">
                      وعدد {preview!.affectedSplitGroups!.length - 10} مجموعة أخرى متأثرة بتقسيمة الإيصالات
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {lastResult && !lastResult.alreadySynced && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-[11px] text-emerald-900 dark:text-emerald-200 space-y-1">
              <p className="font-bold">{lastResult.message}</p>
              {lastResult.backupFileName && (
                <p className="font-mono text-[10px] opacity-85">
                  ملف النسخة الاحتياطية: {lastResult.backupFileName}
                </p>
              )}
              {(lastResult.skippedSplitGroups?.length ?? 0) > 0 && (
                <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200 space-y-1">
                  <p className="font-bold">مجموعات تم تخطيها لحماية الصرفيات المسجلة:</p>
                  {lastResult.skippedSplitGroups!.map((sk) => (
                    <p key={sk.groupId} className="text-[10px]">
                      • <strong>{sk.groupName}</strong> ({sk.groupCode}): {sk.reason}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={alreadySynced ? 'outline' : 'primary'}
              size="sm"
              className="flex-1 gap-1.5"
              disabled={isLoading || alreadySynced || runMutation.isPending}
              isLoading={runMutation.isPending}
              onClick={() => setConfirmOpen(true)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>
                {alreadySynced
                  ? 'تم التصحيح — لا توجد فروق'
                  : 'مزامنة وتصحيح أسعار المجموعات الآن'}
              </span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isFetching || runMutation.isPending}
              onClick={() => refetch()}
            >
              تحديث الفحص
            </Button>
          </div>
        </CardContent>
      </Card>

      <Modal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        size="md"
        title="تأكيد مزامنة وتصحيح أسعار المجموعات"
        description="عملية آمنة مع نسخة احتياطية تلقائية قبل أي تعديل"
      >
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5 space-y-2 text-foreground">
            <div className="flex items-center gap-2 font-extrabold text-primary">
              <ShieldCheck className="h-4 w-4" />
              <span>ضمانات الأمان قبل التنفيذ:</span>
            </div>
            <ul className="list-disc space-y-1 pr-5 text-muted-foreground">
              <li>
                سيتم إنشاء <strong className="text-foreground">نسخة احتياطية كاملة تلقائياً</strong> لقاعدة البيانات قبل البدء.
              </li>
              <li>
                سيتم <strong className="text-foreground">تثبيت وحماية حسابات الشهور السابقة</strong> كما هي بدون أي تغيير على المسدّد أو المتأخرات السابقة.
              </li>
              {(preview?.mismatchedEnrollmentsCount ?? 0) > 0 && (
                <li>
                  سيتم توحيد <strong className="text-foreground">{preview?.mismatchedEnrollmentsCount ?? 0} اشتراك نشط</strong> في{' '}
                  <strong className="text-foreground">{preview?.mismatchedGroupsCount ?? 0} مجموعة</strong> لتطابق سعر المجموعة الحالي في{' '}
                  <strong className="text-foreground">{currentMonthLabel}</strong> والشهور القادمة.
                </li>
              )}
              {(preview?.mismatchedSplitReceiptsCount ?? 0) > 0 && (
                <li>
                  سيتم إعادة حساب نصيب المدرس ونصيب السنتر في{' '}
                  <strong className="text-foreground">{preview?.mismatchedSplitReceiptsCount ?? 0} إيصال</strong> داخل{' '}
                  <strong className="text-foreground">{preview?.mismatchedSplitGroupsCount ?? 0} مجموعة</strong> في{' '}
                  <strong className="text-foreground">{currentMonthLabel}</strong> وتحديث مستحقات المدرسين وصافي السنتر تلقائياً.
                </li>
              )}
            </ul>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={runMutation.isPending}
              onClick={() => setConfirmOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="primary"
              isLoading={runMutation.isPending}
              onClick={() => runMutation.mutate()}
            >
              تأكيد وتنفيذ التصحيح الآن
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
