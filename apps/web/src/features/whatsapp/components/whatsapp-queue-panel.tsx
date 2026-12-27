import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, PlayCircle, RotateCcw, Send, XCircle } from 'lucide-react';
import { DEFAULT_PAGE_SIZE, PaginatedResult } from '@edu-center/shared';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Select,
  ServerDataTable,
  TableColumn,
  useToast,
} from '@/design-system';
import { useDebounce } from '@/hooks/use-debounce';
import { extractErrorMessage } from '@/lib/api-client';
import { formatDateAr, formatTimeAr, getCurrentYearMonth } from '@/lib/formatters';
import { whatsappAutomationApi } from '../whatsapp.api';
import {
  WHATSAPP_MESSAGE_CATEGORY_LABELS,
  WHATSAPP_MESSAGE_STATUS_LABELS,
  WhatsappConnectionStatus,
  WhatsappMessageCategory,
  WhatsappMessageRow,
  WhatsappMessageStatus,
} from '../whatsapp.types';

const STATUS_BADGE_VARIANT: Record<
  WhatsappMessageStatus,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  QUEUED: 'info',
  PROCESSING: 'warning',
  SENT: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
  SKIPPED_OPT_OUT: 'neutral',
  SKIPPED_INVALID_PHONE: 'warning',
  SKIPPED_DUPLICATE: 'neutral',
};

interface WhatsappQueuePanelProps {
  canManage: boolean;
  canSend: boolean;
  connectionStatus?: WhatsappConnectionStatus;
}

export function WhatsappQueuePanel({
  canManage,
  canSend,
  connectionStatus,
}: WhatsappQueuePanelProps) {
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [statusFilter, setStatusFilter] = React.useState<WhatsappMessageStatus | ''>('');
  const [categoryFilter, setCategoryFilter] = React.useState<WhatsappMessageCategory | ''>('');

  const { data, isLoading } = useQuery<PaginatedResult<WhatsappMessageRow>>({
    queryKey: ['whatsapp-messages', page, limit, debouncedSearch, statusFilter, categoryFilter],
    refetchInterval: 8_000,
    queryFn: () =>
      whatsappAutomationApi.listMessages({
        page,
        limit,
        status: statusFilter,
        category: categoryFilter,
        search: debouncedSearch,
      }),
  });

  const retryMutation = useMutation({
    mutationFn: whatsappAutomationApi.retryMessage,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      notify('تمت إعادة الرسالة إلى الطابور', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const cancelMutation = useMutation({
    mutationFn: whatsappAutomationApi.cancelMessage,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      notify('تم إلغاء الرسالة من الطابور', 'info');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const activateEngineMutation = useMutation({
    mutationFn: () =>
      whatsappAutomationApi.updateSettings({ provider: 'BAILEYS', enabled: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-settings'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      notify('تم تفعيل محرك الإرسال التلقائي — سيبدأ الإرسال الآن', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const resumeQueueMutation = useMutation({
    mutationFn: whatsappAutomationApi.resume,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-connection-status'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      notify('تم استئناف طابور الإرسال بنجاح', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const queueBlocker = React.useMemo(() => {
    if (!connectionStatus) return null;
    if (connectionStatus.provider !== 'BAILEYS' || !connectionStatus.enabled) {
      return {
        kind: 'disabled' as const,
        tone: 'amber' as const,
        message:
          'محرك الإرسال التلقائي غير مفعّل حالياً (أو وضع التشغيل ما زال يدوياً) — ستبقى الرسائل في حالة "بالانتظار" حتى يتم تفعيل المحرك.',
      };
    }
    if (connectionStatus.isPaused) {
      return {
        kind: 'paused' as const,
        tone: 'rose' as const,
        message:
          connectionStatus.pauseReason ||
          'طابور الإرسال متوقف مؤقتاً — اضغط "استئناف الإرسال" لمتابعة المعالجة.',
      };
    }
    if (connectionStatus.state !== 'CONNECTED') {
      return {
        kind: 'disconnected' as const,
        tone: 'amber' as const,
        message:
          'واتساب غير متصل حالياً — اذهب إلى تبويب "الربط والحماية (QR)" لبدء الاتصال وستبدأ الرسائل المنتظرة بالإرسال تلقائياً.',
      };
    }
    if (!connectionStatus.withinAllowedWindow) {
      const nextTime = connectionStatus.nextWindowStart
        ? formatTimeAr(connectionStatus.nextWindowStart)
        : '';
      return {
        kind: 'window' as const,
        tone: 'amber' as const,
        message: `الوقت الحالي خارج ساعات الإرسال المسموحة${nextTime ? ` — سيستأنف الإرسال تلقائياً الساعة ${nextTime}` : ''} (رسائل الاختبار تُرسل فوراً).`,
      };
    }
    if (
      connectionStatus.sentToday >= connectionStatus.effectiveDailyLimit ||
      connectionStatus.sentThisHour >= connectionStatus.effectiveHourlyLimit
    ) {
      return {
        kind: 'limit' as const,
        tone: 'amber' as const,
        message:
          'تم الوصول للحد الآمن للإرسال (الساعي أو اليومي) لحماية رقم السنتر — سيستكمل الطابور الإرسال تلقائياً عند تجديد الحصة.',
      };
    }
    return null;
  }, [connectionStatus]);

  const overdueMutation = useMutation({
    mutationFn: () =>
      whatsappAutomationApi.enqueueOverdue({ yearMonth: getCurrentYearMonth() }),
    onSuccess: (summary) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-messages'] });
      notify(
        `تمت إضافة ${summary.queuedCount} تذكير متأخرات للطابور (الوقت المتوقع: ${summary.estimatedMinMinutes}–${summary.estimatedMaxMinutes} دقيقة)`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const columns: TableColumn<WhatsappMessageRow>[] = [
    {
      key: 'recipient',
      header: 'المستلم',
      className: 'whitespace-nowrap',
      render: (r) => (
        <div>
          <div className="font-bold text-xs">{r.recipientName || '—'}</div>
          <div className="font-mono text-[11px] text-muted-foreground">+{r.recipientPhone}</div>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'النوع',
      className: 'whitespace-nowrap',
      render: (r) => (
        <Badge variant="neutral" className="text-[11px]">
          {WHATSAPP_MESSAGE_CATEGORY_LABELS[r.category] ?? r.category} (P{r.priority})
        </Badge>
      ),
    },
    {
      key: 'body',
      header: 'نص الرسالة',
      render: (r) => (
        <div className="max-w-xs truncate text-xs" title={r.body}>
          {r.body}
          {r.lastError && (
            <div className="text-[10px] text-rose-600 dark:text-rose-400 truncate">
              {r.lastError}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'الحالة',
      className: 'whitespace-nowrap',
      render: (r) => (
        <Badge variant={STATUS_BADGE_VARIANT[r.status] ?? 'neutral'} className="text-[11px]">
          {WHATSAPP_MESSAGE_STATUS_LABELS[r.status] ?? r.status}
        </Badge>
      ),
    },
    {
      key: 'time',
      header: 'الوقت',
      className: 'whitespace-nowrap text-[11px] text-muted-foreground',
      render: (r) => (
        <div>
          <div>{formatDateAr((r.sentAt || r.createdAt).slice(0, 10))}</div>
          <div>{formatTimeAr(r.sentAt || r.createdAt)}</div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'إجراء',
      className: 'whitespace-nowrap text-left pl-3',
      render: (r) => (
        <div className="flex justify-end gap-1">
          {canManage && (r.status === 'FAILED' || r.status === 'CANCELLED') && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-[11px]"
              onClick={() => retryMutation.mutate(r.id)}
            >
              <RotateCcw className="h-3 w-3" />
              إعادة
            </Button>
          )}
          {(canManage || canSend) && r.status === 'QUEUED' && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-[11px] text-rose-600"
              onClick={() => cancelMutation.mutate(r.id)}
            >
              <XCircle className="h-3 w-3" />
              إلغاء
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border pb-3.5">
        <CardTitle className="text-base">طابور الإرسال التلقائي وسجل الرسائل</CardTitle>
        {canSend && (
          <Button
            size="sm"
            variant="success"
            isLoading={overdueMutation.isPending}
            onClick={() => overdueMutation.mutate()}
            className="gap-1.5 text-xs font-bold"
          >
            <Send className="h-3.5 w-3.5" />
            تذكير متأخرات الشهر الحالي الآن
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 pt-4">
        {queueBlocker && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs font-semibold ${
              queueBlocker.tone === 'rose'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{queueBlocker.message}</span>
            </div>
            {canManage && queueBlocker.kind === 'disabled' && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={activateEngineMutation.isPending}
                onClick={() => activateEngineMutation.mutate()}
                className="h-8 gap-1.5 text-xs font-bold"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                تفعيل الإرسال التلقائي الآن
              </Button>
            )}
            {canManage && queueBlocker.kind === 'paused' && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={resumeQueueMutation.isPending}
                onClick={() => resumeQueueMutation.mutate()}
                className="h-8 gap-1.5 text-xs font-bold"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                استئناف الإرسال
              </Button>
            )}
          </div>
        )}
        <ServerDataTable
          columns={columns}
          data={data?.data ?? []}
          meta={data?.meta}
          isLoading={isLoading}
          rowKey={(r) => r.id}
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder="ابحث باسم الطالب أو الرقم أو نص الرسالة..."
          page={page}
          onPageChange={setPage}
          limit={limit}
          onLimitChange={(l) => {
            setLimit(l);
            setPage(1);
          }}
          emptyTitle="لا توجد رسائل في الطابور أو السجل حالياً"
          filters={
            <div className="flex flex-wrap items-center gap-2">
              <Select
                clearable
                placeholder="كل الحالات"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as WhatsappMessageStatus | '');
                  setPage(1);
                }}
                options={Object.entries(WHATSAPP_MESSAGE_STATUS_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
                className="w-48"
              />
              <Select
                clearable
                placeholder="كل الأنواع"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as WhatsappMessageCategory | '');
                  setPage(1);
                }}
                options={Object.entries(WHATSAPP_MESSAGE_CATEGORY_LABELS).map(
                  ([value, label]) => ({ value, label }),
                )}
                className="w-44"
              />
            </div>
          }
        />
      </CardContent>
    </Card>
  );
}
