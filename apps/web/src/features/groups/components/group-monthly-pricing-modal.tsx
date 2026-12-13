import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { GroupRevenueSplitMethod } from '@edu-center/shared';
import { Button, Input, Modal, Select, Textarea, useToast } from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatCurrency, formatYearMonthAr } from '@/lib/formatters';
import { GroupMonthlyPricingEntry, REVENUE_SPLIT_OPTIONS } from '../groups.types';

interface GroupMonthlyPricingModalProps {
  groupId: string;
  target: GroupMonthlyPricingEntry | null;
  onClose: () => void;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function GroupMonthlyPricingModal({
  groupId,
  target,
  onClose,
}: GroupMonthlyPricingModalProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [monthlyPrice, setMonthlyPrice] = React.useState('');
  const [monthlySessionsCount, setMonthlySessionsCount] = React.useState('4');
  const [revenueSplitMethod, setRevenueSplitMethod] = React.useState<string>(
    GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
  );
  const [teacherShare, setTeacherShare] = React.useState('');
  const [centerShare, setCenterShare] = React.useState('');
  const [teacherPercentage, setTeacherPercentage] = React.useState('70');
  const [notes, setNotes] = React.useState('');

  React.useEffect(() => {
    if (!target) return;
    setMonthlyPrice(String(target.monthlyPrice));
    setMonthlySessionsCount(String(target.monthlySessionsCount));
    setRevenueSplitMethod(
      target.revenueSplitMethod || GroupRevenueSplitMethod.ACTUAL_ATTENDANCE_RATIO,
    );
    setTeacherShare(String(target.teacherSharePerStudent));
    setCenterShare(String(target.centerSharePerStudent));
    setTeacherPercentage(String(target.teacherPercentage || 70));
    setNotes(target.notes ?? '');
  }, [target]);

  const numericPrice = Math.max(0, Number(monthlyPrice) || 0);
  const numericSessions = Math.max(1, Math.trunc(Number(monthlySessionsCount) || 1));
  const sessionPricePreview = round2(numericPrice / numericSessions);

  const handlePriceChange = (val: string) => {
    setMonthlyPrice(val);
    const nextPrice = Number(val);
    if (
      Number.isFinite(nextPrice) &&
      nextPrice >= 0 &&
      revenueSplitMethod !== GroupRevenueSplitMethod.FIXED_PER_SESSION &&
      revenueSplitMethod !== GroupRevenueSplitMethod.CUSTOM_PERCENTAGE
    ) {
      const prevTeacher = Math.max(0, Number(teacherShare) || 0);
      const prevCenter = Math.max(0, Number(centerShare) || 0);
      const prevSum = prevTeacher + prevCenter;
      if (prevSum > 0) {
        const scaledTeacher = round2((nextPrice * prevTeacher) / prevSum);
        setTeacherShare(String(scaledTeacher));
        setCenterShare(String(round2(Math.max(0, nextPrice - scaledTeacher))));
      } else {
        setTeacherShare(String(round2(nextPrice)));
        setCenterShare('0');
      }
    }
  };

  const handleTeacherShareChange = (val: string) => {
    setTeacherShare(val);
    if (
      revenueSplitMethod !== GroupRevenueSplitMethod.FIXED_PER_SESSION &&
      revenueSplitMethod !== GroupRevenueSplitMethod.CUSTOM_PERCENTAGE
    ) {
      const nextTeacher = Number(val);
      if (Number.isFinite(nextTeacher) && nextTeacher >= 0) {
        setCenterShare(String(round2(Math.max(0, numericPrice - nextTeacher))));
      }
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!target) throw new Error('لم يتم تحديد الشهر');
      const payload: Record<string, unknown> = {
        monthlyPrice: round2(numericPrice),
        monthlySessionsCount: numericSessions,
        revenueSplitMethod,
        notes: notes.trim() || null,
      };
      if (revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE) {
        payload.teacherPercentage = round2(Math.min(100, Math.max(0, Number(teacherPercentage) || 0)));
      } else if (revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION) {
        payload.teacherSharePerStudent = round2(Math.max(0, Number(teacherShare) || 0));
      } else {
        payload.teacherSharePerStudent = round2(Math.max(0, Number(teacherShare) || 0));
        payload.centerSharePerStudent = round2(Math.max(0, Number(centerShare) || 0));
      }

      const res = await apiClient.put(
        `/groups/${groupId}/monthly-pricing/${target.yearMonth}`,
        payload,
      );
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['group-monthly-pricing', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-detail', groupId] });
      queryClient.invalidateQueries({ queryKey: ['group-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['student-profile'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-profile'] });
      queryClient.invalidateQueries({ queryKey: ['assistant-profile'] });
      queryClient.invalidateQueries({ queryKey: ['report-data'] });
      notify(
        `تم حفظ تسعير شهر ${target ? formatYearMonthAr(target.yearMonth) : ''} وإعادة احتساب الحسابات بنجاح`,
        'success',
      );
      onClose();
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      revenueSplitMethod !== GroupRevenueSplitMethod.FIXED_PER_SESSION &&
      revenueSplitMethod !== GroupRevenueSplitMethod.CUSTOM_PERCENTAGE
    ) {
      const tShare = Number(teacherShare) || 0;
      const cShare = Number(centerShare) || 0;
      if (round2(tShare + cShare) > round2(numericPrice) + 0.01) {
        notify(
          `مجموع نصيب المدرس (${tShare}) ونصيب السنتر (${cShare}) يتجاوز الاشتراك الشهري (${numericPrice})`,
          'error',
        );
        return;
      }
    }
    saveMutation.mutate();
  };

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={target ? `تسعير شهر ${formatYearMonthAr(target.yearMonth)}` : 'تسعير الشهر'}
      description="يُطبق هذا السعر والتوزيع على جميع طلاب المجموعة (غير ذوي الخصم الفردي المخصص) خلال هذا الشهر فقط، دون التأثير على أي شهر آخر."
    >
      {target && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="الاشتراك الشهري (ج.م)"
              type="number"
              step="0.01"
              min="0"
              required
              value={monthlyPrice}
              onChange={(e) => handlePriceChange(e.target.value)}
            />
            <Input
              label="عدد الحصص في الشهر"
              type="number"
              min="1"
              step="1"
              required
              value={monthlySessionsCount}
              onChange={(e) => setMonthlySessionsCount(e.target.value)}
            />
          </div>

          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            سعر الحصة الواحدة المحسوب لهذا الشهر:{' '}
            <strong className="font-extrabold text-foreground">
              {formatCurrency(sessionPricePreview)}
            </strong>
          </div>

          <Select
            label="طريقة توزيع العائد لهذا الشهر"
            value={revenueSplitMethod}
            onChange={(e) => setRevenueSplitMethod(e.target.value)}
            options={REVENUE_SPLIT_OPTIONS}
          />

          {revenueSplitMethod === GroupRevenueSplitMethod.CUSTOM_PERCENTAGE ? (
            <div className="space-y-2">
              <Input
                label="نسبة المدرس (%)"
                type="number"
                min="0"
                max="100"
                step="0.5"
                required
                value={teacherPercentage}
                onChange={(e) => setTeacherPercentage(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                للطالب المسدد بالكامل: المدرس{' '}
                <strong>
                  {formatCurrency(round2((numericPrice * (Number(teacherPercentage) || 0)) / 100))}
                </strong>
                {' • '}
                السنتر{' '}
                <strong>
                  {formatCurrency(
                    round2(numericPrice - (numericPrice * (Number(teacherPercentage) || 0)) / 100),
                  )}
                </strong>
              </p>
            </div>
          ) : revenueSplitMethod === GroupRevenueSplitMethod.FIXED_PER_SESSION ? (
            <Input
              label="مبلغ المدرس الثابت عن كل حصة (ج.م)"
              type="number"
              min="0"
              step="0.01"
              required
              value={teacherShare}
              onChange={(e) => setTeacherShare(e.target.value)}
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="نصيب المدرس عن الطالب (ج.م)"
                type="number"
                min="0"
                step="0.01"
                required
                value={teacherShare}
                onChange={(e) => handleTeacherShareChange(e.target.value)}
              />
              <Input
                label="نصيب السنتر عن الطالب (ج.م)"
                type="number"
                min="0"
                step="0.01"
                required
                value={centerShare}
                onChange={(e) => setCenterShare(e.target.value)}
              />
            </div>
          )}

          <Textarea
            label="ملاحظة على تسعير هذا الشهر (اختياري)"
            placeholder="مثال: شهر مراجعة نهائية، زيادة حصص، خصم رمضان..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              إلغاء
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              حفظ سعر الشهر
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
