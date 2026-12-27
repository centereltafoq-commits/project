import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  LogOut,
  PauseCircle,
  PlayCircle,
  QrCode,
  Send,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, useToast } from '@/design-system';
import { extractErrorMessage } from '@/lib/api-client';
import { whatsappAutomationApi } from '../whatsapp.api';
import { WhatsappConnectionStatus } from '../whatsapp.types';

interface WhatsappConnectionPanelProps {
  status?: WhatsappConnectionStatus;
  canManage: boolean;
}

export function WhatsappConnectionPanel({ status, canManage }: WhatsappConnectionPanelProps) {
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);
  const [testPhone, setTestPhone] = React.useState('');

  React.useEffect(() => {
    let active = true;
    if (!status?.qr) {
      setQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(status.qr, { width: 240, margin: 2 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [status?.qr]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
    queryClient.invalidateQueries({ queryKey: ['whatsapp-settings'] });
    queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
  };

  const connectMutation = useMutation({
    mutationFn: whatsappAutomationApi.connect,
    onSuccess: () => {
      invalidate();
      notify('جاري بدء الاتصال وتوليد رمز QR لرقم السنتر...', 'info');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const disconnectMutation = useMutation({
    mutationFn: whatsappAutomationApi.disconnect,
    onSuccess: () => {
      invalidate();
      notify('تم فصل الاتصال مؤقتاً', 'info');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const logoutMutation = useMutation({
    mutationFn: whatsappAutomationApi.logout,
    onSuccess: () => {
      invalidate();
      notify('تم تسجيل الخروج وحذف جلسة رقم السنتر المحلية', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const pauseMutation = useMutation({
    mutationFn: () => whatsappAutomationApi.pause('إيقاف طوارئ يدوي من لوحة واتساب'),
    onSuccess: () => {
      invalidate();
      notify('تم إيقاف طابور الإرسال مؤقتاً', 'info');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const resumeMutation = useMutation({
    mutationFn: whatsappAutomationApi.resume,
    onSuccess: () => {
      invalidate();
      notify('تم استئناف طابور الإرسال بنجاح', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const activateEngineMutation = useMutation({
    mutationFn: () =>
      whatsappAutomationApi.updateSettings({ provider: 'BAILEYS', enabled: true }),
    onSuccess: () => {
      invalidate();
      notify('تم تفعيل محرك الإرسال التلقائي — ستبدأ معالجة الرسائل في الطابور فوراً', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const testMutation = useMutation({
    mutationFn: () => whatsappAutomationApi.testSend(testPhone.trim()),
    onSuccess: () => {
      setTestPhone('');
      invalidate();
      notify('تمت إضافة رسالة الاختبار بأولوية عالية (P1) — جاري الإرسال الفوري...', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const state = status?.state ?? 'DISCONNECTED';
  const engineInactiveWhileConnected =
    state === 'CONNECTED' && (status?.provider !== 'BAILEYS' || !status?.enabled);

  return (
    <Card>
      <CardHeader className="border-b border-border pb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <QrCode className="h-4.5 w-4.5 text-emerald-600" />
            ربط رقم السنتر المجاني (بدون فتح متصفح)
          </CardTitle>
          {state === 'CONNECTED' && (
            <Badge variant="success" className="gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              متصل ({status?.connectedPhone ? `+${status.connectedPhone}` : 'نشط'})
            </Badge>
          )}
          {state === 'QR_READY' && <Badge variant="warning">في انتظار مسح QR</Badge>}
          {state === 'CONNECTING' && <Badge variant="info">جاري الاتصال...</Badge>}
          {state === 'PAUSED_RISK' && (
            <Badge variant="danger" className="gap-1">
              <AlertTriangle className="h-3.5 w-3.5" />
              متوقف للحماية
            </Badge>
          )}
          {state === 'DISCONNECTED' && (
            <Badge variant="neutral" className="gap-1">
              <WifiOff className="h-3.5 w-3.5" />
              غير متصل
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] p-3 text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-1.5 font-bold mb-1">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            توصيات حماية رقم السنتر من الحظر (مجاني 100%):
          </div>
          <p>
            استخدم <strong>رقم واتساب مخصص للسنتر</strong> (وليس الرقم الشخصي)، واربطه على{' '}
            <strong>جهاز السيرفر الرئيسي للسنتر فقط</strong>. الجلسة محفوظة محلياً ولا تتم مزامنتها
            سحابياً لمنع تعارض الجلسات.
          </p>
        </div>

        {(status?.pauseReason || status?.lastError) && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-800 dark:text-rose-200">
            {status.pauseReason || status.lastError}
          </div>
        )}

        {engineInactiveWhileConnected && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-semibold text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                الرقم متصل بنجاح، لكن محرك الإرسال التلقائي غير مفعّل بعد — لن يتم إرسال الرسائل في
                الطابور حتى يتم تفعيله.
              </span>
            </div>
            {canManage && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={activateEngineMutation.isPending}
                onClick={() => activateEngineMutation.mutate()}
                className="h-8 gap-1.5 text-xs font-bold"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                تفعيل محرك الإرسال التلقائي الآن
              </Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <span className="block text-muted-foreground">مُرسل اليوم</span>
            <strong className="text-base font-black tabular-nums">
              {status?.sentToday ?? 0} / {status?.effectiveDailyLimit ?? 20}
            </strong>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <span className="block text-muted-foreground">آخر ساعة</span>
            <strong className="text-base font-black tabular-nums">
              {status?.sentThisHour ?? 0} / {status?.effectiveHourlyLimit ?? 5}
            </strong>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <span className="block text-muted-foreground">في الطابور</span>
            <strong className="text-base font-black tabular-nums">
              {status?.queuedCount ?? 0}
            </strong>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <span className="block text-muted-foreground">حالة الإحماء</span>
            <strong className="text-sm font-black">
              {status?.warmupStageDays
                ? `يوم ${status.warmupStageDays} (تدريجي)`
                : 'سقف كامل'}
            </strong>
          </div>
        </div>

        {qrDataUrl && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-amber-500/35 bg-card p-4">
            <img
              src={qrDataUrl}
              alt="رمز QR لربط واتساب السنتر"
              className="h-56 w-56 rounded-lg border border-border bg-white p-2"
            />
            <p className="text-xs font-semibold text-muted-foreground text-center">
              افتح واتساب على هاتف السنتر ← الأجهزة المرتبطة ← ربط جهاز، وامسح الرمز
            </p>
          </div>
        )}

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {state !== 'CONNECTED' && (
              <Button
                type="button"
                variant="success"
                size="sm"
                isLoading={connectMutation.isPending}
                onClick={() => connectMutation.mutate()}
                className="gap-1.5 font-bold"
              >
                <QrCode className="h-4 w-4" />
                بدء الربط / توليد QR
              </Button>
            )}
            {state === 'CONNECTED' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={disconnectMutation.isPending}
                onClick={() => disconnectMutation.mutate()}
                className="gap-1.5 font-bold"
              >
                <WifiOff className="h-4 w-4" />
                فصل مؤقت
              </Button>
            )}
            {status?.isPaused ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={resumeMutation.isPending}
                onClick={() => resumeMutation.mutate()}
                className="gap-1.5 font-bold"
              >
                <PlayCircle className="h-4 w-4" />
                استئناف الإرسال
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={pauseMutation.isPending}
                onClick={() => pauseMutation.mutate()}
                className="gap-1.5 border-amber-500/40 font-bold text-amber-700 dark:text-amber-300"
              >
                <PauseCircle className="h-4 w-4" />
                إيقاف طوارئ مؤقت
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
              className="gap-1.5 border-rose-500/40 font-bold text-rose-600 dark:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
              تسجيل خروج وتغيير الرقم
            </Button>
          </div>
        )}

        {canManage && state === 'CONNECTED' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!testPhone.trim()) return;
              testMutation.mutate();
            }}
            className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
          >
            <Input
              label="إرسال رسالة تجريبية لرقم الإدارة"
              placeholder="مثال: 01012345678"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              className="min-w-[200px]"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              isLoading={testMutation.isPending}
              disabled={!testPhone.trim()}
              className="h-10 gap-1.5 font-bold"
            >
              <Send className="h-3.5 w-3.5" />
              إرسال تجريبي
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
