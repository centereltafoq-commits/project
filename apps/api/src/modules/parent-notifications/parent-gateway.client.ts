import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ParentChannelType,
  ParentDeliveryReportResponse,
  ParentMessageCategory,
  ParentNotificationsStoredConfig,
} from './parent-notifications.types';

export interface GatewaySendMessagePayload {
  externalEventKey?: string;
  guardianPhone: string;
  centerStudentId?: string;
  studentName?: string;
  channel: ParentChannelType;
  channelTitle?: string;
  category: ParentMessageCategory;
  body: string;
}

export interface GatewayStudentMonthGroupBreakdown {
  groupName: string;
  subject: string;
  teacherName: string;
  presentCount: number;
  absentCount: number;
  totalSessions: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
}

export interface GatewayStudentMonthAttendanceEntry {
  sessionDate: string;
  startTime?: string;
  groupName: string;
  subject?: string;
  teacherName?: string;
  status: string;
  notes?: string;
}

export interface GatewayStudentMonthPaymentEntry {
  receiptNumber: string;
  paymentDate: string;
  amount: number;
  paymentMethod: string;
  groupName?: string;
  notes?: string;
}

export interface GatewayStudentMonthPayload {
  yearMonth: string;
  presentCount: number;
  absentCount: number;
  totalSessions: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
  groupBreakdown?: GatewayStudentMonthGroupBreakdown[];
  attendanceRecords?: GatewayStudentMonthAttendanceEntry[];
  payments?: GatewayStudentMonthPaymentEntry[];
}

export interface GatewayStudentSnapshotPayload {
  centerStudentId: string;
  guardianPhone: string;
  studentName: string;
  studentCode: string;
  gradeLevel?: string;
  status?: string;
  monthYear?: string;
  monthPresentCount?: number;
  monthAbsentCount?: number;
  monthTotalSessions?: number;
  monthRemainingBalance?: number;
  groups?: Array<{
    groupName: string;
    subject: string;
    teacherName: string;
    scheduleSummary?: string;
  }>;
  monthsHistory?: GatewayStudentMonthPayload[];
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

export function assertSafeGatewayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException('رابط البوابة السحابية غير صالح');
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    throw new BadRequestException('رابط البوابة السحابية غير مسموح به أمنياً');
  }

  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new BadRequestException(
      'يجب أن يبدأ رابط البوابة بـ https:// (أو http://localhost للتجربة المحلية فقط)',
    );
  }

  return trimmed;
}

@Injectable()
export class ParentGatewayClient {
  private assertConfigured(config: ParentNotificationsStoredConfig): {
    url: string;
    apiKey: string;
  } {
    if (!config.gatewayUrl || !config.gatewayApiKey) {
      throw new BadRequestException(
        'يرجى إدخال رابط البوابة السحابية ومفتاح الربط السري أولاً من صفحة «إعدادات النظام»',
      );
    }
    return { url: assertSafeGatewayUrl(config.gatewayUrl), apiKey: config.gatewayApiKey };
  }

  private async request<T>(
    config: ParentNotificationsStoredConfig,
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    const { url, apiKey } = this.assertConfigured(config);
    const response = await fetch(`${url}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Center-Api-Key': apiKey,
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });

    const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
    if (!response.ok) {
      throw new BadRequestException(
        data.error || `تعذّر الاتصال ببوابة أولياء الأمور (HTTP ${response.status})`,
      );
    }
    return data;
  }

  async checkHealth(config: ParentNotificationsStoredConfig) {
    return this.request<{
      ok: boolean;
      centerName: string;
      retentionDays: number;
      studentsCount: number;
      activeMessagesCount: number;
      devicesCount: number;
      fcmConfigured: boolean;
    }>(config, '/api/internal/health');
  }

  async pushConfig(
    config: ParentNotificationsStoredConfig,
    payload: { centerName?: string; retentionDays?: number },
  ) {
    return this.request<{ ok: boolean }>(config, '/api/internal/config', {
      method: 'POST',
      body: payload,
    });
  }

  async syncStudents(
    config: ParentNotificationsStoredConfig,
    students: GatewayStudentSnapshotPayload[],
  ) {
    if (students.length === 0) {
      return { ok: true, syncedCount: 0, skippedInvalidPhoneCount: 0 };
    }
    const CHUNK_SIZE = 150;
    let syncedCount = 0;
    let skippedInvalidPhoneCount = 0;

    for (let i = 0; i < students.length; i += CHUNK_SIZE) {
      const chunk = students.slice(i, i + CHUNK_SIZE);
      const res = await this.request<{
        ok: boolean;
        syncedCount: number;
        skippedInvalidPhoneCount: number;
      }>(config, '/api/internal/sync-students', {
        method: 'POST',
        body: { students: chunk },
        timeoutMs: 20_000,
      });
      syncedCount += Number(res.syncedCount ?? 0);
      skippedInvalidPhoneCount += Number(res.skippedInvalidPhoneCount ?? 0);
    }

    return { ok: true, syncedCount, skippedInvalidPhoneCount };
  }

  async sendMessages(
    config: ParentNotificationsStoredConfig,
    messages: GatewaySendMessagePayload[],
  ) {
    if (messages.length === 0) {
      return {
        ok: true,
        sentCount: 0,
        duplicateSkippedCount: 0,
        invalidPhoneCount: 0,
        retentionDays: config.retentionDays,
      };
    }

    const CHUNK_SIZE = 200;
    let sentCount = 0;
    let duplicateSkippedCount = 0;
    let invalidPhoneCount = 0;
    let retentionDays = config.retentionDays;

    for (let i = 0; i < messages.length; i += CHUNK_SIZE) {
      const chunk = messages.slice(i, i + CHUNK_SIZE);
      const res = await this.request<{
        ok: boolean;
        sentCount: number;
        duplicateSkippedCount: number;
        invalidPhoneCount: number;
        retentionDays: number;
      }>(config, '/api/internal/messages', {
        method: 'POST',
        body: { messages: chunk },
        timeoutMs: 20_000,
      });
      sentCount += Number(res.sentCount ?? 0);
      duplicateSkippedCount += Number(res.duplicateSkippedCount ?? 0);
      invalidPhoneCount += Number(res.invalidPhoneCount ?? 0);
      retentionDays = res.retentionDays ?? retentionDays;
    }

    return {
      ok: true,
      sentCount,
      duplicateSkippedCount,
      invalidPhoneCount,
      retentionDays,
    };
  }

  async getDeliveryReport(
    config: ParentNotificationsStoredConfig,
    query: {
      search?: string;
      status?: string;
      channel?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<ParentDeliveryReportResponse> {
    const qs = new URLSearchParams();
    if (query.search) qs.set('search', query.search);
    if (query.status) qs.set('status', query.status);
    if (query.channel) qs.set('channel', query.channel);
    if (query.page) qs.set('page', String(query.page));
    if (query.limit) qs.set('limit', String(query.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<ParentDeliveryReportResponse>(config, `/api/internal/messages${suffix}`);
  }

  async triggerPurge(config: ParentNotificationsStoredConfig) {
    return this.request<{
      ok: boolean;
      deletedMessagesCount: number;
      deletedDevicesCount: number;
    }>(config, '/api/internal/purge', {
      method: 'POST',
    });
  }
}
