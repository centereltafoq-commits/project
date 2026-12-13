export type ParentChannelType = 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP';

export type ParentMessageCategory =
  | 'PAYMENT_RECEIPT'
  | 'PAYMENT_OVERDUE'
  | 'ABSENCE_ALERT'
  | 'ATTENDANCE_OK'
  | 'ANNOUNCEMENT';

export interface ParentNotificationsStoredConfig {
  enabled: boolean;
  gatewayUrl: string;
  gatewayApiKey: string;
  tursoDatabaseUrl: string;
  tursoAuthToken: string;
  retentionDays: number;
  autoNotifyAbsence: boolean;
  autoNotifyAttendance: boolean;
  autoNotifyPayment: boolean;
  updatedAt?: string;
}

export interface ParentNotificationsPublicConfig {
  enabled: boolean;
  gatewayUrl: string;
  hasGatewayApiKey: boolean;
  gatewayApiKeyPreview: string;
  tursoDatabaseUrl: string;
  hasTursoAuthToken: boolean;
  tursoAuthTokenPreview: string;
  retentionDays: number;
  autoNotifyAbsence: boolean;
  autoNotifyAttendance: boolean;
  autoNotifyPayment: boolean;
  isConfigured: boolean;
  updatedAt?: string;
}

export interface ParentDeliveryMessageItem {
  id: string;
  guardianPhone: string;
  centerStudentId: string | null;
  studentName: string | null;
  channel: string;
  channelTitle: string;
  category: string;
  body: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  expiresAt: string;
  deliveryStatus: 'READ' | 'DELIVERED' | 'SENT';
}

export interface ParentDeliveryReportResponse {
  data: ParentDeliveryMessageItem[];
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
