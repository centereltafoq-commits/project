import { PaginatedResult } from '@edu-center/shared';
import { apiClient } from '@/lib/api-client';
import {
  BatchEnqueueSummary,
  CreateWhatsappTemplatePayload,
  UpdateWhatsappTemplatePayload,
  WhatsappConnectionStatus,
  WhatsappMessageCategory,
  WhatsappMessageRow,
  WhatsappMessageStatus,
  WhatsappOptOutItem,
  WhatsappSettingsData,
  WhatsappTemplateItem,
} from './whatsapp.types';

export const whatsappTemplatesApi = {
  list: async (): Promise<WhatsappTemplateItem[]> => {
    const { data } = await apiClient.get<WhatsappTemplateItem[]>('/whatsapp/templates');
    return Array.isArray(data) ? data : [];
  },

  create: async (payload: CreateWhatsappTemplatePayload): Promise<WhatsappTemplateItem> => {
    const { data } = await apiClient.post<WhatsappTemplateItem>('/whatsapp/templates', payload);
    return data;
  },

  update: async (
    id: string,
    payload: UpdateWhatsappTemplatePayload,
  ): Promise<WhatsappTemplateItem> => {
    const { data } = await apiClient.patch<WhatsappTemplateItem>(
      `/whatsapp/templates/${id}`,
      payload,
    );
    return data;
  },

  remove: async (id: string): Promise<{ success: boolean; id: string }> => {
    const { data } = await apiClient.delete<{ success: boolean; id: string }>(
      `/whatsapp/templates/${id}`,
    );
    return data;
  },

  resetDefaults: async (): Promise<WhatsappTemplateItem[]> => {
    const { data } = await apiClient.post<WhatsappTemplateItem[]>(
      '/whatsapp/templates/reset-defaults',
    );
    return Array.isArray(data) ? data : [];
  },
};

export const whatsappAutomationApi = {
  getSettings: async (): Promise<WhatsappSettingsData> => {
    const { data } = await apiClient.get<WhatsappSettingsData>('/whatsapp/settings');
    return data;
  },

  updateSettings: async (
    payload: Partial<WhatsappSettingsData>,
  ): Promise<WhatsappSettingsData> => {
    const { data } = await apiClient.put<WhatsappSettingsData>('/whatsapp/settings', payload);
    return data;
  },

  getConnectionStatus: async (): Promise<WhatsappConnectionStatus> => {
    const { data } = await apiClient.get<WhatsappConnectionStatus>(
      '/whatsapp/connection/status',
    );
    return data;
  },

  connect: async () => (await apiClient.post('/whatsapp/connection/connect')).data,
  disconnect: async () => (await apiClient.post('/whatsapp/connection/disconnect')).data,
  logout: async () => (await apiClient.post('/whatsapp/connection/logout')).data,
  pause: async (reason?: string) =>
    (await apiClient.post('/whatsapp/connection/pause', { reason })).data,
  resume: async () => (await apiClient.post('/whatsapp/connection/resume')).data,
  testSend: async (phone: string, message?: string) =>
    (await apiClient.post('/whatsapp/connection/test-send', { phone, message })).data,

  listMessages: async (params: {
    page?: number;
    limit?: number;
    status?: WhatsappMessageStatus | '';
    category?: WhatsappMessageCategory | '';
    search?: string;
  }): Promise<PaginatedResult<WhatsappMessageRow>> => {
    const { data } = await apiClient.get<PaginatedResult<WhatsappMessageRow>>(
      '/whatsapp/messages',
      {
        params: {
          page: params.page ?? 1,
          limit: params.limit ?? 20,
          status: params.status || undefined,
          category: params.category || undefined,
          search: params.search || undefined,
        },
      },
    );
    return data;
  },

  enqueueSingle: async (payload: {
    phone: string;
    recipientName?: string;
    studentId?: string;
    groupId?: string;
    category?: WhatsappMessageCategory;
    message: string;
  }) => (await apiClient.post('/whatsapp/messages/enqueue-single', payload)).data,

  enqueueBatch: async (payload: {
    groupId?: string;
    category?: WhatsappMessageCategory;
    recipients: Array<{
      phone: string;
      recipientName?: string;
      studentId?: string;
      message: string;
    }>;
  }): Promise<BatchEnqueueSummary> =>
    (await apiClient.post<BatchEnqueueSummary>('/whatsapp/messages/enqueue-batch', payload)).data,

  enqueueOverdue: async (payload: {
    yearMonth: string;
    groupId?: string;
    studentIds?: string[];
    customTemplate?: string;
  }): Promise<BatchEnqueueSummary> =>
    (await apiClient.post<BatchEnqueueSummary>('/whatsapp/messages/enqueue-overdue', payload))
      .data,

  retryMessage: async (id: string) =>
    (await apiClient.post(`/whatsapp/messages/${id}/retry`)).data,

  cancelMessage: async (id: string) =>
    (await apiClient.post(`/whatsapp/messages/${id}/cancel`)).data,

  listOptOuts: async (): Promise<WhatsappOptOutItem[]> => {
    const { data } = await apiClient.get<WhatsappOptOutItem[]>('/whatsapp/messages/opt-outs');
    return Array.isArray(data) ? data : [];
  },

  addOptOut: async (payload: { phone: string; reason?: string }) =>
    (await apiClient.post('/whatsapp/messages/opt-outs', payload)).data,

  removeOptOut: async (phone: string) =>
    (await apiClient.delete(`/whatsapp/messages/opt-outs/${encodeURIComponent(phone)}`)).data,
};
