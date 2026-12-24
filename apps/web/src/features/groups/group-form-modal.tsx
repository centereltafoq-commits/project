import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ExternalLink, XCircle } from 'lucide-react';
import {
  AssistantCalculationMethod,
  FullMonthAbsencePolicy,
  getNextYearMonth,
  GroupRevenueSplitMethod,
} from '@edu-center/shared';
import { Badge, Button, Input, Modal, Select, Textarea, useToast } from '@/design-system';
import {
  apiClient,
  extractErrorMessage,
  extractScheduleConflict,
  ScheduleConflictInfo,
} from '@/lib/api-client';
import { formatYearMonthAr, getCurrentYearMonth } from '@/lib/formatters';
import { useGradeLevels } from '../grade-levels/use-grade-levels';
import {
  GroupFinancialPolicyFields,
  GroupPolicyFormState,
} from './group-financial-policy-fields';
import {
  AssistantDraftLink,
  GroupScheduleAssistantsEditor,
  GroupSlotConcurrencyWarningItem,
} from './group-schedule-assistants-editor';
import { invalidateGroupFinancialQueries } from './group-query-invalidation';
import { GroupDetailData, GroupScheduleSlotItem } from './groups.types';

interface GroupFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group?: GroupDetailData | null;
}

const DEFAULT_POLICY: GroupPolicyFormState = {
  monthlySessionsCount: '8',
  monthlyPrice: '320',
  revenueSplitMethod: GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
  teacherSharePerStudent: '240',
  centerSharePerStudent: '80',
  teacherPercentage: '75',
  fullMonthAbsencePolicy: FullMonthAbsencePolicy.EXEMPT_FULL_ABSENCE,
  fullAbsenceFixedFee: '0',
  chargeExcusedAbsence: false,
};

export function GroupFormModal({ open, onOpenChange, group }: GroupFormModalProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const isEdit = Boolean(group);
  const [serverConflict, setServerConflict] = React.useState<ScheduleConflictInfo | null>(null);
  const { gradeLevels: allGradeLevels, isLoading: isLoadingGrades } = useGradeLevels(false);
  const activeGradeOptions = React.useMemo(
    () =>
      allGradeLevels
        .filter((g) => g.isActive)
        .map((g) => ({ value: g.name, label: g.name })),
    [allGradeLevels],
  );

  const gradeOptions = React.useMemo(() => {
    const currentGrade = group?.gradeLevel;
    if (!currentGrade || activeGradeOptions.some((o) => o.value === currentGrade)) {
      return activeGradeOptions;
    }
    const matchedAll = allGradeLevels.find((g) => g.name === currentGrade);
    return [
      {
        value: currentGrade,
        label: matchedAll ? `${currentGrade} (غير مفعّل)` : `${currentGrade} (سجل سابق)`,
      },
      ...activeGradeOptions,
    ];
  }, [activeGradeOptions, allGradeLevels, group?.gradeLevel]);

  const defaultGrade = activeGradeOptions[0]?.value ?? '';

  const [form, setForm] = React.useState({
    groupCode: '',
    name: '',
    subject: '',
    gradeLevel: '',
    primaryTeacherId: '',
    defaultClassroomId: '',
    maxStudents: '50',
    isActive: true,
    notes: '',
  });
  const [policyForm, setPolicyForm] = React.useState<GroupPolicyFormState>(DEFAULT_POLICY);
  const [slots, setSlots] = React.useState<GroupScheduleSlotItem[]>([]);
  const [assistantLinks, setAssistantLinks] = React.useState<AssistantDraftLink[]>([]);
  const [applyPriceToCustomEnrollments, setApplyPriceToCustomEnrollments] = React.useState(false);
  const [priceEffectiveNextMonth, setPriceEffectiveNextMonth] = React.useState(false);
  const [applyPolicySplitToCurrentMonthPayments, setApplyPolicySplitToCurrentMonthPayments] =
    React.useState(false);
  const [splitCheckboxTouched, setSplitCheckboxTouched] = React.useState(false);

  const { data: lookupsData } = useQuery<{
    teachers: Array<{ id: string; fullName: string; specialization?: string }>;
    assistants: Array<{
      id: string;
      fullName: string;
      calculationMethod?: string;
      rateValue?: string;
    }>;
  }>({
    queryKey: ['groups-lookups'],
    enabled: open,
    queryFn: async () => (await apiClient.get('/groups/lookups')).data,
  });

  React.useEffect(() => {
    if (!group) {
      setForm({
        groupCode: '',
        name: '',
        subject: '',
        gradeLevel: defaultGrade,
        primaryTeacherId: '',
        defaultClassroomId: '',
        maxStudents: '50',
        isActive: true,
        notes: '',
      });
      setPolicyForm(DEFAULT_POLICY);
      setSlots([]);
      setAssistantLinks([]);
      setApplyPriceToCustomEnrollments(false);
      setPriceEffectiveNextMonth(false);
      setApplyPolicySplitToCurrentMonthPayments(false);
      setSplitCheckboxTouched(false);
      return;
    }
    const pol = group.financialPolicy;
    setForm({
      groupCode: group.groupCode,
      name: group.name,
      subject: group.subject,
      gradeLevel: group.gradeLevel,
      primaryTeacherId: group.primaryTeacherId,
      defaultClassroomId: group.defaultClassroomId ?? '',
      maxStudents: String(group.maxStudents),
      isActive: group.isActive,
      notes: group.notes ?? '',
    });
    setPolicyForm({
      monthlySessionsCount: String(group.monthlySessionsCount),
      monthlyPrice: String(group.monthlyPrice),
      revenueSplitMethod: pol?.revenueSplitMethod ?? DEFAULT_POLICY.revenueSplitMethod,
      teacherSharePerStudent: String(pol?.teacherSharePerStudent ?? '0'),
      centerSharePerStudent: String(pol?.centerSharePerStudent ?? '0'),
      teacherPercentage: String(pol?.teacherPercentage ?? '0'),
      fullMonthAbsencePolicy: pol?.fullMonthAbsencePolicy ?? DEFAULT_POLICY.fullMonthAbsencePolicy,
      fullAbsenceFixedFee: String(pol?.fullAbsenceFixedFee ?? '0'),
      chargeExcusedAbsence: pol?.chargeExcusedAbsence ?? false,
    });
    setSlots(group.scheduleSlots ?? []);
    setApplyPriceToCustomEnrollments(false);
    setPriceEffectiveNextMonth(false);
    setApplyPolicySplitToCurrentMonthPayments(false);
    setSplitCheckboxTouched(false);
    setAssistantLinks(
      (group.assistants ?? []).map((a) => ({
        assistantId: a.assistantId,
        overrideCalculationMethod: a.overrideCalculationMethod ?? '',
        overrideRateValue: a.overrideRateValue ?? '',
      })),
    );
  }, [group, open]);

  React.useEffect(() => {
    if (!group && open && !form.gradeLevel && defaultGrade) {
      setForm((prev) => ({ ...prev, gradeLevel: defaultGrade }));
    }
  }, [group, open, defaultGrade, form.gradeLevel]);

  const normalizedSlotsForCheck = React.useMemo(
    () =>
      slots
        .filter((s) => s.startTime && s.endTime && s.startTime.slice(0, 5) < s.endTime.slice(0, 5))
        .map((s) => ({
          dayOfWeek: Number(s.dayOfWeek),
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
        })),
    [slots],
  );

  const { data: slotCheckData } = useQuery<{
    limit: number;
    hasWarnings: boolean;
    warnings: GroupSlotConcurrencyWarningItem[];
  }>({
    queryKey: ['group-slot-concurrency-check', group?.id ?? 'new', normalizedSlotsForCheck],
    enabled: open && form.isActive && normalizedSlotsForCheck.length > 0,
    queryFn: async () =>
      (
        await apiClient.post('/groups/check-slot-conflicts', {
          slots: normalizedSlotsForCheck,
          ...(group?.id ? { excludeGroupId: group.id } : {}),
        })
      ).data,
  });

  const isPriceModifiedInEdit =
    isEdit &&
    group != null &&
    (Math.abs(Number(policyForm.monthlyPrice || 0) - Number(group.monthlyPrice)) > 0.01 ||
      Number(policyForm.monthlySessionsCount || 0) !== Number(group.monthlySessionsCount));

  const isPolicySplitModifiedInEdit =
    isEdit &&
    group != null &&
    (policyForm.revenueSplitMethod !==
      (group.financialPolicy?.revenueSplitMethod ?? DEFAULT_POLICY.revenueSplitMethod) ||
      Math.abs(
        Number(policyForm.teacherSharePerStudent || 0) -
          Number(group.financialPolicy?.teacherSharePerStudent ?? 0),
      ) > 0.009 ||
      Math.abs(
        Number(policyForm.centerSharePerStudent || 0) -
          Number(group.financialPolicy?.centerSharePerStudent ?? 0),
      ) > 0.009 ||
      Math.abs(
        Number(policyForm.teacherPercentage || 0) -
          Number(group.financialPolicy?.teacherPercentage ?? 0),
      ) > 0.009);

  const currentYm = getCurrentYearMonth();
  const nextYm = getNextYearMonth(currentYm);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...(isEdit ? {} : { groupCode: form.groupCode.trim() || undefined }),
        name: form.name.trim(),
        subject: form.subject.trim(),
        gradeLevel: form.gradeLevel,
        primaryTeacherId: form.primaryTeacherId,
        defaultClassroomId: isEdit ? group?.defaultClassroomId ?? null : null,
        monthlySessionsCount: Number(policyForm.monthlySessionsCount),
        monthlyPrice: Number(policyForm.monthlyPrice),
        ...(isEdit && applyPriceToCustomEnrollments
          ? { applyPriceToCustomEnrollments: true }
          : {}),
        ...(isPriceModifiedInEdit && priceEffectiveNextMonth
          ? { priceEffectiveNextMonth: true }
          : {}),
        ...(isEdit && !priceEffectiveNextMonth && applyPolicySplitToCurrentMonthPayments
          ? { applyPolicySplitToCurrentMonthPayments: true }
          : {}),
        maxStudents: Number(form.maxStudents),
        isActive: form.isActive,
        notes: form.notes || undefined,
        scheduleSlots: slots.map((s) => ({
          dayOfWeek: Number(s.dayOfWeek),
          startTime: s.startTime.slice(0, 5),
          endTime: s.endTime.slice(0, 5),
          classroomId: isEdit ? s.classroomId ?? null : null,
        })),
        financialPolicy: {
          revenueSplitMethod: policyForm.revenueSplitMethod,
          teacherSharePerStudent: Number(policyForm.teacherSharePerStudent || 0),
          centerSharePerStudent: Number(policyForm.centerSharePerStudent || 0),
          teacherPercentage: Number(policyForm.teacherPercentage || 0),
          fullMonthAbsencePolicy: policyForm.fullMonthAbsencePolicy,
          fullAbsenceFixedFee: Number(policyForm.fullAbsenceFixedFee || 0),
          chargeExcusedAbsence: policyForm.chargeExcusedAbsence,
        },
        assistants: assistantLinks
          .filter((l) => l.assistantId)
          .map((l) => ({
            assistantId: l.assistantId,
            overrideCalculationMethod:
              (l.overrideCalculationMethod as AssistantCalculationMethod) || undefined,
            overrideRateValue: l.overrideRateValue ? Number(l.overrideRateValue) : undefined,
          })),
      };
      return isEdit && group
        ? apiClient.patch(`/groups/${group.id}`, payload)
        : apiClient.post('/groups', payload);
    },
    onSuccess: (res) => {
      invalidateGroupFinancialQueries(queryClient, {
        groupId: group?.id,
        includeLookups: true,
        includeClassrooms: true,
      });
      const scheduleWarnings = (res?.data?.scheduleWarnings ?? []) as GroupSlotConcurrencyWarningItem[];
      if (scheduleWarnings.length > 0) {
        notify(scheduleWarnings[0]!.message, 'info');
      }
      notify(isEdit ? 'تم تحديث بيانات المجموعة والسياسة المالية' : 'تم إنشاء المجموعة بنجاح');
      setServerConflict(null);
      onOpenChange(false);
    },
    onError: (err) => {
      setServerConflict(extractScheduleConflict(err));
      notify(extractErrorMessage(err), 'error');
    },
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={isEdit ? 'تعديل إعدادات المجموعة والسياسة المالية' : 'إنشاء مجموعة دراسية جديدة'}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.gradeLevel.trim()) {
            notify('يرجى إضافة صف دراسي وتحديده أولاً من «إدارة الصفوف الدراسية»', 'error');
            return;
          }
          const monthlyPrice = Number(policyForm.monthlyPrice || 0);
          const teacherShare = Number(policyForm.teacherSharePerStudent || 0);
          const centerShare = Number(policyForm.centerSharePerStudent || 0);
          if (
            (policyForm.revenueSplitMethod === GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO ||
              policyForm.revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_STUDENT) &&
            teacherShare + centerShare > monthlyPrice + 0.001
          ) {
            notify(
              `مجموع نصيب المدرس والسنتر (${teacherShare + centerShare} ج.م) لا يمكن أن يتجاوز الاشتراك الشهري للطالب (${monthlyPrice} ج.م)`,
              'error',
            );
            return;
          }
          if (
            policyForm.revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE &&
            (Number(policyForm.teacherPercentage || 0) < 0 ||
              Number(policyForm.teacherPercentage || 0) > 100)
          ) {
            notify('نسبة المدرس المئوية يجب أن تكون بين 0% و 100%', 'error');
            return;
          }
          if (
            policyForm.fullMonthAbsencePolicy ===
              FullMonthAbsencePolicy.CHARGE_FIXED_RESERVATION_FEE &&
            Number(policyForm.fullAbsenceFixedFee || 0) > monthlyPrice + 0.001
          ) {
            notify('رسوم حجز المقعد لا يمكن أن تتجاوز قيمة الاشتراك الشهري', 'error');
            return;
          }
          for (const lnk of assistantLinks.filter((l) => l.assistantId)) {
            const asst = lookupsData?.assistants.find((a) => a.id === lnk.assistantId);
            const effectiveMethod = lnk.overrideCalculationMethod || asst?.calculationMethod;
            const effectiveRate = lnk.overrideRateValue
              ? Number(lnk.overrideRateValue)
              : Number(asst?.rateValue || 0);
            if (
              effectiveMethod === AssistantCalculationMethod.SESSION_COMMISSION_PERCENT &&
              effectiveRate > 100
            ) {
              notify('نسبة عمولة المساعد لا يمكن أن تتجاوز 100%', 'error');
              return;
            }
          }
          mutation.mutate();
        }}
        className="space-y-5"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input label="اسم المجموعة" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="المادة الدراسية" required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          <Select
            label="الصف الدراسي"
            required
            searchable
            placeholder={
              gradeOptions.length === 0
                ? 'لا توجد صفوف دراسية مسجلة'
                : 'اختر الصف الدراسي...'
            }
            searchPlaceholder="ابحث في المراحل..."
            emptyText="لا توجد صفوف دراسية مفعّلة. أضف صفاً من «إدارة الصفوف الدراسية» أولاً."
            error={
              !isLoadingGrades && gradeOptions.length === 0
                ? 'لا توجد صفوف دراسية مفعّلة حالياً. أضف صفاً من «إدارة الصفوف الدراسية» أولاً.'
                : undefined
            }
            value={form.gradeLevel}
            onChange={(e) => setForm({ ...form, gradeLevel: e.target.value })}
            options={gradeOptions}
          />
          <Select
            label="المدرس الأساسي"
            required
            searchable
            searchPlaceholder="ابحث باسم المدرس..."
            placeholder="اختر المدرس"
            value={form.primaryTeacherId}
            onChange={(e) => setForm({ ...form, primaryTeacherId: e.target.value })}
            options={(lookupsData?.teachers ?? []).map((t) => ({ value: t.id, label: t.fullName }))}
          />
          <Input label="الحد الأقصى للطلاب" type="number" min={1} required value={form.maxStudents} onChange={(e) => setForm({ ...form, maxStudents: e.target.value })} />
          <div className="flex flex-col justify-end">
            <div className="flex h-10 items-center justify-between rounded-xl border border-primary/25 bg-primary/5 px-3 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <Building2 className="h-3.5 w-3.5 text-primary" />
                القاعة والتسكين:
              </span>
              {isEdit && (group?.assignedClassroomNames?.length || group?.defaultClassroomName) ? (
                <Badge variant="info">
                  {group.assignedClassroomNames?.length
                    ? group.assignedClassroomNames.join('، ')
                    : group.defaultClassroomName}
                </Badge>
              ) : (
                <span className="text-muted-foreground">تُنظم يدوياً من «إدارة القاعات»</span>
              )}
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-xs text-muted-foreground">
          ملاحظة التنظيم: لا يتم إسناد قاعة تلقائياً عند إنشاء المجموعة؛ بعد الحفظ يتم تسكين المجموعة وتنظيم مواعيدها في القاعة المناسبة من شاشة <strong className="text-foreground">إدارة القاعات</strong>.
        </div>
        <GroupFinancialPolicyFields
          values={policyForm}
          onChange={(patch) => {
            setPolicyForm((prev) => ({ ...prev, ...patch }));
            if (
              isEdit &&
              !priceEffectiveNextMonth &&
              !splitCheckboxTouched &&
              (patch.revenueSplitMethod !== undefined ||
                patch.teacherSharePerStudent !== undefined ||
                patch.centerSharePerStudent !== undefined ||
                patch.teacherPercentage !== undefined)
            ) {
              setApplyPolicySplitToCurrentMonthPayments(true);
            }
          }}
        />
        {isPriceModifiedInEdit && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-primary/35 bg-primary/5 p-3 text-xs text-foreground">
            <input
              type="checkbox"
              checked={priceEffectiveNextMonth}
              onChange={(e) => {
                const checked = e.target.checked;
                setPriceEffectiveNextMonth(checked);
                if (checked) setApplyPolicySplitToCurrentMonthPayments(false);
              }}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <div className="space-y-0.5">
              <span className="block font-extrabold">
                تثبيت مستحقات الشهر الحالي ({formatYearMonthAr(currentYm)}) بالأسعار القديمة وتطبيق السعر الجديد بدءاً من {formatYearMonthAr(nextYm)} فقط
              </span>
              <span className="block text-[11px] text-muted-foreground">
                مفيد عند تجهيز زيادة أو تعديل الشهر القادم قبل نهايته — الشهور السابقة المفتوحة تُحفظ تلقائياً في كل الأحوال.
              </span>
            </div>
          </label>
        )}
        {isEdit && !priceEffectiveNextMonth && (
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs ${
              isPolicySplitModifiedInEdit || applyPolicySplitToCurrentMonthPayments
                ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100'
                : 'border-border bg-muted/35 text-foreground'
            }`}
          >
            <input
              type="checkbox"
              checked={applyPolicySplitToCurrentMonthPayments}
              onChange={(e) => {
                setSplitCheckboxTouched(true);
                setApplyPolicySplitToCurrentMonthPayments(e.target.checked);
              }}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <div className="space-y-0.5">
              <span className="block font-extrabold">
                تطبيق تقسيمة المدرس والسنتر على إيصالات الشهر الحالي المفتوح ({formatYearMonthAr(currentYm)}) بأثر رجعي
              </span>
              <span className="block text-[11px] opacity-85">
                عند التحديد، سيتم إعادة حساب نصيب المدرس ونصيب السنتر في جميع إيصالات {formatYearMonthAr(currentYm)} المفتوحة لهذه المجموعة ومستحقات المدرس تلقائياً (الشهور المغلقة لا تتأثر). بدون التحديد، تُطبق التقسيمة على الدفعات الجديدة فقط.
              </span>
            </div>
          </label>
        )}
        {isEdit && (group?.customPricedStudentsCount ?? 0) > 0 && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
            <input
              type="checkbox"
              checked={applyPriceToCustomEnrollments}
              onChange={(e) => setApplyPriceToCustomEnrollments(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <div className="space-y-0.5">
              <span className="block font-extrabold">
                يوجد {group?.customPricedStudentsCount} طالب مسجّل بسعر مختلف/خاص عن سعر المجموعة — حدد هذا الخيار لتطبيق السعر الجديد عليهم أيضاً
              </span>
              <span className="block text-[11px] opacity-85">
                لن يؤثر التحديث على أي شهور سابقة تم تحصيلها بالفعل.
              </span>
            </div>
          </label>
        )}
        <GroupScheduleAssistantsEditor
          slots={slots}
          onSlotsChange={setSlots}
          slotWarnings={slotCheckData?.warnings ?? []}
          assistantLinks={assistantLinks}
          onAssistantLinksChange={setAssistantLinks}
          assistantOptions={(lookupsData?.assistants ?? []).map((a) => ({
            value: a.id,
            label: a.fullName,
            calculationMethod: a.calculationMethod,
            rateValue: a.rateValue,
          }))}
        />
        <Textarea label="ملاحظات المجموعة" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        {serverConflict && serverConflict.conflictingGroupId && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-2">
            <div className="flex items-center gap-1.5 font-bold">
              <XCircle className="h-4 w-4 shrink-0" />
              {serverConflict.message}
            </div>
            <div className="mr-5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 border-destructive/40 bg-background/80 px-2.5 text-[11px] font-bold text-foreground hover:bg-accent"
                onClick={() => {
                  onOpenChange(false);
                  navigate(`/groups/${serverConflict.conflictingGroupId}?edit=1`);
                }}
              >
                <ExternalLink className="h-3 w-3" />
                الانتقال لتعديل المجموعة المتعارضة
                {serverConflict.conflictingGroupName ? ` (${serverConflict.conflictingGroupName})` : ''}
              </Button>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button>
          <Button type="submit" isLoading={mutation.isPending}>{isEdit ? 'حفظ تعديلات المجموعة' : 'إنشاء المجموعة'}</Button>
        </div>
      </form>
    </Modal>
  );
}
