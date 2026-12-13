import { describe, expect, it } from 'vitest';
import { buildThermalReceiptHtml } from './receipt-template';
import { renderFinancialSummaryReport } from './reports/financial-summary-report';
import { renderCollectionsReport } from './reports/collections-report';
import { renderStudentStatementReport } from './reports/student-statement-report';
import { renderAssistantStatementReport } from './reports/assistant-statement-report';

describe('Print Templates - Accounting Totals, XSS Escaping & Localization', () => {
  it('does not sum incompatible KPI rows in Financial Summary PDF section headers', () => {
    const result = renderFinancialSummaryReport({
      slug: 'financial-summary',
      title: 'الملخص المالي الشامل',
      yearMonth: '2026-11',
      settings: { centerName: 'سنتر التفوق', currencySymbol: 'ج.م' },
      summary: [],
      rows: [
        { sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'إجمالي المستحق', amount: 10000 },
        { sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'المحصّل الفعلي', amount: 7000 },
        { sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'التحصيل بالتقويم', amount: 7500 },
        { sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'المتأخرات', amount: 3000 },
      ],
    });

    expect(result.bodyHtml).not.toContain('27,500');
    expect(result.bodyHtml).not.toContain('٢٧٬٥٠٠');
    expect(result.bodyHtml).not.toContain('المجموع:');
  });

  it('escapes HTML/script tags across receipt and report templates and blocks javascript: logoUrl', () => {
    const xssPayload = '<script>alert("xss")</script><img src=x onerror=alert(1)>';

    const receiptHtml = buildThermalReceiptHtml(
      {
        receiptNumber: 'RCP-1',
        studentName: xssPayload,
        studentCode: 'STD-1',
        paymentDate: '2026-11-10',
        yearMonth: '2026-11',
        paymentMethod: 'CASH',
        amount: 200,
        notes: xssPayload,
        allocations: [{ groupName: xssPayload, allocatedAmount: 200 }],
      },
      { centerName: xssPayload },
    );

    expect(receiptHtml).not.toContain('<script>');
    expect(receiptHtml).not.toContain('<img src=x');
    expect(receiptHtml).toContain('&lt;script&gt;');
    expect(receiptHtml).toContain('نقدي');
    expect(receiptHtml).not.toContain('<strong>CASH</strong>');

    const statement = renderStudentStatementReport({
      slug: 'student-statement',
      title: xssPayload,
      yearMonth: '2026-11',
      settings: { centerName: xssPayload, logoUrl: 'javascript:alert(1)' },
      summary: [],
      rows: [
        {
          studentCode: 'STD-1',
          studentName: xssPayload,
          groupName: xssPayload,
          yearMonth: '2026-11',
          totalDue: 200,
          totalPaid: 100,
          remainingBalance: 100,
        },
      ],
    });

    expect(statement.bodyHtml).not.toContain('<script>');
    expect(statement.bodyHtml).not.toContain('javascript:alert(1)');
  });

  it('styles negative reversal payments in red in Collections Report and fixes assistant fallback typo', () => {
    const collections = renderCollectionsReport({
      slug: 'collections',
      title: 'تقرير التحصيل',
      yearMonth: '2026-11',
      settings: { centerName: 'سنتر التفوق' },
      summary: [],
      rows: [
        {
          receiptNumber: 'REV-1',
          paymentDate: '2026-11-12',
          studentName: 'أحمد',
          yearMonth: '2026-11',
          amount: -200,
          paymentMethodAr: 'نقدي',
        },
      ],
    });

    expect(collections.bodyHtml).toContain('#b91c1c');
    expect(collections.bodyHtml).toContain('قيد عكسي');

    const assistantReport = renderAssistantStatementReport({
      slug: 'assistant-statement',
      title: 'كشف المساعدين',
      yearMonth: '2026-11',
      settings: { centerName: 'سنتر التفوق' },
      summary: [],
      rows: [
        {
          assistantCode: 'AST-1',
          assistantName: 'سارة',
          yearMonth: '2026-11',
          totalDues: 500,
          totalPaidOut: 200,
          remainingBalance: 300,
        },
      ],
    });

    expect(assistantReport.bodyHtml).not.toContain('ثنائي');
    expect(assistantReport.bodyHtml).toContain('راتب شهري ثابت');
  });
});
