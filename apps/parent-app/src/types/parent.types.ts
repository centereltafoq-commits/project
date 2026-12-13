export type ParentChannelKey = 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP';

export type ParentMessageCategory =
  | 'PAYMENT_RECEIPT'
  | 'PAYMENT_OVERDUE'
  | 'ABSENCE_ALERT'
  | 'ATTENDANCE_OK'
  | 'ANNOUNCEMENT';

export interface ParentChildGroup {
  groupName: string;
  subject: string;
  teacherName: string;
  scheduleSummary?: string;
}

export interface ParentChildMonthGroupBreakdown {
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

export interface ParentChildMonthAttendanceEntry {
  sessionDate: string;
  startTime?: string;
  groupName: string;
  subject?: string;
  teacherName?: string;
  status: 'PRESENT' | 'ABSENT' | 'EXCUSED' | string;
  notes?: string;
}

export interface ParentChildMonthPaymentEntry {
  receiptNumber: string;
  paymentDate: string;
  amount: number;
  paymentMethod: string;
  groupName?: string;
  notes?: string;
}

export interface ParentChildMonthSummary {
  yearMonth: string;
  presentCount: number;
  absentCount: number;
  totalSessions: number;
  attendanceRate: number;
  totalDue: number;
  totalPaid: number;
  remaining: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'EXEMPT';
  groupBreakdown?: ParentChildMonthGroupBreakdown[];
  attendanceRecords?: ParentChildMonthAttendanceEntry[];
  payments?: ParentChildMonthPaymentEntry[];
}

export interface ParentChildSummary {
  centerStudentId: string;
  studentName: string;
  studentCode: string;
  gradeLevel: string;
  status: string;
  monthYear: string;
  monthPresentCount: number;
  monthAbsentCount: number;
  monthTotalSessions: number;
  attendanceRate: number;
  monthRemainingBalance: number;
  groups: ParentChildGroup[];
  monthsHistory?: ParentChildMonthSummary[];
  syncedAt: string;
}

export interface ParentChannelSummary {
  channel: ParentChannelKey | string;
  channelTitle: string;
  lastMessageId: string;
  lastMessageBody: string;
  lastMessageCategory: ParentMessageCategory | string;
  lastMessageAt: string;
  studentName: string | null;
  unreadCount: number;
  totalCount: number;
}

export interface ParentMessageItem {
  id: string;
  channel: string;
  channelTitle: string;
  centerStudentId: string | null;
  studentName: string | null;
  category: ParentMessageCategory | string;
  body: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface ParentSession {
  token: string;
  guardianPhone: string;
  centerName: string;
  children: ParentChildSummary[];
}
