export interface WhatsappTemplateVariables {
  studentName?: string | null;
  studentCode?: string | null;
  gradeLevel?: string | null;
  groupName?: string | null;
  subject?: string | null;
  teacherName?: string | null;
  centerName?: string | null;
  date?: string | null;
  amount?: string | number | null;
  receiptNumber?: string | null;
  remainingBalance?: string | number | null;
  yearMonth?: string | null;
}

export interface WhatsappTemplateVariableMeta {
  token: string;
  label: string;
  sampleValue: string;
}

export const WHATSAPP_TEMPLATE_VARIABLES: ReadonlyArray<WhatsappTemplateVariableMeta> = [
  { token: '{اسم_الطالب}', label: 'اسم الطالب', sampleValue: 'أحمد محمد' },
  { token: '{كود_الطالب}', label: 'كود الطالب', sampleValue: 'STU-2026-1001' },
  { token: '{الصف_الدراسي}', label: 'الصف الدراسي', sampleValue: 'الأول الثانوي' },
  { token: '{المجموعة}', label: 'اسم المجموعة', sampleValue: 'مجموعة الفيزياء أ' },
  { token: '{المادة}', label: 'المادة', sampleValue: 'الفيزياء' },
  { token: '{المدرس}', label: 'المدرس', sampleValue: 'أ. كريم' },
  { token: '{اسم_السنتر}', label: 'اسم السنتر', sampleValue: 'سنتر التفوق التعليمي' },
  { token: '{التاريخ}', label: 'التاريخ', sampleValue: '2026-11-20' },
  { token: '{المبلغ}', label: 'المبلغ', sampleValue: '200' },
  { token: '{رقم_الإيصال}', label: 'رقم الإيصال', sampleValue: 'RCP-202612-001' },
  { token: '{المتبقي}', label: 'المتبقي', sampleValue: '50' },
  { token: '{الشهر}', label: 'الشهر', sampleValue: '2026-12' },
];

export const DYNAMIC_PERSONALIZATION_TOKENS: ReadonlyArray<string> = [
  '{اسم_الطالب}',
  '{كود_الطالب}',
  '{المجموعة}',
  '{التاريخ}',
  '{المبلغ}',
  '{رقم_الإيصال}',
  '{المتبقي}',
  '{الشهر}',
];

export interface NormalizedPhoneResult {
  valid: boolean;
  normalized: string;
  display: string;
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function normalizeNumerals(input: string): string {
  return input
    .replace(/[٠-٩]/g, (ch) => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(EASTERN_INDIC_DIGITS.indexOf(ch)));
}

/**
 * Normalizes Egyptian and international phone numbers to digits-only international format (e.g. 201012345678).
 */
export function normalizeWhatsAppPhone(
  raw: string | null | undefined,
  defaultCountryCode = '20',
): NormalizedPhoneResult {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, normalized: '', display: '' };
  }

  const normalizedChars = normalizeNumerals(raw).trim();
  const hasPlusPrefix = normalizedChars.startsWith('+');
  const hasDoubleZeroPrefix = normalizedChars.startsWith('00');
  let digits = normalizedChars.replace(/\D/g, '');

  if (!digits) {
    return { valid: false, normalized: '', display: '' };
  }

  if (hasDoubleZeroPrefix) {
    digits = digits.slice(2);
  } else if (!hasPlusPrefix) {
    if (digits.startsWith('01') && digits.length === 11) {
      digits = `${defaultCountryCode}${digits.slice(1)}`;
    } else if (/^1[0125]\d{8}$/.test(digits)) {
      digits = `${defaultCountryCode}${digits}`;
    } else if (digits.startsWith('0') && !digits.startsWith(defaultCountryCode)) {
      digits = `${defaultCountryCode}${digits.replace(/^0+/, '')}`;
    }
  }

  // Handle accidental '+20010...' -> '2010...'
  if (
    digits.startsWith(`${defaultCountryCode}01`) &&
    digits.length === defaultCountryCode.length + 11
  ) {
    digits = `${defaultCountryCode}${digits.slice(defaultCountryCode.length + 1)}`;
  }

  if (digits.length < 10 || digits.length > 15) {
    return { valid: false, normalized: '', display: '' };
  }

  return {
    valid: true,
    normalized: digits,
    display: `+${digits}`,
  };
}

/**
 * Expands natural spintax segments like `{السلام عليكم|أهلاً بحضرتك}` without touching
 * single template variable tokens such as `{اسم_الطالب}`.
 */
export function expandSpintax(text: string, rng: () => number = Math.random): string {
  if (!text) return '';
  let result = text;
  // Support non-nested `{optionA|optionB|optionC}` blocks safely
  result = result.replace(/\{([^{}]+\|[^{}]+)\}/g, (_match, group: string) => {
    const options = group
      .split('|')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (options.length === 0) return '';
    const rawIdx = Math.floor(rng() * options.length);
    const safeIdx = Math.max(0, Math.min(options.length - 1, rawIdx));
    return options[safeIdx]!;
  });
  return result;
}

/**
 * Returns true if the template contains at least one recipient-specific or dynamic token
 * or a natural spintax group to avoid sending byte-identical bulk messages.
 */
export function hasDynamicVariable(template: string): boolean {
  if (!template) return false;
  return DYNAMIC_PERSONALIZATION_TOKENS.some((token) => template.includes(token));
}

function formatNumericValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(Math.round(value * 100) / 100) : '';
  }
  return value.trim();
}

/**
 * Replaces template tokens accurately with recipient/group context while preserving line breaks cleanly.
 * Pass `options.expandSpintax = true` when finalizing an outgoing message; keep `false` for deterministic previews.
 */
export function renderWhatsAppTemplate(
  template: string,
  vars: WhatsappTemplateVariables,
  options?: { expandSpintax?: boolean; rng?: () => number },
): string {
  if (!template) return '';

  const replacements: Record<string, string> = {
    '{اسم_الطالب}': vars.studentName?.trim() || '',
    '{كود_الطالب}': vars.studentCode?.trim() || '',
    '{الصف_الدراسي}': vars.gradeLevel?.trim() || '',
    '{المجموعة}': vars.groupName?.trim() || '',
    '{المادة}': vars.subject?.trim() || '',
    '{المدرس}': vars.teacherName?.trim() || '',
    '{اسم_السنتر}': vars.centerName?.trim() || '',
    '{التاريخ}': vars.date?.trim() || new Date().toISOString().slice(0, 10),
    '{المبلغ}': formatNumericValue(vars.amount),
    '{رقم_الإيصال}': vars.receiptNumber?.trim() || '',
    '{المتبقي}': formatNumericValue(vars.remainingBalance),
    '{الشهر}': vars.yearMonth?.trim() || '',
  };

  let result = options?.expandSpintax ? expandSpintax(template, options.rng) : template;
  for (const [token, value] of Object.entries(replacements)) {
    result = result.split(token).join(value);
  }

  return result
    .split('\n')
    .map((line) =>
      line
        .replace(/\(\s*\)/g, '')
        .replace(/-\s*(?=$|[،.])/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trimEnd(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
