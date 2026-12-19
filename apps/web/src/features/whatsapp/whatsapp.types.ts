export type WhatsappTemplateCategory =
  | 'SUBSCRIPTION'
  | 'ABSENCE'
  | 'ATTENDANCE'
  | 'SCHEDULE'
  | 'GENERAL';

export const WHATSAPP_CATEGORY_LABELS: Record<WhatsappTemplateCategory, string> = {
  SUBSCRIPTION: 'الاشتراكات والمصروفات',
  ABSENCE: 'تنبيهات الغياب',
  ATTENDANCE: 'تأكيد الحضور',
  SCHEDULE: 'المواعيد والحصص',
  GENERAL: 'رسائل عامة',
};

export const WHATSAPP_CATEGORY_OPTIONS: Array<{
  value: WhatsappTemplateCategory;
  label: string;
}> = (Object.keys(WHATSAPP_CATEGORY_LABELS) as WhatsappTemplateCategory[]).map((key) => ({
  value: key,
  label: WHATSAPP_CATEGORY_LABELS[key],
}));

export interface WhatsappTemplateItem {
  id: string;
  title: string;
  category: WhatsappTemplateCategory;
  content: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWhatsappTemplatePayload {
  title: string;
  category?: WhatsappTemplateCategory;
  content: string;
  isDefault?: boolean;
}

export interface UpdateWhatsappTemplatePayload {
  title?: string;
  category?: WhatsappTemplateCategory;
  content?: string;
  isDefault?: boolean;
}

export type WhatsappMessageMode = 'template' | 'one-time';
export type WhatsappTargetMode = 'single' | 'group';
export type WhatsappPhonePreference = 'guardian' | 'student' | 'auto';
export type WhatsappProviderType = 'MANUAL_WEB' | 'BAILEYS';
export type WhatsappConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'QR_READY'
  | 'CONNECTED'
  | 'PAUSED_RISK';

export type WhatsappMessageCategory =
  | 'PAYMENT'
  | 'ABSENCE'
  | 'SCHEDULE'
  | 'OVERDUE'
  | 'ATTENDANCE'
  | 'GENERAL'
  | 'TEST';

export type WhatsappMessageStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'SENT'
  | 'FAILED'
  | 'CANCELLED'
  | 'SKIPPED_OPT_OUT'
  | 'SKIPPED_INVALID_PHONE'
  | 'SKIPPED_DUPLICATE';

export const WHATSAPP_MESSAGE_CATEGORY_LABELS: Record<WhatsappMessageCategory, string> = {
  PAYMENT: 'إيصال سداد',
  ABSENCE: 'تنبيه غياب',
  SCHEDULE: 'موعد حصة',
  OVERDUE: 'تذكير متأخرات',
  ATTENDANCE: 'تأكيد حضور',
  GENERAL: 'رسالة عامة',
  TEST: 'رسالة اختبار',
};

export const WHATSAPP_MESSAGE_STATUS_LABELS: Record<WhatsappMessageStatus, string> = {
  QUEUED: 'بالانتظار',
  PROCESSING: 'جاري الإرسال',
  SENT: 'تم الإرسال',
  FAILED: 'فشل',
  CANCELLED: 'ملغاة',
  SKIPPED_OPT_OUT: 'تخطي (أوقف الاستلام)',
  SKIPPED_INVALID_PHONE: 'تخطي (لا يوجد واتساب)',
  SKIPPED_DUPLICATE: 'تخطي (مكرر)',
};

export interface WhatsappSettingsData {
  id: string;
  provider: WhatsappProviderType;
  enabled: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  connectedPhone: string | null;
  connectedFirstAt: string | null;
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
  updatedAt: string;
}

export interface WhatsappConnectionStatus {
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

export interface WhatsappMessageRow {
  id: string;
  studentId: string | null;
  groupId: string | null;
  recipientPhone: string;
  recipientName: string | null;
  category: WhatsappMessageCategory;
  priority: number;
  body: string;
  status: WhatsappMessageStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  sentAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface WhatsappOptOutItem {
  phone: string;
  studentId: string | null;
  reason: string;
  sourceMessage: string | null;
  createdAt: string;
}

export interface BatchEnqueueSummary {
  queuedCount: number;
  skippedInvalidPhone: number;
  skippedOptOut: number;
  skippedDuplicate: number;
  skippedCooldown: number;
  identicalBodyWarning: boolean;
  estimatedMinMinutes: number;
  estimatedMaxMinutes: number;
}
