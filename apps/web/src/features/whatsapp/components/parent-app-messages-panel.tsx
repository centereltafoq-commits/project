import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  Check,
  CheckCheck,
  RefreshCw,
  Send,
  Smartphone,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  MonthPicker,
  Select,
  Textarea,
  useToast,
} from '@/design-system';
import { apiClient, extractErrorMessage } from '@/lib/api-client';
import { formatDateAr, getCurrentYearMonth } from '@/lib/formatters';

interface DeliveryMessageRow {
  id: string;
  guardianPhone: string;
  studentName: string | null;
  channel: string;
  channelTitle: string;
  category: string;
  body: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  deliveryStatus: 'READ' | 'DELIVERED' | 'SENT';
}

interface DeliveryReportResponse {
  data: DeliveryMessageRow[];
  summary: {
    totalActive: number;
    readCount: number;
    deliveredOnlyCount: number;
    sentOnlyCount: number;
  };
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface ParentAppMessagesPanelProps {
  groups: Array<{ id: string; name: string; groupCode: string }>;
  students: Array<{ id: string; fullName: string; studentCode: string }>;
}

export function ParentAppMessagesPanel({
  groups,
  students,
}: ParentAppMessagesPanelProps) {
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [targetScope, setTargetScope] = React.useState<'STUDENT' | 'GROUP' | 'ALL'>('GROUP');
  const [studentId, setStudentId] = React.useState('');
  const [groupId, setGroupId] = React.useState('');
  const [channel, setChannel] = React.useState<'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP'>('ADMIN');
  const [body, setBody] = React.useState('');

  const [overdueMonth, setOverdueMonth] = React.useState(getCurrentYearMonth());
  const [statusFilter, setStatusFilter] = React.useState<'ALL' | 'READ' | 'UNREAD'>('ALL');
  const [search, setSearch] = React.useState('');

  const { data: config } = useQuery<{ isConfigured: boolean; enabled: boolean; retentionDays: number }>({
    queryKey: ['parent-app-config'],
    queryFn: async () => (await apiClient.get('/parent-notifications/config')).data,
  });

  const {
    data: report,
    isLoading: isLoadingReport,
    refetch: refetchReport,
  } = useQuery<DeliveryReportResponse>({
    queryKey: ['parent-app-messages', statusFilter, search],
    enabled: Boolean(config?.isConfigured),
    queryFn: async () =>
      (
        await apiClient.get('/parent-notifications/messages', {
          params: {
            status: statusFilter,
            search: search.trim() || undefined,
            limit: 40,
          },
        })
      ).data,
  });

  const sendMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post('/parent-notifications/send', {
          targetScope,
          ...(targetScope === 'STUDENT' ? { studentId } : {}),
          ...(targetScope === 'GROUP' ? { groupId } : {}),
          channel,
          body: body.trim(),
        })
      ).data,
    onSuccess: (res) => {
      setBody('');
      queryClient.invalidateQueries({ queryKey: ['parent-app-messages'] });
      notify(`تم إرسال الرسالة بنجاح إلى ${res.sentCount} ولي أمر عبر التطبيق`, 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const overdueMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post('/parent-notifications/send-overdue-reminders', {
          yearMonth: overdueMonth,
          ...(targetScope === 'GROUP' && groupId ? { groupId } : {}),
        })
      ).data,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['parent-app-messages'] });
      notify(
        `تم إرسال ${res.sentCount} تنبيه متأخرات فوري لأولياء الأمور (تم تخطي ${res.duplicateSkippedCount} مكرر اليوم)`,
        'success',
      );
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  if (config && !config.isConfigured) {
    return (
      <Card className="border-amber-500/40 bg-amber-500/5 p-6 text-center space-y-2">
        <Smartphone className="mx-auto h-10 w-10 text-amber-600" />
        <h3 className="text-base font-black text-foreground">
          تطبيق أولياء الأمور غير مربوط بعد
        </h3>
        <p className="text-xs text-muted-foreground">
          ادخل على <strong>إعدادات النظام ← ربط تطبيق أولياء الأمور (Turso SQLite)</strong> وأدخل رابط البوابة ومفتاح الربط لتفعيل الإرسال الفوري وتتبع القراءة.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* إرسال رسالة يدوية للتطبيق */}
        <Card className="p-5 space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-black text-foreground">
              <Send className="h-4 w-4 text-emerald-600" />
              إرسال رسالة فورية إلى تطبيق أولياء الأمور
            </h3>
            <Badge variant="info">اتجاه واحد • نصي فقط</Badge>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              label="نطاق الإرسال"
              value={targetScope}
              onChange={(e) => setTargetScope(e.target.value as 'STUDENT' | 'GROUP' | 'ALL')}
              options={[
                { value: 'GROUP', label: 'مجموعة محددة' },
                { value: 'STUDENT', label: 'طالب محدد' },
                { value: 'ALL', label: 'جميع أولياء الأمور النشطين' },
              ]}
            />
            <Select
              label="القناة داخل التطبيق"
              value={channel}
              onChange={(e) =>
                setChannel(e.target.value as 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP')
              }
              options={[
                { value: 'ADMIN', label: 'إدارة السنتر' },
                { value: 'FINANCE', label: 'قسم الحسابات والاشتراكات' },
                { value: 'ATTENDANCE', label: 'متابعة الحضور والغياب' },
                { value: 'GROUP', label: 'إعلانات المجموعات' },
              ]}
            />
          </div>

          {targetScope === 'GROUP' && (
            <Select
              searchable
              label="اختر المجموعة"
              placeholder="ابحث باسم المجموعة..."
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              options={groups.map((g) => ({ value: g.id, label: `${g.name} (${g.groupCode})` }))}
            />
          )}

          {targetScope === 'STUDENT' && (
            <Select
              searchable
              label="اختر الطالب"
              placeholder="ابحث باسم الطالب..."
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              options={students.map((s) => ({
                value: s.id,
                label: `${s.fullName} (${s.studentCode})`,
              }))}
            />
          )}

          <Textarea
            label="نص الرسالة"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="اكتب الإشعار أو الإعلان المراد إرساله لأولياء الأمور..."
          />

          <div className="flex justify-end">
            <Button
              variant="primary"
              isLoading={sendMutation.isPending}
              disabled={!body.trim()}
              onClick={() => sendMutation.mutate()}
              className="gap-1.5"
            >
              <Send className="h-4 w-4" />
              إرسال فوري عبر التطبيق
            </Button>
          </div>
        </Card>

        {/* إرسال تنبيهات المتأخرات تلقائياً */}
        <Card className="p-5 space-y-4 border-amber-500/30 bg-amber-500/[0.03] lg:col-span-5">
          <div className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-amber-600" />
            <h3 className="text-sm font-black text-foreground">
              تذكير المتأخرات التلقائي لأولياء الأمور
            </h3>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            بضغطة واحدة، يرسل النظام تنبيهاً فورياً لكل ولي أمر عليه متأخرات في الشهر المختار مع قيمة المبلغ المتبقي واسم المجموعة (ويمنع التكرار في نفس اليوم تلقائياً).
          </p>
          <MonthPicker
            label="الشهر المراد إرسال تذكير متأخراته"
            value={overdueMonth}
            onChange={setOverdueMonth}
            className="w-full"
          />
          <Button
            variant="primary"
            isLoading={overdueMutation.isPending}
            onClick={() => overdueMutation.mutate()}
            className="w-full gap-2"
          >
            <BellRing className="h-4 w-4" />
            إرسال تذكير المتأخرات الآن
          </Button>
        </Card>
      </div>

      {/* سجل الرسائل وحالة القراءة (✓ / ✓✓) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-foreground">
              سجل رسائل التطبيق وحالة القراءة (✓ / ✓✓)
            </h3>
            <p className="text-xs text-muted-foreground">
              تابع بدقة من شاهد الرسالة ومن لم يفتحها بعد — تُحذف الرسائل تلقائياً بعد{' '}
              {config?.retentionDays ?? 30} يوماً.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="neutral">الإجمالي: {report?.summary.totalActive ?? 0}</Badge>
            <Badge variant="success">تمت القراءة ✓✓: {report?.summary.readCount ?? 0}</Badge>
            <Badge variant="warning">
              لم يُقرأ بعد: {(report?.summary.deliveredOnlyCount ?? 0) + (report?.summary.sentOnlyCount ?? 0)}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => refetchReport()}
              className="gap-1 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoadingReport ? 'animate-spin' : ''}`} />
              تحديث
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-64">
            <Input
              placeholder="بحث برقم الموبايل أو اسم الطالب..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {(['ALL', 'READ', 'UNREAD'] as const).map((st) => (
            <Button
              key={st}
              size="sm"
              variant={statusFilter === st ? 'primary' : 'outline'}
              onClick={() => setStatusFilter(st)}
              className="text-xs"
            >
              {st === 'ALL' ? 'الكل' : st === 'READ' ? 'تمت القراءة ✓✓' : 'لم يقرأها بعد'}
            </Button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/50 font-bold text-muted-foreground">
                <th className="px-3 py-2.5">الطالب / ولي الأمر</th>
                <th className="px-3 py-2.5">القناة</th>
                <th className="px-3 py-2.5">نص الرسالة</th>
                <th className="px-3 py-2.5">وقت الإرسال</th>
                <th className="px-3 py-2.5">حالة القراءة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(report?.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                    لا توجد رسائل مسجلة مطابقة للفلتر الحالي
                  </td>
                </tr>
              ) : (
                (report?.data ?? []).map((row) => (
                  <tr key={row.id} className="hover:bg-accent/30">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-bold text-foreground">{row.studentName || 'ولي أمر'}</div>
                      <div className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {row.guardianPhone}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge variant="info">{row.channelTitle}</Badge>
                    </td>
                    <td className="px-3 py-2.5 max-w-md">
                      <p className="line-clamp-2 text-foreground">{row.body}</p>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatDateAr(row.createdAt.slice(0, 10))}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {row.deliveryStatus === 'READ' ? (
                        <Badge variant="success" className="gap-1">
                          <CheckCheck className="h-3.5 w-3.5" />
                          تمت القراءة
                        </Badge>
                      ) : row.deliveryStatus === 'DELIVERED' ? (
                        <Badge variant="info" className="gap-1">
                          <CheckCheck className="h-3.5 w-3.5" />
                          تم التسليم
                        </Badge>
                      ) : (
                        <Badge variant="neutral" className="gap-1">
                          <Check className="h-3.5 w-3.5" />
                          تم الإرسال
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
