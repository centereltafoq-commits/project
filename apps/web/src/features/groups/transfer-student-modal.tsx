import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Info,
  ShieldCheck,
} from 'lucide-react';
import { Badge, Button, Modal, Select, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr, getCurrentYearMonth } from '@/lib/formatters';
import { EnrollmentRow, GroupDetailData } from './groups.types';

type TransferBillingMode =
  | 'NEXT_MONTH'
  | 'CURRENT_MONTH_WAIVE_OLD'
  | 'CURRENT_MONTH_WAIVE_NEW';

interface TransferStudentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceGroup: GroupDetailData;
  enrollment: EnrollmentRow | null;
  selectedYearMonth: string;
}

interface LookupGroupOption {
  id: string;
  groupCode: string;
  name: string;
  gradeLevel?: string;
  monthlyPrice?: string;
  isActive?: boolean;
}

function getNextYearMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function TransferStudentModal({
  open,
  onOpenChange,
  sourceGroup,
  enrollment,
  selectedYearMonth,
}: TransferStudentModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const currentYm = selectedYearMonth || getCurrentYearMonth();
  const nextYm = getNextYearMonth(currentYm);
  const currentMonthPaid = enrollment?.monthSummary?.totalPaid ?? 0;
  const hasPaidCurrentMonth = currentMonthPaid > 0.009;

  const [targetGroupId, setTargetGroupId] = React.useState('');
  const [billingMode, setBillingMode] = React.useState<TransferBillingMode>('NEXT_MONTH');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (open) {
      setTargetGroupId('');
      setBillingMode(hasPaidCurrentMonth ? 'CURRENT_MONTH_WAIVE_NEW' : 'NEXT_MONTH');
      setNotes('');
    }
  }, [open, enrollment?.id, hasPaidCurrentMonth]);

  const { data: lookups } = useQuery<{ groups: LookupGroupOption[] }>({
    queryKey: ['groups-lookups'],
    enabled: open,
    queryFn: async () => (await apiClient.get('/groups/lookups')).data,
  });

  const availableTargetGroups = React.useMemo(
    () =>
      (lookups?.groups ?? []).filter(
        (g) => g.id !== sourceGroup.id && g.isActive !== false,
      ),
    [lookups?.groups, sourceGroup.id],
  );

  const selectedTargetGroup = React.useMemo(
    () => availableTargetGroups.find((g) => g.id === targetGroupId) ?? null,
    [availableTargetGroups, targetGroupId],
  );

  const effectiveYearMonth = billingMode === 'NEXT_MONTH' ? nextYm : currentYm;

  const transferMutation = useMutation({
    mutationFn: async () =>
      apiClient.post(
        `/groups/${sourceGroup.id}/enrollments/${enrollment!.id}/transfer`,
        {
          targetGroupId,
          effectiveYearMonth,
          billingMode,
          notes: notes.trim() || undefined,
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['group-detail'] });
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify(
        `تم نقل الطالب «${enrollment?.studentName}» إلى «${selectedTargetGroup?.name ?? 'المجموعة الجديدة'}» بنجاح بدون أي ازدواجية في الحسابات`,
        'success',
      );
      onOpenChange(false);
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (!enrollment) return null;

  const currentMonthLabel = formatYearMonthAr(currentYm);
  const nextMonthLabel = formatYearMonthAr(nextYm);
  const targetName = selectedTargetGroup?.name ?? 'المجموعة الجديدة';
  const targetPriceLabel = selectedTargetGroup?.monthlyPrice
    ? formatCurrency(selectedTargetGroup.monthlyPrice)
    : null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`نقل الطالب: ${enrollment.studentName}`}
      description={`نقل من «${sourceGroup.name}» إلى مجموعة أخرى مع ضبط الحسابات تلقائياً بدون أي لخبطة`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!targetGroupId) return;
          transferMutation.mutate();
        }}
        className="space-y-4"
      >
        {/* بطاقة الموقف المالي الحالي للطالب */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 px-3.5 py-2.5 text-xs">
          <div>
            <span className="font-bold text-foreground">{enrollment.studentName}</span>{' '}
            <span className="font-mono text-muted-foreground">({enrollment.studentCode})</span>
            <p className="mt-0.5 text-muted-foreground">
              المجموعة الحالية: <strong className="text-foreground">{sourceGroup.name}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {hasPaidCurrentMonth ? (
              <Badge variant="success">
                دفع في {currentMonthLabel}: {formatCurrency(currentMonthPaid)}
              </Badge>
            ) : (
              <Badge variant="warning">
                لم يسدد في {currentMonthLabel} حتى الآن
              </Badge>
            )}
          </div>
        </div>

        {/* اختيار المجموعة الجديدة */}
        <Select
          label="المجموعة الجديدة المنقول إليها *"
          searchable
          searchPlaceholder="ابحث باسم المجموعة أو الكود..."
          placeholder="اختر المجموعة الجديدة..."
          value={targetGroupId}
          onChange={(e) => setTargetGroupId(e.target.value)}
          options={availableTargetGroups.map((g) => ({
            value: g.id,
            label: `${g.name} (${g.groupCode})${g.monthlyPrice ? ` — ${formatCurrency(g.monthlyPrice)}/شهر` : ''}`,
          }))}
          required
        />

        {/* اختيار نظام المحاسبة عند النقل (3 خيارات واضحة جداً) */}
        <div className="space-y-2">
          <label className="block text-xs font-extrabold text-foreground">
            كيف تريد ضبط حساب شهر {currentMonthLabel} عند النقل؟ *
          </label>

          <div className="space-y-2">
            {/* خيار 1: من بداية الشهر القادم */}
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                billingMode === 'NEXT_MONTH'
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/30'
              }`}
            >
              <input
                type="radio"
                name="transferBillingMode"
                checked={billingMode === 'NEXT_MONTH'}
                onChange={() => setBillingMode('NEXT_MONTH')}
                className="mt-1 accent-primary"
              />
              <div className="space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-foreground">
                  <span>1. النقل من بداية الشهر القادم ({nextMonthLabel})</span>
                  <Badge variant="info" className="text-[10px]">
                    الأوضح والأضمن
                  </Badge>
                </div>
                <p className="text-muted-foreground">
                  يكمل الطالب شهر {currentMonthLabel} في المجموعة القديمة، ويبدأ اشتراكه وحسابه في المجموعة الجديدة من أول {nextMonthLabel}.
                </p>
              </div>
            </label>

            {/* خيار 2: نقل فوري هذا الشهر مع إعفاء القديمة */}
            <label
              className={`flex items-start gap-2.5 rounded-xl border p-3 transition ${
                hasPaidCurrentMonth
                  ? 'cursor-not-allowed border-border/60 bg-muted/20 opacity-60'
                  : billingMode === 'CURRENT_MONTH_WAIVE_OLD'
                    ? 'cursor-pointer border-primary bg-primary/5 ring-1 ring-primary/30'
                    : 'cursor-pointer border-border bg-card hover:bg-muted/30'
              }`}
            >
              <input
                type="radio"
                name="transferBillingMode"
                disabled={hasPaidCurrentMonth}
                checked={billingMode === 'CURRENT_MONTH_WAIVE_OLD'}
                onChange={() => setBillingMode('CURRENT_MONTH_WAIVE_OLD')}
                className="mt-1 accent-primary"
              />
              <div className="space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-foreground">
                  <span>
                    2. نقل فوري في {currentMonthLabel} — الحساب على المجموعة الجديدة فقط
                  </span>
                  {hasPaidCurrentMonth && (
                    <Badge variant="danger" className="text-[10px]">
                      غير متاح لأن الطالب دفع في القديمة
                    </Badge>
                  )}
                </div>
                <p className="text-muted-foreground">
                  مناسب لو الطالب لسه مدفعش في القديمة: يتم إعفاء {currentMonthLabel} في القديمة (0 ج.م) ويتحسب عليه في الجديدة فقط.
                </p>
              </div>
            </label>

            {/* خيار 3: نقل فوري هذا الشهر مع إعفاء الجديدة */}
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                billingMode === 'CURRENT_MONTH_WAIVE_NEW'
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                  : 'border-border bg-card hover:bg-muted/30'
              }`}
            >
              <input
                type="radio"
                name="transferBillingMode"
                checked={billingMode === 'CURRENT_MONTH_WAIVE_NEW'}
                onChange={() => setBillingMode('CURRENT_MONTH_WAIVE_NEW')}
                className="mt-1 accent-primary"
              />
              <div className="space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-foreground">
                  <span>
                    3. نقل فوري في {currentMonthLabel} — الطالب دفع في القديمة بالفعل (إعفاء الجديدة هذا الشهر)
                  </span>
                  {hasPaidCurrentMonth && (
                    <Badge variant="success" className="text-[10px]">
                      موصى به لحالة هذا الطالب
                    </Badge>
                  )}
                </div>
                <p className="text-muted-foreground">
                  تبقى دفعة {currentMonthLabel} في المجموعة القديمة كما هي، ويتم نقل الطالب فوراً للجديدة مع إعفاء {currentMonthLabel} فيها (0 ج.م) حتى لا يدفع مرتين، ويبدأ حساب الجديدة من {nextMonthLabel}.
                </p>
              </div>
            </label>
          </div>
        </div>

        {/* صندوق المعاينة الدقيقة للي هيحصل بعد الضغط على تأكيد */}
        <div className="rounded-xl border-2 border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs space-y-2">
          <div className="flex items-center gap-2 font-extrabold text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>ملخص دقيق للي هيحصل فور تأكيد النقل:</span>
          </div>

          <ul className="space-y-1.5 pr-1 text-foreground">
            {billingMode === 'NEXT_MONTH' && (
              <>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة القديمة ({sourceGroup.name}):</strong> ينتهي اشتراك الطالب بنهاية{' '}
                    <strong>{currentMonthLabel}</strong> — ولن يُحسب عليه أي اشتراك في{' '}
                    <strong>{nextMonthLabel}</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة الجديدة ({targetName}):</strong> يبدأ اشتراك الطالب من أول{' '}
                    <strong>{nextMonthLabel}</strong>
                    {targetPriceLabel ? ` بسعر ${targetPriceLabel}/شهر` : ''} — ولن يُحسب عليه شيء في{' '}
                    <strong>{currentMonthLabel}</strong>.
                  </span>
                </li>
              </>
            )}

            {billingMode === 'CURRENT_MONTH_WAIVE_OLD' && (
              <>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة القديمة ({sourceGroup.name}):</strong> يُلغى الاشتراك فوراً ويتم{' '}
                    <strong>إعفاء شهر {currentMonthLabel} بالكامل (0 ج.م)</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة الجديدة ({targetName}):</strong> يُسجّل الطالب فوراً ابتداءً من{' '}
                    <strong>{currentMonthLabel}</strong>
                    {targetPriceLabel ? ` بسعر ${targetPriceLabel}/شهر` : ''} ويدفع اشتراكه فيها فقط.
                  </span>
                </li>
              </>
            )}

            {billingMode === 'CURRENT_MONTH_WAIVE_NEW' && (
              <>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة القديمة ({sourceGroup.name}):</strong> يحتفظ حسابها بإيصال/مستحق{' '}
                    <strong>{currentMonthLabel}</strong> كما هو، وينتهي اشتراكه فيها بنهاية الشهر.
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>
                    <strong>المجموعة الجديدة ({targetName}):</strong> ينتقل الطالب فوراً ليحضر فيها، مع{' '}
                    <strong>إعفاء شهر {currentMonthLabel} (0 ج.م)</strong> حتى لا يدفع مرتين، ويبدأ الدفع الطبيعي من{' '}
                    <strong>{nextMonthLabel}</strong>
                    {targetPriceLabel ? ` (${targetPriceLabel}/شهر)` : ''}.
                  </span>
                </li>
              </>
            )}

            <li className="flex items-start gap-1.5 text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              <span>
                يتم تنفيذ النقل وإعادة احتساب المالية تلقائياً في خطوة واحدة بدون أي ازدواجية أو تكرار في المصاريف.
              </span>
            </li>
          </ul>
        </div>

        <Textarea
          label="ملاحظة سبب النقل (اختياري)"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="مثال: تعارض موعد المجموعة السابقة مع درس آخر..."
        />

        {!targetGroupId && (
          <div className="flex items-center gap-1.5 text-xs text-amber-600">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>اختاري المجموعة الجديدة أولاً لتفعيل زر النقل.</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={transferMutation.isPending}
          >
            إلغاء
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!targetGroupId}
            isLoading={transferMutation.isPending}
            className="gap-1.5 font-bold"
          >
            <ArrowLeftRight className="h-4 w-4" />
            تأكيد نقل الطالب
          </Button>
        </div>
      </form>
    </Modal>
  );
}
