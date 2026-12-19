import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Save, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select, useToast } from '@/design-system';
import { extractErrorMessage } from '@/lib/api-client';
import { whatsappAutomationApi } from '../whatsapp.api';
import { WhatsappPhonePreference, WhatsappProviderType, WhatsappSettingsData } from '../whatsapp.types';

interface WhatsappAntiBanSettingsCardProps {
  settings?: WhatsappSettingsData;
  canManage: boolean;
}

export function WhatsappAntiBanSettingsCard({
  settings,
  canManage,
}: WhatsappAntiBanSettingsCardProps) {
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = React.useState<Partial<WhatsappSettingsData>>({});

  React.useEffect(() => {
    if (settings) {
      setDraft(settings);
    }
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () =>
      whatsappAutomationApi.updateSettings({
        provider: draft.provider,
        enabled: draft.enabled,
        warmupEnabled: draft.warmupEnabled,
        dailyLimit: Number(draft.dailyLimit ?? 120),
        hourlyLimit: Number(draft.hourlyLimit ?? 20),
        minDelaySec: Number(draft.minDelaySec ?? 15),
        maxDelaySec: Number(draft.maxDelaySec ?? 40),
        batchSize: Number(draft.batchSize ?? 15),
        batchCooldownMinSec: Number(draft.batchCooldownMinSec ?? 300),
        batchCooldownMaxSec: Number(draft.batchCooldownMaxSec ?? 600),
        allowedStartHour: Number(draft.allowedStartHour ?? 9),
        allowedEndHour: Number(draft.allowedEndHour ?? 22),
        typingSimulationEnabled: draft.typingSimulationEnabled,
        categoryCooldownMinutes: Number(draft.categoryCooldownMinutes ?? 360),
        overdueCooldownHours: Number(draft.overdueCooldownHours ?? 24),
        recipientPhonePreference: draft.recipientPhonePreference,
        autoNotifyAbsence: draft.autoNotifyAbsence,
        autoNotifyAttendance: draft.autoNotifyAttendance,
        autoNotifyPayment: draft.autoNotifyPayment,
        autoNotifyScheduleChange: draft.autoNotifyScheduleChange,
        autoOverdueEnabled: draft.autoOverdueEnabled,
        autoOverdueTime: draft.autoOverdueTime,
        allowOperatorOverride: draft.allowOperatorOverride,
        retentionDays: Number(draft.retentionDays ?? 90),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-settings'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
      notify('تم حفظ إعدادات الإرسال التلقائي والحماية من الحظر بنجاح', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const minDelay = Number(draft.minDelaySec ?? 15);
  const dailyLimit = Number(draft.dailyLimit ?? 120);
  const riskLevel =
    minDelay < 10 || dailyLimit > 200 ? 'HIGH' : minDelay < 15 || dailyLimit > 150 ? 'MED' : 'SAFE';

  const setField = <K extends keyof WhatsappSettingsData>(key: K, value: WhatsappSettingsData[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const toggleRows: Array<{
    key: keyof WhatsappSettingsData;
    label: string;
    hint: string;
  }> = [
    {
      key: 'autoNotifyAbsence',
      label: 'إشعار الغياب التلقائي (أولوية P2)',
      hint: 'يُرسل تلقائياً لولي الأمر عند تسجيل الطالب غائباً في الحصة',
    },
    {
      key: 'autoNotifyPayment',
      label: 'إيصال السداد التلقائي (أولوية P1)',
      hint: 'يُرسل فور تحصيل أي دفعة مع رقم الإيصال والمتبقي للشهر',
    },
    {
      key: 'autoNotifyAttendance',
      label: 'تأكيد الحضور اليومي (أولوية P4)',
      hint: 'تحذير: يستهلك حصة كبيرة من الحد اليومي عند كثرة الطلاب',
    },
    {
      key: 'autoNotifyScheduleChange',
      label: 'إشعارات تعديل/إلغاء الحصص (أولوية P2)',
      hint: 'تفعيل الإرسال التلقائي لتنويهات تغيير المواعيد',
    },
    {
      key: 'autoOverdueEnabled',
      label: 'تذكير المتأخرات اليومي المجدول (أولوية P3)',
      hint: 'يُرسل مرة واحدة يومياً للطلاب المتأخرين عن الشهر الحالي وما قبله فقط',
    },
    {
      key: 'allowOperatorOverride',
      label: 'السماح للموظف بالاختيار وقت كل عملية',
      hint: 'يُظهر خانة اختيار داخل شاشة التحصيل وكشف الحضور ليقرر الموظف الإرسال من عدمه',
    },
  ];

  return (
    <Card>
      <CardHeader className="border-b border-border pb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">إعدادات الإشعارات والحماية من الحظر</CardTitle>
          <Badge
            variant={riskLevel === 'SAFE' ? 'success' : riskLevel === 'MED' ? 'warning' : 'danger'}
          >
            {riskLevel === 'SAFE'
              ? 'مستوى الأمان: آمن'
              : riskLevel === 'MED'
                ? 'مستوى الأمان: متوسط'
                : 'تحذير: خطر حظر مرتفع'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Select
            label="وضع التشغيل"
            disabled={!canManage}
            value={draft.provider ?? 'MANUAL_WEB'}
            onChange={(e) => setField('provider', e.target.value as WhatsappProviderType)}
            options={[
              { value: 'BAILEYS', label: 'تلقائي بدون متصفح (QR مجاني)' },
              { value: 'MANUAL_WEB', label: 'يدوي فقط (WhatsApp Web)' },
            ]}
          />
          <Select
            label="تفضيل رقم المستلم التلقائي"
            disabled={!canManage}
            value={draft.recipientPhonePreference ?? 'guardian'}
            onChange={(e) =>
              setField('recipientPhonePreference', e.target.value as WhatsappPhonePreference)
            }
            options={[
              { value: 'guardian', label: 'هاتف ولي الأمر' },
              { value: 'student', label: 'هاتف الطالب' },
              { value: 'auto', label: 'تلقائي (ولي الأمر أولاً)' },
            ]}
          />
          <label className="flex items-center gap-2 self-end rounded-xl border border-border bg-muted/25 px-3 py-2.5 text-xs font-bold cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={Boolean(draft.enabled)}
              onChange={(e) => setField('enabled', e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>تشغيل محرك الإرسال التلقائي</span>
          </label>
        </div>

        <div className="space-y-2 rounded-xl border border-border p-3">
          <div className="text-xs font-extrabold text-foreground">
            اختيار الإشعارات المفعّلة (كل إشعار مستقل):
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {toggleRows.map((row) => (
              <label
                key={row.key}
                className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/15 p-2.5 text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={Boolean(draft[row.key])}
                  onChange={(e) => setField(row.key, e.target.checked as never)}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <span>
                  <span className="block font-bold text-foreground">{row.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{row.hint}</span>
                </span>
              </label>
            ))}
          </div>
          {draft.autoNotifyAttendance && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              تنبيه: تفعيل إشعار الحضور اليومي لجميع الطلاب قد يتجاوز الحد اليومي الآمن للرقم المجاني.
            </div>
          )}
          {draft.autoOverdueEnabled && (
            <div className="max-w-[200px] pt-1">
              <Input
                label="وقت تذكير المتأخرات (HH:mm)"
                type="time"
                disabled={!canManage}
                value={draft.autoOverdueTime ?? '18:00'}
                onChange={(e) => setField('autoOverdueTime', e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Input
            label="الحد اليومي (رسالة)"
            type="number"
            min={10}
            max={300}
            disabled={!canManage}
            value={String(draft.dailyLimit ?? 120)}
            onChange={(e) => setField('dailyLimit', Number(e.target.value))}
          />
          <Input
            label="الحد الساعي (رسالة)"
            type="number"
            min={3}
            max={60}
            disabled={!canManage}
            value={String(draft.hourlyLimit ?? 20)}
            onChange={(e) => setField('hourlyLimit', Number(e.target.value))}
          />
          <Input
            label="أقل تأخير (ثانية)"
            type="number"
            min={5}
            max={300}
            disabled={!canManage}
            value={String(draft.minDelaySec ?? 15)}
            onChange={(e) => setField('minDelaySec', Number(e.target.value))}
          />
          <Input
            label="أقصى تأخير (ثانية)"
            type="number"
            min={8}
            max={600}
            disabled={!canManage}
            value={String(draft.maxDelaySec ?? 40)}
            onChange={(e) => setField('maxDelaySec', Number(e.target.value))}
          />
          <Input
            label="حجم الدفعة قبل التبريد"
            type="number"
            min={5}
            max={50}
            disabled={!canManage}
            value={String(draft.batchSize ?? 15)}
            onChange={(e) => setField('batchSize', Number(e.target.value))}
          />
          <Input
            label="بداية الإرسال (ساعة)"
            type="number"
            min={0}
            max={23}
            disabled={!canManage}
            value={String(draft.allowedStartHour ?? 9)}
            onChange={(e) => setField('allowedStartHour', Number(e.target.value))}
          />
          <Input
            label="نهاية الإرسال (ساعة)"
            type="number"
            min={1}
            max={24}
            disabled={!canManage}
            value={String(draft.allowedEndHour ?? 22)}
            onChange={(e) => setField('allowedEndHour', Number(e.target.value))}
          />
          <Input
            label="Cooldown المتأخرات (ساعة)"
            type="number"
            min={1}
            max={720}
            disabled={!canManage}
            value={String(draft.overdueCooldownHours ?? 24)}
            onChange={(e) => setField('overdueCooldownHours', Number(e.target.value))}
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={Boolean(draft.warmupEnabled)}
              onChange={(e) => setField('warmupEnabled', e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>تفعيل الإحماء التدريجي للرقم الجديد (20 ← 40 ← 75 ← الحد اليومي)</span>
          </label>
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={Boolean(draft.typingSimulationEnabled)}
              onChange={(e) => setField('typingSimulationEnabled', e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>محاكاة الكتابة البشرية قبل الإرسال</span>
          </label>
        </div>

        {riskLevel === 'HIGH' && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            أقل تأخير أقل من 10 ثوانٍ أو الحد اليومي أعلى من 200 يرفع خطر حظر رقم واتساب بشكل كبير!
          </div>
        )}

        {canManage && (
          <div className="flex justify-end border-t border-border pt-3">
            <Button
              type="button"
              variant="primary"
              isLoading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              className="gap-1.5 font-bold"
            >
              <Save className="h-4 w-4" />
              حفظ الإعدادات
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
