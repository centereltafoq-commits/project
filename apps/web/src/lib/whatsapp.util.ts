import {
  normalizeWhatsAppPhone,
  renderWhatsAppTemplate,
  expandSpintax,
  hasDynamicVariable,
  WHATSAPP_TEMPLATE_VARIABLES,
  DYNAMIC_PERSONALIZATION_TOKENS,
  type NormalizedPhoneResult,
  type WhatsappTemplateVariableMeta,
  type WhatsappTemplateVariables,
} from '@edu-center/shared';

export {
  normalizeWhatsAppPhone,
  renderWhatsAppTemplate,
  expandSpintax,
  hasDynamicVariable,
  WHATSAPP_TEMPLATE_VARIABLES,
  DYNAMIC_PERSONALIZATION_TOKENS,
};
export type {
  NormalizedPhoneResult,
  WhatsappTemplateVariableMeta,
  WhatsappTemplateVariables,
};

export type WhatsappLaunchMode = 'web' | 'app';

/**
 * Builds the direct WhatsApp launch URL (WhatsApp Web view or wa.me deep link).
 */
export function buildWhatsAppUrl(
  rawPhone: string | null | undefined,
  message?: string,
  mode: WhatsappLaunchMode = 'web',
): string | null {
  const { valid, normalized } = normalizeWhatsAppPhone(rawPhone);
  if (!valid) {
    return null;
  }

  const trimmedMsg = message?.trim() || '';
  const encodedText = trimmedMsg ? encodeURIComponent(trimmedMsg) : '';

  if (mode === 'app') {
    return encodedText
      ? `https://wa.me/${normalized}?text=${encodedText}`
      : `https://wa.me/${normalized}`;
  }

  return encodedText
    ? `https://web.whatsapp.com/send?phone=${normalized}&text=${encodedText}`
    : `https://web.whatsapp.com/send?phone=${normalized}`;
}

export type OpenWhatsAppResult =
  | { success: true; openedVia: 'desktop-webview' | 'browser-window' }
  | { success: false; error: string };

/**
 * Opens the WhatsApp Web / wa.me URL in the embedded Desktop Electron window when running
 * inside EduCenter Desktop, or in a reusable named WebView popup tab/window in web browsers.
 */
export async function openWhatsAppLink(url: string): Promise<OpenWhatsAppResult> {
  if (typeof window === 'undefined') {
    return { success: false, error: 'بيئة المتصفح غير متاحة' };
  }

  if (window.desktopApi?.openWhatsApp) {
    const res = await window.desktopApi.openWhatsApp(url);
    if (!res.success) {
      return { success: false, error: res.error || 'تعذر فتح نافذة واتساب' };
    }
    return { success: true, openedVia: 'desktop-webview' };
  }

  const popup = window.open(
    url,
    'educenter_whatsapp_webview',
    'width=1180,height=760',
  );
  if (!popup) {
    return {
      success: false,
      error: 'قام المتصفح بحظر النافذة المنبثقة لواتساب، يرجى السماح بالنوافذ المنبثقة ثم المحاولة مرة أخرى',
    };
  }

  try {
    popup.focus();
  } catch {
    // Ignore cross-origin focus restrictions
  }
  return { success: true, openedVia: 'browser-window' };
}
