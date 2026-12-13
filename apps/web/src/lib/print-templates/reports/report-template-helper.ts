import { formatCurrency } from '@/lib/formatters';
import { escapeHtml, sanitizePrintUrl } from '../html-escape.util';
import { ReportPrintContext } from './report-print-types';

export function renderHeaderBanner(
  ctx: ReportPrintContext,
  options?: { customSubtitle?: string; docCode?: string },
): string {
  const centerName = escapeHtml(ctx.settings.centerName || 'سنتر النخبة التعليمي');
  const safeLogoUrl = sanitizePrintUrl(ctx.settings.logoUrl);
  const logo = safeLogoUrl
    ? `<img src="${safeLogoUrl}" alt="${centerName}" class="center-logo" />`
    : '';
  const now = new Date();
  const printDate = escapeHtml(
    `${now.toLocaleDateString('ar-EG')} - ${now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
  );
  const subtitle = escapeHtml(
    options?.customSubtitle ||
      ctx.settings.centerSubtitle ||
      'نظام الإدارة الأكاديمي والمحاسبي المتكامل',
  );
  const academicYear = ctx.settings.academicYear
    ? ` • العام الدراسي: ${escapeHtml(ctx.settings.academicYear)}`
    : '';
  const phone = ctx.settings.phone ? ` • هاتف: ${escapeHtml(ctx.settings.phone)}` : '';

  return `
    <div class="header-banner">
      <div class="header-right">
        ${logo}
        <div>
          <h1 class="center-title">${centerName}</h1>
          <p class="center-subtitle">
            ${subtitle}${academicYear}${phone}
          </p>
        </div>
      </div>

      <div class="meta-box">
        <div style="font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 2px;">
          ${escapeHtml(ctx.title)}
        </div>
        ${ctx.yearMonth ? `<div>الشهر المالي / الأكاديمي: <strong>${escapeHtml(ctx.yearMonth)}</strong></div>` : ''}
        ${ctx.filterSummary ? `<div>معايير التصفية: <strong>${escapeHtml(ctx.filterSummary)}</strong></div>` : ''}
        <div>تاريخ ووقت الطباعة: <strong>${printDate}</strong></div>
        ${options?.docCode ? `<div>كود المستند: <strong style="font-family: monospace;">${escapeHtml(options.docCode)}</strong></div>` : ''}
      </div>
    </div>
  `;
}

export function renderKpisGrid(ctx: ReportPrintContext): string {
  if (!ctx.summary || ctx.summary.length === 0) return '';
  const currencySymbol = ctx.settings.currencySymbol || 'ج.م';

  const cardsHtml = ctx.summary
    .map((kpi) => {
      let displayVal: string | number = kpi.value;
      if (kpi.format === 'currency') {
        displayVal = formatCurrency(kpi.value, currencySymbol);
      } else if (kpi.format === 'percent') {
        displayVal = `${kpi.value}%`;
      }
      return `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(kpi.label)}</div>
          <div class="kpi-val">${escapeHtml(displayVal)}</div>
        </div>
      `;
    })
    .join('');

  return `<div class="kpi-grid">${cardsHtml}</div>`;
}

export function renderOfficialFooter(note?: string): string {
  return `
    <div class="official-footer">
      ${escapeHtml(note || 'تم استخراج هذا التقرير آلياً عبر نظام إدارة المراكز التعليمية')}
    </div>
  `;
}

