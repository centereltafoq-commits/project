/**
 * Normalizes Egyptian & Arab mobile numbers into a canonical lookup key
 * (e.g. "+20 101-234-5678" | "00201012345678" | "201012345678" | "01012345678" -> "01012345678").
 */
export function normalizeGuardianPhone(raw: string): string {
  const digits = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');

  if (!digits) return '';
  if (digits.startsWith('0020') && digits.length === 14) {
    return `0${digits.slice(4)}`;
  }
  if (digits.startsWith('20') && digits.length === 12) {
    return `0${digits.slice(2)}`;
  }
  if (digits.length === 10 && digits.startsWith('1')) {
    return `0${digits}`;
  }
  return digits;
}

export function isValidGuardianPhone(normalized: string): boolean {
  return normalized.length >= 10 && normalized.length <= 15 && /^\d+$/.test(normalized);
}
