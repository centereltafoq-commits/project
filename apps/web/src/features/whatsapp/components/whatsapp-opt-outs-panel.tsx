import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, useToast } from '@/design-system';
import { extractErrorMessage } from '@/lib/api-client';
import { formatDateAr } from '@/lib/formatters';
import { whatsappAutomationApi } from '../whatsapp.api';
import { WhatsappOptOutItem } from '../whatsapp.types';

interface WhatsappOptOutsPanelProps {
  canManage: boolean;
}

export function WhatsappOptOutsPanel({ canManage }: WhatsappOptOutsPanelProps) {
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [phone, setPhone] = React.useState('');
  const [reason, setReason] = React.useState('');

  const { data: items = [], isLoading } = useQuery<WhatsappOptOutItem[]>({
    queryKey: ['whatsapp-opt-outs'],
    queryFn: whatsappAutomationApi.listOptOuts,
  });

  const addMutation = useMutation({
    mutationFn: () =>
      whatsappAutomationApi.addOptOut({
        phone: phone.trim(),
        reason: reason.trim() || 'إيقاف يدوي من الإدارة',
      }),
    onSuccess: () => {
      setPhone('');
      setReason('');
      queryClient.invalidateQueries({ queryKey: ['whatsapp-opt-outs'] });
      notify('تمت إضافة الرقم إلى قائمة إيقاف الاستلام', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  const removeMutation = useMutation({
    mutationFn: (targetPhone: string) => whatsappAutomationApi.removeOptOut(targetPhone),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-opt-outs'] });
      notify('تمت إزالة الرقم من قائمة إيقاف الاستلام', 'success');
    },
    onError: (err) => notify(extractErrorMessage(err), 'error'),
  });

  return (
    <Card>
      <CardHeader className="border-b border-border pb-3.5">
        <CardTitle className="flex items-center gap-2 text-base">
          <Ban className="h-4.5 w-4.5 text-rose-600" />
          قائمة إيقاف الاستلام التلقائي (Opt-Out)
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          أي رقم يرد بكلمة «الغاء» أو «وقف» أو «STOP» يُضاف هنا تلقائياً ويُحجب من أي إرسال لاحق
          لحماية رقم السنتر من البلاغات والحظر.
        </p>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {canManage && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!phone.trim()) return;
              addMutation.mutate();
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-4">
              <Input
                label="رقم الهاتف"
                placeholder="01012345678"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div className="sm:col-span-5">
              <Input
                label="السبب (اختياري)"
                placeholder="بناءً على طلب ولي الأمر..."
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="sm:col-span-3">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                isLoading={addMutation.isPending}
                className="h-10 w-full gap-1.5 font-bold"
              >
                <Plus className="h-4 w-4" />
                إضافة للقائمة
              </Button>
            </div>
          </form>
        )}

        {isLoading ? (
          <div className="py-8 text-center text-xs text-muted-foreground">جاري التحميل...</div>
        ) : items.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            لا توجد أرقام موقوفة من الاستلام حالياً.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-right text-xs">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-3 py-2">الرقم</th>
                  <th className="px-3 py-2">السبب</th>
                  <th className="px-3 py-2">التاريخ</th>
                  {canManage && <th className="px-3 py-2 text-left">إجراء</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.phone}>
                    <td className="px-3 py-2 font-mono font-bold">+{item.phone}</td>
                    <td className="px-3 py-2">
                      <Badge variant="neutral" className="text-[10px]">
                        {item.reason === 'USER_REPLY_STOP' ? 'طلب ولي الأمر (رد تلقائي)' : item.reason}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {formatDateAr(item.createdAt.slice(0, 10))}
                    </td>
                    {canManage && (
                      <td className="px-3 py-2 text-left">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-[11px] text-rose-600"
                          onClick={() => removeMutation.mutate(item.phone)}
                        >
                          <Trash2 className="h-3 w-3" />
                          إزالة
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
