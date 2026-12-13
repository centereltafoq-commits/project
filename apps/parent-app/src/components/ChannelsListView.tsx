import * as React from 'react';
import {
  Bell,
  BookOpen,
  Building2,
  CalendarCheck2,
  RefreshCw,
  Search,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  ParentChannelSummary,
  ParentChildSummary,
} from '../types/parent.types';
import { formatArabicTime } from '../utils/date.util';

interface ChannelsListViewProps {
  centerName: string;
  childrenList: ParentChildSummary[];
  channels: ParentChannelSummary[];
  isLoading: boolean;
  onRefresh: () => void;
  onSelectChannel: (channel: ParentChannelSummary) => void;
}

const FILTER_TABS = [
  { key: 'ALL', label: 'الكل' },
  { key: 'ADMIN', label: 'الإدارة' },
  { key: 'FINANCE', label: 'الحسابات' },
  { key: 'ATTENDANCE', label: 'الحضور' },
  { key: 'GROUP', label: 'المجموعات' },
] as const;

function getChannelVisual(channel: string) {
  switch (channel) {
    case 'FINANCE':
      return {
        icon: Wallet,
        bgClass: 'bg-sky-100 text-sky-700',
        dotClass: 'bg-sky-500',
      };
    case 'ATTENDANCE':
      return {
        icon: CalendarCheck2,
        bgClass: 'bg-amber-100 text-amber-700',
        dotClass: 'bg-amber-500',
      };
    case 'GROUP':
    case 'GROUPS':
      return {
        icon: Users,
        bgClass: 'bg-violet-100 text-violet-700',
        dotClass: 'bg-violet-500',
      };
    default:
      return {
        icon: Building2,
        bgClass: 'bg-[#0F3D34] text-white',
        dotClass: 'bg-[#0D7A5F]',
      };
  }
}

export function ChannelsListView({
  centerName,
  childrenList,
  channels,
  isLoading,
  onRefresh,
  onSelectChannel,
}: ChannelsListViewProps) {
  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<string>('ALL');

  const primaryChild = childrenList[0];
  const totalUnread = channels.reduce((sum, ch) => sum + ch.unreadCount, 0);

  const filteredChannels = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((ch) => {
      if (filter !== 'ALL') {
        const matchesGroup =
          filter === 'GROUP' && (ch.channel === 'GROUP' || ch.channel === 'GROUPS');
        if (!matchesGroup && ch.channel !== filter) return false;
      }
      if (!q) return true;
      return (
        ch.channelTitle.toLowerCase().includes(q) ||
        ch.lastMessageBody.toLowerCase().includes(q) ||
        (ch.studentName || '').toLowerCase().includes(q)
      );
    });
  }, [channels, filter, search]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      {/* الهيدر العلوي بتصميم واضح ومتناسق للموبايل */}
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 safe-top">
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0D7A5F]">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-bold text-[#0F3D34] leading-snug">
                {centerName || 'تواصل السنتر'}
              </h1>
              {primaryChild && (
                <p className="truncate text-xs font-normal text-slate-500">
                  ولي أمر: {primaryChild.studentName}
                  {childrenList.length > 1 ? ` (+${childrenList.length - 1})` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 active:bg-slate-200"
              aria-label="تحديث الرسائل"
            >
              <RefreshCw className={`h-[18px] w-[18px] ${isLoading ? 'animate-spin text-[#0D7A5F]' : ''}`} />
            </button>
            <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-700">
              <Bell className="h-[18px] w-[18px]" />
              {totalUnread > 0 && (
                <span className="absolute top-0.5 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                  {totalUnread}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-baseline justify-between">
          <h2 className="text-[22px] font-bold text-slate-900">المحادثات</h2>
          <span className="text-xs font-medium text-slate-400">إشعارات رسمية</span>
        </div>

        {/* شريط البحث */}
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث في الرسائل أو القنوات..."
            className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pr-10 pl-3.5 text-sm font-normal text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-[#0D7A5F] focus:bg-white"
          />
        </div>

        {/* تبويبات الفلترة بخط سفلي مطابق للتصميم */}
        <div className="mt-3.5 flex items-center gap-5 overflow-x-auto no-scrollbar">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.key;
            const label =
              tab.key === 'ALL' ? `${tab.label} (${channels.length})` : tab.label;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`shrink-0 border-b-2 pb-2.5 text-[13px] transition-colors ${
                  active
                    ? 'border-[#0D7A5F] font-bold text-[#0D7A5F]'
                    : 'border-transparent font-medium text-slate-500 hover:text-slate-700'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </header>

      {/* قائمة المحادثات */}
      <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
        {filteredChannels.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-[#0D7A5F]">
              <Bell className="h-7 w-7" />
            </div>
            <p className="mt-4 text-sm font-bold text-slate-800">
              {isLoading ? 'جاري تحميل الرسائل...' : 'لا توجد رسائل حالياً'}
            </p>
            <p className="mt-1.5 max-w-[260px] text-xs leading-5 text-slate-500">
              ستظهر هنا تلقائياً إشعارات الحضور والغياب وإيصالات السداد وتنبيهات السنتر.
            </p>
          </div>
        ) : (
          filteredChannels.map((ch) => {
            const visual = getChannelVisual(ch.channel);
            const Icon = visual.icon;
            return (
              <button
                key={ch.channel}
                type="button"
                onClick={() => onSelectChannel(ch)}
                className="flex w-full items-start gap-3.5 px-5 py-4 text-right transition-colors hover:bg-slate-50 active:bg-emerald-50/40"
              >
                <div className="relative shrink-0 pt-0.5">
                  <div
                    className={`flex h-12 w-12 items-center justify-center rounded-full ${visual.bgClass}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <span
                    className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${visual.dotClass}`}
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-[14px] font-bold text-slate-900">
                      {ch.channelTitle}
                    </h3>
                    <span className="shrink-0 text-[11px] font-medium text-slate-400">
                      {formatArabicTime(ch.lastMessageAt)}
                    </span>
                  </div>

                  <div className="mt-1 flex items-start justify-between gap-2.5">
                    <p className="line-clamp-2 text-[13px] font-normal leading-5 text-slate-600">
                      {ch.lastMessageBody}
                    </p>
                    {ch.unreadCount > 0 && (
                      <span className="mt-0.5 flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#0D7A5F] px-1.5 text-[11px] font-bold text-white">
                        {ch.unreadCount}
                      </span>
                    )}
                  </div>

                  {ch.studentName && (
                    <span className="mt-2 inline-block rounded-md bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F5132]">
                      الطالب: {ch.studentName}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
