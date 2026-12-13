export interface GatewayEnv {
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN?: string;
  CENTER_API_KEY: string;
  JWT_SECRET: string;
  DEFAULT_RETENTION_DAYS?: string;
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
}

export type ParentChannelType = 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP';

export type ParentMessageCategory =
  | 'PAYMENT_RECEIPT'
  | 'PAYMENT_OVERDUE'
  | 'ABSENCE_ALERT'
  | 'ATTENDANCE_OK'
  | 'ANNOUNCEMENT';
