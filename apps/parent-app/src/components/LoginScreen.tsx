import * as React from 'react';
import { BookOpen, Loader2, Phone, Settings2, ShieldCheck } from 'lucide-react';
import {
  canOverrideGatewayUrl,
  getGatewayBaseUrl,
  parentApi,
  setGatewayBaseUrl,
} from '../services/parent-api.service';
import type { ParentSession } from '../types/parent.types';

interface LoginScreenProps {
  onSuccess: (session: ParentSession) => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [phone, setPhone] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [showGatewayConfig, setShowGatewayConfig] = React.useState(false);
  const [gatewayUrl, setGatewayUrl] = React.useState(() => getGatewayBaseUrl());
  const allowGatewayOverride = canOverrideGatewayUrl();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!phone.trim()) {
      setError('يرجى إدخال رقم موبايل ولي الأمر');
      return;
    }

    setIsLoading(true);
    try {
      const session = await parentApi.loginByPhone(phone.trim());
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول، حاول مرة أخرى');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col justify-between overflow-y-auto bg-white px-6 py-6 safe-top safe-bottom">
      <div className="flex h-10 justify-end">
        {allowGatewayOverride && (
          <button
            type="button"
            onClick={() => setShowGatewayConfig((v) => !v)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#0D7A5F]"
            title="إعداد رابط الخادم"
            aria-label="إعداد رابط الخادم"
          >
            <Settings2 className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="my-auto py-6 space-y-8">
        <div className="flex flex-col items-center text-center space-y-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#0D7A5F] text-white">
            <BookOpen className="h-8 w-8" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">تواصل السنتر</h1>
            <p className="mx-auto max-w-[260px] text-sm font-normal leading-6 text-slate-500">
              بوابة أولياء الأمور لاستقبال إشعارات السنتر ومتابعة مستوى الأبناء
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <label htmlFor="guardian-phone" className="block text-sm font-semibold text-slate-800">
              رقم موبايل ولي الأمر
            </label>
            <div className="relative">
              <Phone className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#0D7A5F]" />
              <input
                id="guardian-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01012345678"
                className="h-12 w-full rounded-xl border border-slate-300 bg-slate-50 pr-12 pl-4 text-left text-base font-semibold tracking-wide text-slate-900 outline-none transition-colors focus:border-[#0D7A5F] focus:bg-white"
                autoComplete="tel"
              />
            </div>
            <p className="text-xs leading-5 text-slate-500">
              أدخل نفس الرقم المسجل في السنتر لعرض رسائل ومستوى جميع أبنائك تلقائياً.
            </p>
          </div>

          {showGatewayConfig && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <label className="block text-xs font-semibold text-amber-900">
                رابط بوابة السنتر (إعداد متقدم)
              </label>
              <input
                type="url"
                dir="ltr"
                value={gatewayUrl}
                onChange={(e) => {
                  setGatewayUrl(e.target.value);
                  setGatewayBaseUrl(e.target.value);
                }}
                placeholder="https://your-gateway.workers.dev"
                className="h-10 w-full rounded-lg border border-amber-300 bg-white px-3 text-left font-mono text-xs text-slate-800 outline-none focus:border-[#0D7A5F]"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0D7A5F] text-sm font-bold text-white transition-colors hover:bg-[#09634D] active:bg-[#085340] disabled:opacity-60"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                جاري التحقق...
              </>
            ) : (
              'دخول ومتابعة أبنائي'
            )}
          </button>
        </form>
      </div>

      <div className="flex items-center justify-center gap-2 pt-4 text-xs font-medium text-slate-400">
        <ShieldCheck className="h-4 w-4 text-[#0D7A5F]" />
        <span>اتصال آمن ومعزول خصيصاً لأولياء الأمور</span>
      </div>
    </div>
  );
}
