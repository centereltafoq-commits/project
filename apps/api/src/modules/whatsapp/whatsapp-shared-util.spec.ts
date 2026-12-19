import { describe, expect, it } from 'vitest';
import {
  expandSpintax,
  hasDynamicVariable,
  normalizeWhatsAppPhone,
  PERMISSIONS,
  renderWhatsAppTemplate,
} from '@edu-center/shared';

describe('Shared WhatsApp utilities & permissions', () => {
  it('exposes WHATSAPP_VIEW, WHATSAPP_SEND, and WHATSAPP_MANAGE permissions', () => {
    expect(PERMISSIONS.WHATSAPP_VIEW).toBe('whatsapp.view');
    expect(PERMISSIONS.WHATSAPP_SEND).toBe('whatsapp.send');
    expect(PERMISSIONS.WHATSAPP_MANAGE).toBe('whatsapp.manage');
  });

  it('normalizes Egyptian, Arabic-Indic, and international phone numbers', () => {
    expect(normalizeWhatsAppPhone('01012345678')).toEqual({
      valid: true,
      normalized: '201012345678',
      display: '+201012345678',
    });
    expect(normalizeWhatsAppPhone('٠١١٢٢٣٣٤٤٥٥')).toEqual({
      valid: true,
      normalized: '201122334455',
      display: '+201122334455',
    });
    expect(normalizeWhatsAppPhone('+2001012345678')).toEqual({
      valid: true,
      normalized: '201012345678',
      display: '+201012345678',
    });
    expect(normalizeWhatsAppPhone('00966501234567')).toEqual({
      valid: true,
      normalized: '966501234567',
      display: '+966501234567',
    });
    expect(normalizeWhatsAppPhone('123')).toEqual({
      valid: false,
      normalized: '',
      display: '',
    });
  });

  it('expands natural Arabic spintax without touching single variable tokens', () => {
    const input = '{السلام عليكم|أهلاً بحضرتك|تحية طيبة} ولي أمر {اسم_الطالب}';
    expect(expandSpintax(input, () => 0)).toBe('السلام عليكم ولي أمر {اسم_الطالب}');
    expect(expandSpintax(input, () => 0.5)).toBe('أهلاً بحضرتك ولي أمر {اسم_الطالب}');
    expect(expandSpintax(input, () => 0.99)).toBe('تحية طيبة ولي أمر {اسم_الطالب}');
  });

  it('renders payment and spintax variables accurately', () => {
    const out = renderWhatsAppTemplate(
      '{السلام عليكم|مرحباً} {اسم_الطالب} — تم سداد {المبلغ} ج.م بإيصال {رقم_الإيصال}، المتبقي {المتبقي} ج.م عن {الشهر}.',
      {
        studentName: 'أحمد علي',
        amount: 200,
        receiptNumber: 'RCP-202612-001',
        remainingBalance: 0,
        yearMonth: '2026-12',
      },
      { expandSpintax: true, rng: () => 0.9 },
    );
    expect(out).toBe(
      'مرحباً أحمد علي — تم سداد 200 ج.م بإيصال RCP-202612-001، المتبقي 0 ج.م عن 2026-12.',
    );
  });

  it('detects dynamic personalization variables correctly', () => {
    expect(hasDynamicVariable('إشعار عام بدون متغيرات')).toBe(false);
    expect(hasDynamicVariable('مرحباً {اسم_الطالب}')).toBe(true);
    expect(hasDynamicVariable('إيصال رقم {رقم_الإيصال}')).toBe(true);
  });
});
