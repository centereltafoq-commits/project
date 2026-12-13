import { Bell, LogOut, Phone, ShieldCheck, User } from 'lucide-react';
import type { ParentSession } from '../types/parent.types';

interface AccountViewProps {
  session: ParentSession;
  pushStatus: 'GRANTED' | 'DENIED' | 'WEB';
  onLogout: () => void;
}

export function AccountView({ session, pushStatus, onLogout }: AccountViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F5F7F6]">
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 pb-4 safe-top">
        <h1 className="pt-1 text-[22px] font-bold text-slate-900">حسابي</h1>
        <p className="mt-1 text-xs font-normal text-slate-500">
          بيانات ولي الأمر وإعدادات الإشعارات
        </p>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0D7A5F]">
              <User className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold text-slate-900">{session.centerName}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-slate-500" dir="ltr">
                <Phone className="h-3.5 w-3.5 text-[#0D7A5F]" />
                {session.guardianPhone}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-xs font-semibold">
            <span className="flex items-center gap-2 text-slate-700">
              <Bell className="h-4 w-4 text-[#0D7A5F]" />
              حالة الإشعارات الفورية
            </span>
            <span className="text-[#0D7A5F]">
              {pushStatus === 'GRANTED'
                ? 'مفعّلة (Push)'
                : pushStatus === 'WEB'
                  ? 'تحديث تلقائي'
                  : 'غير مفعّلة بالهاتف'}
            </span>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-xs font-medium leading-5 text-[#0F5132]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D7A5F]" />
            <span>
              يتم حذف الرسائل القديمة تلقائياً بعد الفترة المحددة من السنتر للحفاظ على سرعة التطبيق.
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 text-sm font-bold text-rose-700 transition-colors hover:bg-rose-100 active:bg-rose-200"
        >
          <LogOut className="h-[18px] w-[18px]" />
          تسجيل الخروج
        </button>
      </div>
    </div>
  );
}
