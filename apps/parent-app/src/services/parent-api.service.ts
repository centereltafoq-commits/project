import type {
  ParentChannelSummary,
  ParentChildSummary,
  ParentMessageItem,
  ParentSession,
} from '../types/parent.types';

const SESSION_KEY = 'edu_parent_session_v1';
const GATEWAY_URL_KEY = 'edu_parent_gateway_url_v1';

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
      ? localStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors in restricted webviews
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors in restricted webviews
  }
}

export function isSafeGatewayOverride(url: string): boolean {
  try {
    const parsed = new URL(url);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocal);
  } catch {
    return false;
  }
}

export function canOverrideGatewayUrl(): boolean {
  const bakedUrl = (import.meta.env.VITE_PARENT_GATEWAY_URL as string | undefined)?.trim();
  return Boolean(import.meta.env.DEV || !bakedUrl);
}

export function getGatewayBaseUrl(): string {
  const bakedUrl = (import.meta.env.VITE_PARENT_GATEWAY_URL as string | undefined)?.trim();
  const override = canOverrideGatewayUrl() ? safeStorageGet(GATEWAY_URL_KEY)?.trim() : '';
  const validOverride = override && isSafeGatewayOverride(override) ? override : '';
  return (validOverride || bakedUrl || 'http://localhost:8787').replace(/\/+$/, '');
}

export function setGatewayBaseUrl(url: string): void {
  if (!canOverrideGatewayUrl()) return;
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    safeStorageRemove(GATEWAY_URL_KEY);
  } else if (isSafeGatewayOverride(clean)) {
    safeStorageSet(GATEWAY_URL_KEY, clean);
  }
}

export function loadStoredSession(): ParentSession | null {
  try {
    const raw = safeStorageGet(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ParentSession;
    return parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: ParentSession | null): void {
  if (!session) {
    safeStorageRemove(SESSION_KEY);
    return;
  }
  safeStorageSet(SESSION_KEY, JSON.stringify(session));
}

async function requestJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const baseUrl = getGatewayBaseUrl();
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    const err = new Error(data.error || 'تعذّر الاتصال بالخادم، يرجى المحاولة مجدداً');
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return data;
}

export const parentApi = {
  async loginByPhone(phone: string): Promise<ParentSession> {
    return requestJson<ParentSession>('/api/auth/phone-login', {
      method: 'POST',
      body: { phone },
    });
  },

  async fetchMe(token: string): Promise<{
    guardianPhone: string;
    centerName: string;
    children: ParentChildSummary[];
    totalUnread: number;
  }> {
    return requestJson('/api/parent/me', { token });
  },

  async fetchChannels(token: string): Promise<{ channels: ParentChannelSummary[] }> {
    return requestJson('/api/parent/channels', { token });
  },

  async fetchChannelMessages(
    token: string,
    channel: string,
  ): Promise<{ channel: string; messages: ParentMessageItem[] }> {
    return requestJson(`/api/parent/channels/${encodeURIComponent(channel)}/messages`, { token });
  },

  async markChannelRead(token: string, channel: string): Promise<{ updatedCount: number }> {
    return requestJson('/api/parent/messages/mark-read', {
      method: 'POST',
      token,
      body: { channel },
    });
  },

  async registerPushToken(token: string, fcmToken: string, deviceModel?: string): Promise<void> {
    await requestJson('/api/parent/devices', {
      method: 'POST',
      token,
      body: { fcmToken, deviceModel },
    });
  },
};
