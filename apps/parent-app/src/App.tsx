import * as React from 'react';
import { GraduationCap, MessageCircle, User } from 'lucide-react';
import { AccountView } from './components/AccountView';
import { ChannelChatView } from './components/ChannelChatView';
import { ChannelsListView } from './components/ChannelsListView';
import { ChildrenProgressView } from './components/ChildrenProgressView';
import { LoginScreen } from './components/LoginScreen';
import {
  loadStoredSession,
  parentApi,
  saveStoredSession,
} from './services/parent-api.service';
import { initializeParentPush } from './services/push.service';
import type {
  ParentChannelSummary,
  ParentMessageItem,
  ParentSession,
} from './types/parent.types';

type MainTab = 'channels' | 'progress' | 'account';

export function App() {
  const [session, setSession] = React.useState<ParentSession | null>(() => loadStoredSession());
  const [activeTab, setActiveTab] = React.useState<MainTab>('channels');
  const [channels, setChannels] = React.useState<ParentChannelSummary[]>([]);
  const [selectedChannel, setSelectedChannel] = React.useState<ParentChannelSummary | null>(null);
  const [channelMessages, setChannelMessages] = React.useState<ParentMessageItem[]>([]);
  const [isLoadingChannels, setIsLoadingChannels] = React.useState(false);
  const [isLoadingMessages, setIsLoadingMessages] = React.useState(false);
  const [pushStatus, setPushStatus] = React.useState<'GRANTED' | 'DENIED' | 'WEB'>('WEB');

  const handleLogout = React.useCallback(() => {
    saveStoredSession(null);
    setSession(null);
    setChannels([]);
    setSelectedChannel(null);
    setChannelMessages([]);
  }, []);

  const inFlightRefreshRef = React.useRef(false);

  const refreshData = React.useCallback(
    async (options?: { silent?: boolean }) => {
      if (!session?.token || inFlightRefreshRef.current) return;
      inFlightRefreshRef.current = true;
      if (!options?.silent) {
        setIsLoadingChannels(true);
      }
      try {
        const [meRes, chRes] = await Promise.all([
          parentApi.fetchMe(session.token),
          parentApi.fetchChannels(session.token),
        ]);
        const updatedSession: ParentSession = {
          ...session,
          centerName: meRes.centerName || session.centerName,
          children: meRes.children,
        };
        setSession(updatedSession);
        saveStoredSession(updatedSession);
        setChannels(chRes.channels);
      } catch (err) {
        if ((err as Error & { status?: number }).status === 401) {
          handleLogout();
        }
      } finally {
        inFlightRefreshRef.current = false;
        if (!options?.silent) {
          setIsLoadingChannels(false);
        }
      }
    },
    [session?.token, handleLogout],
  );

  React.useEffect(() => {
    if (!session?.token) return;
    void refreshData();
    void initializeParentPush(session.token, () => {
      void refreshData({ silent: true });
    }).then(setPushStatus);

    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void refreshData({ silent: true });
    }, 30_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshData({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session?.token, refreshData]);

  const handleOpenChannel = async (channel: ParentChannelSummary) => {
    if (!session?.token) return;
    setSelectedChannel(channel);
    setIsLoadingMessages(true);
    try {
      const res = await parentApi.fetchChannelMessages(session.token, channel.channel);
      setChannelMessages(res.messages);
      await parentApi.markChannelRead(session.token, channel.channel);
      setChannels((prev) =>
        prev.map((c) => (c.channel === channel.channel ? { ...c, unreadCount: 0 } : c)),
      );
      setChannelMessages((prev) =>
        prev.map((m) => (m.readAt ? m : { ...m, readAt: new Date().toISOString() })),
      );
    } finally {
      setIsLoadingMessages(false);
    }
  };

  if (!session) {
    return (
      <div className="mx-auto flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden bg-white sm:border-x sm:border-slate-200">
        <LoginScreen
          onSuccess={(next) => {
            saveStoredSession(next);
            setSession(next);
          }}
        />
      </div>
    );
  }

  if (selectedChannel) {
    return (
      <div className="mx-auto flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden bg-[#F5F7F6] sm:border-x sm:border-slate-200">
        <ChannelChatView
          channel={selectedChannel}
          childrenList={session.children}
          messages={channelMessages}
          isLoading={isLoadingMessages}
          onBack={() => {
            setSelectedChannel(null);
            void refreshData();
          }}
        />
      </div>
    );
  }

  const totalUnread = channels.reduce((sum, c) => sum + c.unreadCount, 0);

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden bg-white sm:border-x sm:border-slate-200">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'channels' && (
          <ChannelsListView
            centerName={session.centerName}
            childrenList={session.children}
            channels={channels}
            isLoading={isLoadingChannels}
            onRefresh={() => void refreshData()}
            onSelectChannel={(ch) => void handleOpenChannel(ch)}
          />
        )}

        {activeTab === 'progress' && (
          <ChildrenProgressView childrenList={session.children} />
        )}

        {activeTab === 'account' && (
          <AccountView session={session} pushStatus={pushStatus} onLogout={handleLogout} />
        )}
      </div>

      {/* شريط التنقل السفلي الثابت بتصميم أندرويد نظيف */}
      <nav
        aria-label="التنقل الرئيسي"
        className="shrink-0 grid grid-cols-3 border-t border-slate-200 bg-white px-3 pt-2 safe-bottom"
      >
        <button
          type="button"
          onClick={() => setActiveTab('channels')}
          className={`flex flex-col items-center justify-center gap-1 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'channels' ? 'text-[#0D7A5F]' : 'text-slate-500'
          }`}
        >
          <span
            className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
              activeTab === 'channels' ? 'bg-emerald-50 text-[#0D7A5F]' : 'bg-transparent'
            }`}
          >
            <MessageCircle className="h-5 w-5" />
            {totalUnread > 0 && (
              <span className="absolute -top-0.5 left-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#0D7A5F] px-1 text-[10px] font-bold text-white">
                {totalUnread}
              </span>
            )}
          </span>
          <span>الرسائل</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('progress')}
          className={`flex flex-col items-center justify-center gap-1 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'progress' ? 'text-[#0D7A5F]' : 'text-slate-500'
          }`}
        >
          <span
            className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
              activeTab === 'progress' ? 'bg-emerald-50 text-[#0D7A5F]' : 'bg-transparent'
            }`}
          >
            <GraduationCap className="h-5 w-5" />
          </span>
          <span>مستوى أبنائي</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('account')}
          className={`flex flex-col items-center justify-center gap-1 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'account' ? 'text-[#0D7A5F]' : 'text-slate-500'
          }`}
        >
          <span
            className={`flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
              activeTab === 'account' ? 'bg-emerald-50 text-[#0D7A5F]' : 'bg-transparent'
            }`}
          >
            <User className="h-5 w-5" />
          </span>
          <span>حسابي</span>
        </button>
      </nav>
    </div>
  );
}
