const PAYMENT_METHOD_AR_MAP: Record<string, string> = {
  CASH: 'نقدي',
  VODAFONE_CASH: 'فودافون كاش',
  INSTAPAY: 'إنستا باي',
  BANK_TRANSFER: 'تحويل بنكي',
  CARD: 'بطاقة بنكية',
  WALLET: 'محفظة إلكترونية',
  OTHER: 'أخرى',
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizePrintUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/') ||
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)
  ) {
    return escapeHtml(trimmed);
  }
  return '';
}

export function formatPaymentMethodAr(method: unknown): string {
  if (method === null || method === undefined || method === '') return 'نقدي';
  const raw = String(method).trim();
  return PAYMENT_METHOD_AR_MAP[raw.toUpperCase()] ?? raw;
}
