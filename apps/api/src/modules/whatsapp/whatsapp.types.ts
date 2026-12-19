export const WHATSAPP_PROVIDERS = ['MANUAL_WEB', 'BAILEYS'] as const;
export type WhatsappProviderType = (typeof WHATSAPP_PROVIDERS)[number];

export const WHATSAPP_CONNECTION_STATES = [
  'DISCONNECTED',
  'CONNECTING',
  'QR_READY',
  'CONNECTED',
  'PAUSED_RISK',
] as const;
export type WhatsappConnectionState = (typeof WHATSAPP_CONNECTION_STATES)[number];

export const WHATSAPP_MESSAGE_CATEGORIES = [
  'PAYMENT',
  'ABSENCE',
  'SCHEDULE',
  'OVERDUE',
  'ATTENDANCE',
  'GENERAL',
  'TEST',
] as const;
export type WhatsappMessageCategory = (typeof WHATSAPP_MESSAGE_CATEGORIES)[number];

export const WHATSAPP_MESSAGE_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'FAILED',
  'CANCELLED',
  'SKIPPED_OPT_OUT',
  'SKIPPED_INVALID_PHONE',
  'SKIPPED_DUPLICATE',
] as const;
export type WhatsappMessageStatus = (typeof WHATSAPP_MESSAGE_STATUSES)[number];

export const WHATSAPP_PHONE_PREFERENCES = ['guardian', 'student', 'auto'] as const;
export type WhatsappPhonePreference = (typeof WHATSAPP_PHONE_PREFERENCES)[number];

export const WHATSAPP_CATEGORY_PRIORITY: Record<WhatsappMessageCategory, number> = {
  TEST: 1,
  PAYMENT: 2,
  ABSENCE: 4,
  SCHEDULE: 4,
  OVERDUE: 6,
  ATTENDANCE: 8,
  GENERAL: 10,
};

export interface WhatsappSettingsModel {
  id: string;
  provider: WhatsappProviderType;
  enabled: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  connectedPhone: string | null;
  connectedFirstAt: Date | null;
  warmupEnabled: boolean;
  dailyLimit: number;
  hourlyLimit: number;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchCooldownMinSec: number;
  batchCooldownMaxSec: number;
  allowedStartHour: number;
  allowedEndHour: number;
  timezone: string;
  typingSimulationEnabled: boolean;
  categoryCooldownMinutes: number;
  overdueCooldownHours: number;
  recipientPhonePreference: WhatsappPhonePreference;
  autoNotifyAbsence: boolean;
  autoNotifyAttendance: boolean;
  autoNotifyPayment: boolean;
  autoNotifyScheduleChange: boolean;
  autoOverdueEnabled: boolean;
  autoOverdueTime: string;
  allowOperatorOverride: boolean;
  retentionDays: number;
  consecutiveFailures: number;
  updatedAt: Date;
}

export interface WhatsappConnectionStatusSnapshot {
  provider: WhatsappProviderType;
  state: WhatsappConnectionState;
  qr: string | null;
  connectedPhone: string | null;
  lastError: string | null;
  isPaused: boolean;
  pauseReason: string | null;
  enabled: boolean;
  effectiveDailyLimit: number;
  effectiveHourlyLimit: number;
  warmupStageDays: number | null;
  sentToday: number;
  sentThisHour: number;
  queuedCount: number;
  withinAllowedWindow: boolean;
  nextWindowStart: string | null;
}

export interface EnqueueWhatsappMessageInput {
  externalEventKey?: string | null;
  studentId?: string | null;
  groupId?: string | null;
  recipientPhone: string;
  recipientName?: string | null;
  category: WhatsappMessageCategory;
  body: string;
  priority?: number;
  bypassCooldown?: boolean;
  createdByUserId?: string | null;
  maxAttempts?: number;
}

export interface SidecarSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  code?: number | string;
  isRiskError?: boolean;
}

export interface SidecarNumberCheckResult {
  exists: boolean;
  jid?: string | null;
  error?: string;
  isRiskError?: boolean;
}
