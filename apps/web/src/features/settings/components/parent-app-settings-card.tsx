import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  RefreshCw,
  Save,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  useToast,
} from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';

interface ParentAppPublicConfig {
  enabled: boolean;
  gatewayUrl: string;
  hasGatewayApiKey: boolean;
  gatewayApiKeyPreview: string;
  tursoDatabaseUrl: string;
  hasTursoAuthToken: boolean;
  tursoAuthTokenPreview: string;
  retentionDays: number;
  autoNotifyAbsence: boolean;
  autoNotifyAttendance: boolean;
  autoNotifyPayment: boolean;
  isConfigured: boolean;
  updatedAt?: string;
}

export function ParentAppSettingsCard() {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const { data: config, isLoading } = useQuery<ParentAppPublicConfig>({
    queryKey: ['parent-app-config'],
    queryFn: async () => (await apiClient.get('/parent-notifications/config')).data,
  });

  const [form, setForm] = React.useState({
    enabled: false,
    gatewayUrl: '',
    gatewayApiKey: '',
    tursoDatabaseUrl: '',
    tursoAuthToken: '',
    retentionDays: '30',
    autoNotifyAbsence: true,
    autoNotifyAttendance: false,
    autoNotifyPayment: true,
  });

  const [healthInfo, setHealthInfo] = React.useState<{
    studentsCount: number;
    activeMessagesCount: number;
    devicesCount: number;
    fcmConfigured: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (!config) return;
    setForm((prev) => ({
      ...prev,
      enabled: config.enabled,
      gatewayUrl: config.gatewayUrl || '',
      gatewayApiKey: '',
      tursoDatabaseUrl: config.tursoDatabaseUrl || '',
      tursoAuthToken: '',
      retentionDays: String(config.retentionDays || 30),
      autoNotifyAbsence: config.autoNotifyAbsence,
      autoNotifyAttendance: config.autoNotifyAttendance,
      autoNotifyPayment: config.autoNotifyPayment,
    }));
  }, [config]);

  const saveMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.patch('/parent-notifications/config', {
          enabled: form.enabled,
          gatewayUrl: form.gatewayUrl.trim(),
          ...(form.gatewayApiKey.trim() ? { gatewayApiKey: form.gatewayApiKey.trim() } : {}),
          tursoDatabaseUrl: form.tursoDatabaseUrl.trim(),
          ...(form.tursoAuthToken.trim() ? { tursoAuthToken: form.tursoAuthToken.trim() } : {}),
          retentionDays: Math.max(7, Math.min(365, Number(form.retentionDays || 30))),
          autoNotifyAbsence: form.autoNotifyAbsence,
          autoNotifyAttendance: form.autoNotifyAttendance,
          autoNotifyPayment: form.autoNotifyPayment,
        })
      ).data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['parent-app-config'] });
      setForm((prev) => ({ ...prev, gatewayApiKey: '', tursoAuthToken: '' }));
      notify(
        res?.gatewaySynced
          ? 'تم حفظ إعدادات تطبيق أولياء الأمور ومزامنتها مع بوابة Turso بنجاح'
          : 'تم حفظ إعدادات تطبيق أولياء الأمور محلياً',
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const testMutation = useMutation({
    mutationFn: async () => (await apiClient.post('/parent-notifications/test-connection')).data,
    onSuccess: (res) => {
      setHealthInfo({
        studentsCount: res.studentsCount ?? 0,
        activeMessagesCount: res.activeMessagesCount ?? 0,
        devicesCount: res.devicesCount ?? 0,
        fcmConfigured: Boolean(res.fcmConfigured),
      });
      notify(
        `الاتصال ببوابة Turso ناجح (${res.studentsCount} طالب مزامن • ${res.activeMessagesCount} رسالة نشطة)`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const syncMutation = useMutation({
    mutationFn: async () => (await apiClient.post('/parent-notifications/sync-students', {})).data,
    onSuccess: (res) => {
      notify(
        `تمت مزامنة ${res.syncedCount} طالب بنجاح مع قاعدة Turso لأولياء الأمور`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const purgeMutation = useMutation({
    mutationFn: async () => (await apiClient.post('/parent-notifications/purge-expired')).data,
    onSuccess: (res) => {
      notify(
        `تم حذف ${res.deletedMessagesCount} رسالة منتهية الصلاحية من Turso`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Card className="border-emerald-500/30 bg-emerald-500/[0.02] shadow-sm">
      <CardHeader className="border-b border-border pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-emerald-600" />
            <CardTitle className="text-base font-bold">
              ربط تطبيق أولياء الأمور (تواصل السنتر — Turso SQLite)
            </CardTitle>
          </div>
          <Badge variant={config?.isConfigured && config?.enabled ? 'success' : 'neutral'}>
            {config?.isConfigured && config?.enabled
              ? 'مُفعّل ومتصل'
              : config?.isConfigured
                ? 'مُعدّ (متوقف)'
                : 'غير مُعدّ بعد'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        <p className="text-xs leading-relaxed text-muted-foreground">
          تُخزَّن رسائل أولياء الأمور في قاعدة بيانات <strong>Turso SQLite</strong> معزولة تماماً عن قاعدة بيانات السنتر، ويمكن تعديل بيانات الربط ومدة الحذف التلقائي في أي وقت بدون إعادة بناء ملف الـ APK.
        </p>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-bold">
          <span>تفعيل إرسال الإشعارات لتطبيق أولياء الأمور</span>
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))}
            className="h-4 w-4 accent-emerald-600"
          />
        </label>

        <div className="grid grid-cols-1 gap-3">
          <Input
            label="رابط البوابة السحابية (Cloudflare Worker URL)"
            dir="ltr"
            placeholder="https://edu-center-parent-gateway.your-name.workers.dev"
            value={form.gatewayUrl}
            onChange={(e) => setForm((p) => ({ ...p, gatewayUrl: e.target.value }))}
          />
          <Input
            label={
              config?.hasGatewayApiKey
                ? `مفتاح الربط السري (محفوظ: ${config.gatewayApiKeyPreview} — اتركه فارغاً للإبقاء عليه)`
                : 'مفتاح الربط السري (CENTER_API_KEY)'
            }
            type="password"
            dir="ltr"
            placeholder="أدخل مفتاح الربط السري الجديد..."
            value={form.gatewayApiKey}
            onChange={(e) => setForm((p) => ({ ...p, gatewayApiKey: e.target.value }))}
          />
          <Input
            label="رابط قاعدة بيانات Turso (مرجعي للإعدادات)"
            dir="ltr"
            placeholder="libsql://your-db-name.turso.io"
            value={form.tursoDatabaseUrl}
            onChange={(e) => setForm((p) => ({ ...p, tursoDatabaseUrl: e.target.value }))}
          />
          <Input
            label={
              config?.hasTursoAuthToken
                ? `مفتاح Turso (محفوظ: ${config.tursoAuthTokenPreview} — اتركه فارغاً للإبقاء عليه)`
                : 'مفتاح Turso (TURSO_AUTH_TOKEN)'
            }
            type="password"
            dir="ltr"
            placeholder="eyJhbGciOi..."
            value={form.tursoAuthToken}
            onChange={(e) => setForm((p) => ({ ...p, tursoAuthToken: e.target.value }))}
          />
          <Input
            label="مدة الاحتفاظ بالرسائل قبل الحذف التلقائي (بالأيام: 7 إلى 365)"
            type="number"
            min={7}
            max={365}
            value={form.retentionDays}
            onChange={(e) => setForm((p) => ({ ...p, retentionDays: e.target.value }))}
          />
        </div>

        <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
          <p className="font-extrabold text-foreground">الإشعارات التلقائية الفورية:</p>
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={form.autoNotifyPayment}
              onChange={(e) => setForm((p) => ({ ...p, autoNotifyPayment: e.target.checked }))}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>إرسال تأكيد تلقائي عند تحصيل أي دفعة/إيصال للطالب</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={form.autoNotifyAbsence}
              onChange={(e) => setForm((p) => ({ ...p, autoNotifyAbsence: e.target.checked }))}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>إرسال تنبيه فوري تلقائي عند تسجيل غياب الطالب في حصة</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={form.autoNotifyAttendance}
              onChange={(e) => setForm((p) => ({ ...p, autoNotifyAttendance: e.target.checked }))}
              className="h-4 w-4 accent-emerald-600"
            />
            <span>إرسال إشعار تلقائي عند تسجيل حضور الطالب في الحصة</span>
          </label>
        </div>

        {healthInfo && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              متصل بـ Turso: {healthInfo.studentsCount} طالب • {healthInfo.activeMessagesCount} رسالة نشطة •{' '}
              {healthInfo.devicesCount} هاتف مسجّل • Push {healthInfo.fcmConfigured ? 'مفعّل' : 'غير مُعدّ'}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={saveMutation.isPending || isLoading}
            onClick={() => saveMutation.mutate()}
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            حفظ إعدادات التطبيق
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={testMutation.isPending}
            onClick={() => testMutation.mutate()}
            className="gap-1.5"
          >
            <Wifi className="h-3.5 w-3.5" />
            اختبار الاتصال
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
            className="gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            مزامنة الطلاب الآن
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={purgeMutation.isPending}
            onClick={() => purgeMutation.mutate()}
            className="gap-1.5"
          >
            <Trash2 className="h-3.5 w-3.5" />
            تنظيف الرسائل المنتهية
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
