export function formatArabicTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return date.toLocaleTimeString('ar-EG', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) return 'أمس';

  return date.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
}

export function formatMessageTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('ar-EG', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatCurrencyEgp(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} ج.م`;
}

const ARABIC_MONTHS: Record<string, string> = {
  '01': 'يناير',
  '02': 'فبراير',
  '03': 'مارس',
  '04': 'أبريل',
  '05': 'مايو',
  '06': 'يونيو',
  '07': 'يوليو',
  '08': 'أغسطس',
  '09': 'سبتمبر',
  '10': 'أكتوبر',
  '11': 'نوفمبر',
  '12': 'ديسمبر',
};

export function formatArabicMonthName(yearMonth: string, includeYear = false): string {
  const [year, month] = String(yearMonth || '').split('-');
  const name = ARABIC_MONTHS[month ?? ''] || yearMonth;
  return includeYear && year ? `${name} ${year}` : name;
}

export function formatArabicSessionDate(isoDate: string): string {
  const [y, m, d] = String(isoDate || '').split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString('ar-EG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export function formatPaymentMethodAr(method: string): string {
  switch (String(method || '').toUpperCase()) {
    case 'CASH':
      return 'نقدي (كاش)';
    case 'VODAFONE_CASH':
      return 'فودافون كاش';
    case 'INSTAPAY':
      return 'إنستاباي';
    case 'BANK_TRANSFER':
      return 'تحويل بنكي';
    case 'CARD':
      return 'بطاقة بنكية';
    default:
      return method || 'نقدي';
  }
}
