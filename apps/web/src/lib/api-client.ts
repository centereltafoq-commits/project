import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const ACCESS_TOKEN_STORAGE_KEY = 'edu_access_token';

function readStoredAccessToken(): string | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
  }
  return null;
}

let accessTokenMemory: string | null = readStoredAccessToken();

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === ACCESS_TOKEN_STORAGE_KEY) {
      accessTokenMemory = event.newValue;
    }
  });
}

export function setAccessToken(token: string | null): void {
  accessTokenMemory = token;
  if (typeof window !== 'undefined' && window.localStorage) {
    if (token) {
      window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    }
  }
}

export function getAccessToken(): string | null {
  return accessTokenMemory ?? readStoredAccessToken();
}

export const apiClient = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getAccessToken();
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

apiClient.interceptors.response.use(
  (res) => res,
  async (error: AxiosError<{ message?: string }>) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes('/auth/login') &&
      !original.url?.includes('/auth/refresh') &&
      !original.url?.includes('/settings/reset-academic-year') &&
      !original.url?.includes('/backups/restore')
    ) {
      original._retry = true;

      // If another tab already refreshed the access token, reuse it instead of triggering a duplicate refresh
      const sentAuthHeader =
        typeof original.headers?.Authorization === 'string'
          ? original.headers.Authorization
          : undefined;
      const latestStoredToken = readStoredAccessToken();
      if (latestStoredToken && sentAuthHeader !== `Bearer ${latestStoredToken}`) {
        accessTokenMemory = latestStoredToken;
        if (original.headers) {
          original.headers.Authorization = `Bearer ${latestStoredToken}`;
        }
        return apiClient(original);
      }

      if (!refreshPromise) {
        refreshPromise = axios
          .post<{ accessToken: string }>('/api/auth/refresh', {}, { withCredentials: true })
          .then((res) => {
            setAccessToken(res.data.accessToken);
            return res.data.accessToken;
          })
          .catch((refreshErr: unknown) => {
            const refreshStatus = axios.isAxiosError(refreshErr)
              ? refreshErr.response?.status
              : undefined;
            // Only force logout when the server explicitly rejects the session (401/403),
            // never on transient network errors, server restarts, or 429 rate-limits.
            if (refreshStatus === 401 || refreshStatus === 403) {
              setAccessToken(null);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('edu:auth-expired'));
              }
            }
            return null;
          })
          .finally(() => {
            refreshPromise = null;
          });
      }
      const newToken = await refreshPromise;
      if (newToken && original.headers) {
        original.headers.Authorization = `Bearer ${newToken}`;
        return apiClient(original);
      }
    }
    return Promise.reject(error);
  },
);

export function extractErrorMessage(
  err: unknown,
  fallback = 'حدث خطأ غير متوقع، يرجى المحاولة مرة أخرى',
): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) {
      return 'تعذر الاتصال بالخادم، يرجى التأكد من تشغيل الخادم واتصالك بالشبكة';
    }
    const status = err.response.status;
    const msg = err.response.data?.message;
    if (Array.isArray(msg) && msg[0]) return String(msg[0]);
    if (typeof msg === 'string' && msg.trim().length > 0) {
      if (status === 429 || /throttler|too many requests/i.test(msg)) {
        return 'تم تجاوز الحد المسموح من المحاولات، يرجى الانتظار دقيقة ثم المحاولة مرة أخرى';
      }
      return msg;
    }
    if (status === 429) {
      return 'تم تجاوز الحد المسموح من المحاولات، يرجى الانتظار دقيقة ثم المحاولة مرة أخرى';
    }
    if (status === 401) {
      return 'بيانات الدخول غير صحيحة أو انتهت صلاحية الجلسة';
    }
    if (status === 403) {
      return 'ليس لديك صلاحية لتنفيذ هذا الإجراء';
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export interface ScheduleConflictInfo {
  message: string;
  conflictType?: string;
  conflictingGroupId?: string;
  conflictingGroupName?: string;
  conflictingClassroomId?: string | null;
  conflictingClassroomName?: string | null;
}

export function extractScheduleConflict(err: unknown): ScheduleConflictInfo | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return null;
  const data = err.response.data as Record<string, unknown> | undefined;
  if (!data || typeof data.conflictingGroupId !== 'string' || !data.conflictingGroupId) {
    return null;
  }
  return {
    message: typeof data.message === 'string' ? data.message : extractErrorMessage(err),
    conflictType: typeof data.conflictType === 'string' ? data.conflictType : undefined,
    conflictingGroupId: data.conflictingGroupId,
    conflictingGroupName:
      typeof data.conflictingGroupName === 'string' ? data.conflictingGroupName : undefined,
    conflictingClassroomId:
      typeof data.conflictingClassroomId === 'string' ? data.conflictingClassroomId : null,
    conflictingClassroomName:
      typeof data.conflictingClassroomName === 'string' ? data.conflictingClassroomName : null,
  };
}

