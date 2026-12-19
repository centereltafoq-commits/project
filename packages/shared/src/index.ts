export * from './constants/pagination.constants';
export * from './constants/permissions.constants';
export * from './enums/domain.enums';
export * from './utils/whatsapp.util';

/**
 * Advances a `YYYY-MM` year-month string by one calendar month.
 */
export function getNextYearMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

