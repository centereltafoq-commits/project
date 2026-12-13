import * as React from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  CalendarCheck2,
  Check,
  CheckCheck,
  Info,
  Loader2,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  ParentChannelSummary,
  ParentChildSummary,
  ParentMessageItem,
} from '../types/parent.types';
import { formatMessageTimestamp } from '../utils/date.util';

interface ChannelChatViewProps {
  channel: ParentChannelSummary;
  childrenList: ParentChildSummary[];
  messages: ParentMessageItem[];
  isLoading: boolean;
  onBack: () => void;
}

const CATEGORY_BADGES: Record<string, { label: string; className: string }> = {
  PAYMENT_RECEIPT: {
    label: 'تأكيد سداد',
    className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  },
  PAYMENT_OVERDUE: {
    label: 'تنبيه متأخرات',
    className: 'bg-rose-50 text-rose-700 border border-rose-200',
  },
  OVERDUE_REMINDER: {
    label: 'تذكير سداد',
    className: 'bg-rose-50 text-rose-700 border border-rose-200',
  },
  ABSENCE_ALERT: {
    label: 'تنبيه غياب',
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
  },
  ATTENDANCE_OK: {
    label: 'تأكيد حضور',
    className: 'bg-sky-50 text-sky-800 border border-sky-200',
  },
  EXAM_NOTICE: {
    label: 'موعد اختبار',
    className: 'bg-violet-50 text-violet-800 border border-violet-200',
  },
  ANNOUNCEMENT: {
    label: 'إعلان من السنتر',
    className: 'bg-slate-100 text-slate-700 border border-slate-200',
  },
};

function ChannelIcon({ channel }: { channel: string }) {
  if (channel === 'FINANCE') return <Wallet className="h-5 w-5" />;
  if (channel === 'ATTENDANCE') return <CalendarCheck2 className="h-5 w-5" />;
  if (channel === 'GROUP' || channel === 'GROUPS') return <Users className="h-5 w-5" />;
  return <Building2 className="h-5 w-5" />;
}

export function ChannelChatView({
  channel,
  childrenList,
  messages,
  isLoading,
  onBack,
}: ChannelChatViewProps) {
  const bottomRef = React.useRef<HTMLDivElement>(null);
  const primaryChild = childrenList[0];

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F5F7F6]">
      {/* هيدر المحادثة */}
      <header className="shrink-0 border-b border-slate-200 bg-white safe-top">
        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200"
            aria-label="رجوع للمحادثات"
          >
            <ArrowRight className="h-5 w-5" />
          </button>

          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F3D34] text-white">
            <ChannelIcon channel={channel.channel} />
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-bold text-slate-900">
              {channel.channelTitle}
            </h1>
            <p className="text-xs font-medium text-[#0D7A5F]">
              قناة رسمية • إشعارات فورية
            </p>
          </div>
        </div>

        {primaryChild && (
          <div className="flex items-center justify-center gap-1.5 border-t border-emerald-100 bg-emerald-50 px-4 py-2 text-xs font-semibold text-[#0F5132]">
            <BookOpen className="h-3.5 w-3.5 text-[#0D7A5F]" />
            <span>
              ولي أمر: {primaryChild.studentName}
              {primaryChild.gradeLevel ? ` • ${primaryChild.gradeLevel}` : ''}
            </span>
          </div>
        )}
      </header>

      {/* منطقة فقاعات الرسائل النصية */}
      <main className="flex-1 space-y-3.5 overflow-y-auto px-4 py-5">
        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-[#0D7A5F]">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : messages.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs font-semibold text-slate-500">
            لا توجد رسائل في هذه القناة حالياً.
          </div>
        ) : (
          messages.map((msg) => {
            const badge = CATEGORY_BADGES[msg.category];
            return (
              <div key={msg.id} className="flex items-end gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0F3D34] text-white">
                  <BookOpen className="h-3.5 w-3.5" />
                </div>

                <div className="max-w-[84%] rounded-2xl rounded-tr-sm border border-slate-200 bg-white px-4 py-3">
                  {(badge || msg.studentName) && (
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      {badge && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      )}
                      {msg.studentName && (
                        <span className="text-[11px] font-medium text-slate-500">
                          {msg.studentName}
                        </span>
                      )}
                    </div>
                  )}

                  <p className="whitespace-pre-line text-[14px] font-normal leading-7 text-slate-800">
                    {msg.body}
                  </p>

                  <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] font-medium text-slate-400">
                    <span>{formatMessageTimestamp(msg.createdAt)}</span>
                    {msg.readAt ? (
                      <CheckCheck className="h-4 w-4 text-[#0D7A5F]" aria-label="تمت القراءة" />
                    ) : (
                      <Check className="h-4 w-4 text-slate-400" aria-label="تم الاستلام" />
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </main>

      {/* شريط سفلي هادئ يوضح أنها قناة استقبال فقط (اتجاه واحد) */}
      <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 text-center safe-bottom">
        <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2 text-xs font-medium text-slate-600">
          <Info className="h-4 w-4 shrink-0 text-[#0D7A5F]" />
          <span>هذه القناة لاستقبال إشعارات ورسائل السنتر فقط</span>
        </div>
      </footer>
    </div>
  );
}
