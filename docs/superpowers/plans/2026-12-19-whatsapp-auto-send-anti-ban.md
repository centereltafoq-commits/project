# خطة تنفيذ الإرسال التلقائي المجاني لواتساب بدون فتح المتصفح (مع محرك حماية ضد الحظر)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** تنفيذ إرسال رسائل واتساب **مجاني 100% وتلقائي في الخلفية** من **رقم السنتر المخصص** بدون فتح نافذة WhatsApp Web أو الضغط اليدوي، بحيث يشمل **كل الإشعارات** (الغياب، الحضور، إيصالات السداد، تذكير المتأخرات، تعديل/إلغاء المواعيد، ورسائل المجموعات/الفردي) **مع تحكم كامل للمستخدم** في اختيار ما يُرسل تلقائياً وما يُرسل يدوياً حسب رغبة الموظف/المدير، وحماية قصوى ضد الحظر (Anti-Ban Engine).

**Architecture:** معمارية معيارية (SRP / Monolith-Free) داخل `apps/api/src/modules/whatsapp/` تتكون من:
1. **Outbox Queue محفوظة في PostgreSQL** (`whatsapp_messages`) تضمن عدم ضياع أي رسالة عند غلق الجهاز/البرنامج وعدم تكرار الإرسال أبداً.
2. **محرك حماية ضد الحظر من 10 طبقات (`WhatsappAntiBanService`)** يتحكم في الإرسال التسلسلي، التأخير العشوائي، تبريد الدفعات، محاكاة الكتابة البشرية، الإحماء التدريجي للرقم (Warm-up)، الساعات المسموحة، التحقق من الرقم مع التخزين المؤقت، Spintax العربي الطبيعي، أولويات الإرسال، Opt-Out التلقائي، وقاطع الدائرة الذكي (Circuit Breaker).
3. **موصل `Baileys` WebSocket المعزول (Sidecar Worker)** يعمل بمسح QR مرة واحدة داخل البرنامج **بدون Chromium/Puppeteer وبدون أي تكلفة أو اشتراكات شهرية**، مع إبقاء وضع `MANUAL_WEB` الحالي (`WhatsappWindowManager`) كاحتياطي دائم.
4. **مفاتيح تحكم مزدوجة (إعدادات الإدارة + اختيار لحظي أثناء العمل):** المالك يفعّل/يقفل كل نوع إشعار تلقائي من الإعدادات، والموظف القاعد على السيستم يقدر يختار/يلغي الإرسال وقت كل عملية (تحضير، تحصيل، تذكير متأخرات، أو إرسال لمجموعة).

**Tech Stack:** NestJS 10, Drizzle ORM + PostgreSQL 16 (Portable), React 18 + TanStack Query, `qrcode` (موجود بالفعل في `apps/web`), Electron 33 (Node 20), `esbuild`, `@whiskeysockets/baileys@^7.2.4` + `pino` (مجاني بالكامل — بدون Chromium/Puppeteer وبدون أي API مدفوعة).

**Classification:** Architectural Subsystem (مهمة معمارية مجانية بالكامل — لا تحتوي على أي خدمات مدفوعة أو Meta Cloud API).

---

## 0. لماذا تم اختيار `Baileys` Sidecar (وليس Puppeteer أو Meta Cloud API)؟

| المعيار | `Meta Cloud API` (مستبعد — مدفوع) | `whatsapp-web.js` / Puppeteer (مرفوض — ثقيل) | `Baileys` WebSocket + Anti-Ban Engine ✅ (المعتمد) |
|---|---|---|---|
| **التكلفة** | مدفوع لكل رسالة | مجاني | **مجاني 100%** (بدون اشتراك أو كارت بنكي) |
| **فتح نافذة/متصفح** | لا | يفتح Chrome مخفي (400–800MB RAM) | **لا يوجد متصفح نهائياً** (WebSocket نقي ~40–60MB RAM) |
| **حجم المثبّت (Windows)** | +0MB | +250–350MB | **+5–12MB فقط** (بدون `sharp`/`jimp`) |
| **الربط** | Meta Business Verification | QR | **مسح QR مرة واحدة داخل صفحة واتساب** |
| **مخاطرة الحظر** | صفر | مرتفعة (بصمة DOM) | **منخفضة جداً مع الـ 10 طبقات + رقم سنتر مخصص مُحمّى** |

> **ملاحظة أمانة تقنية للسنتر:** لأن الحل مجاني وغير رسمي، لا يوجد ضمان رياضي 0% ضد الحظر — لكن الالتزام الصارم بـ **رقم سنتر مخصص + الإحماء التدريجي + السقف اليومي الآمن + محرك الـ Anti-Ban الكامل** يخفض المخاطرة للحد الأدنى الممكن عملياً، مع وجود زر **إيقاف طوارئ** و**الوضع اليدوي (`MANUAL_WEB`)** كبديل فوري إذا فُصل الرقم.

---

## Global Constraints

- **100% Free — Zero Paid Services:** ممنوع الاعتماد على Meta Cloud API أو أي BSP أو خدمات مدفوعة؛ الموصلات المعتمدة هي فقط `BAILEYS` (تلقائي مجاني) و`MANUAL_WEB` (يدوي احتياطي).
- **Node Runtime Compatibility:** Electron 33.4.11 وCI (`windows-latest`) يعملان على Node 20؛ `@whiskeysockets/baileys` v7 يتطلب `Node >= 20` وهو ESM-only — يُشغَّل في ملف Sidecar مستقل (`baileys-sidecar.mjs`) ولا يُدمج داخل حزمة CJS من `esbuild`.
- **Zero Chromium / Zero Puppeteer:** ممنوع إضافة `puppeteer` أو `whatsapp-web.js` أو `sharp`/`jimp` حفاظاً على خفة مثبّت الويندوز (`EduCenter-ERP-Portable-*.exe`).
- **No Sketchy Unicode Tricks:** ممنوع إضافة حروف مخفية (Zero-Width Chars)؛ التنويع يكون بالبيانات الحقيقية + **Spintax عربي طبيعي** فقط.
- **Strict Local-Only Auth Session:** ملفات جلسة رقم السنتر (`STORAGE_ROOT_DIR/storage/whatsapp/auth/`) محلية فقط بصلاحيات `0o700`/`0o600`، وتُستثنى **تماماً** من المزامنة السحابية (`Supabase Cloud Sync`) لمنع تشغيل نفس الجلسة من جهازين (`440 conflict`).
- **SRP & Modularity:** عدم تضخيم أي ملف؛ كل مسؤولية في ملف مستقل صغير وواضح.
- **Database Migration Safety:** هجرة مرقمة `apps/api/drizzle/0010_whatsapp_automation.sql` مضافة لـ `apps/api/drizzle/meta/_journal.json` (`idx: 10`) تعمل تلقائياً مع `migrateDatabaseSchema()` في `apps/api/src/database/db-auto-bootstrap.ts`.
- **Non-Blocking ERP Core:** أي فشل أو انقطاع في واتساب **لا يعطّل أبداً** حفظ الحضور أو إصدار الإيصالات أو إغلاق الشهور.
- **Backward Compatibility:** الحفاظ الكامل على `GET/POST/PATCH/DELETE /api/whatsapp/templates` و`WhatsappWindowManager` (`openWhatsAppLink`).

---

## 1. محرك الحماية ضد الحظر (10 طبقات Anti-Ban Defense-in-Depth)

1. **طابور أحادي متسلسل وتأخير بشري عشوائي (FIFO + Jitter):**
   - رسالة واحدة فقط في كل لحظة (ممنوع الإرسال المتوازي `Promise.all`).
   - تأخير عشوائي غير منتظم بين كل رسالتين: الافتراضي **`15 – 40` ثانية** (قابل للتعديل مع تحذير عند أقل من 12 ثانية).
   - **تبريد الدفعات (Batch Cooldown):** بعد كل **`15` رسالة متتالية** يتوقف الطابور تلقائياً **`5 – 10` دقائق** عشوائياً.
2. **محاكاة التواجد والكتابة البشرية (`composing` Presence):**
   - `sendPresenceUpdate('composing', jid)` لمدة `min(4500ms, max(1500ms, length * 25ms))` ± 300ms عشوائياً، ثم `paused`، ثم إرسال الرسالة.
3. **نظام الإحماء التدريجي والحدود الصارمة (Warm-Up Ramp & Hard Caps):**
   - يُحسب عمر الرقم من تاريخ أول ربط ناجح (`connected_first_at`):
     - الأيام 1–3: حد أقصى **20 رسالة/يوم** و**5/ساعة**.
     - الأيام 4–7: حد أقصى **40 رسالة/يوم** و**10/ساعة**.
     - الأيام 8–14: حد أقصى **75 رسالة/يوم** و**15/ساعة**.
     - اليوم 15+: الحد المضبوط بالإعدادات (الافتراضي الموصى به **120 رسالة/يوم**، سقف تحذيري عند **180–200/يوم**).
   - خيار صريح للمالك: *"الرقم قديم ومستخدم يومياً"* لتجاوز فترة الإحماء (مع إظهار تحذير واضح).
4. **نظام الأولويات الذكي لحماية ميزانية اليوم (Priority Queue):**
   - بما إن كل الإشعارات مدعومة، الأولوية تضمن وصول المهم أولاً قبل استهلاك الحد اليومي:
     - `P1` — **تجريبي / إيصال سداد (`PAYMENT`)**
     - `P2` — **غياب طالب (`ABSENCE`) / تعديل أو إلغاء حصة (`SCHEDULE`)**
     - `P3` — **تذكير متأخرات (`OVERDUE`)**
     - `P4` — **تأكيد حضور (`ATTENDANCE`) / رسائل عامة وحملات (`GENERAL`)**
5. **نافذة الساعات المسموحة (Quiet Hours):**
   - الافتراضي: **`09:00` – `22:00`** بتوقيت `Africa/Cairo`.
   - أي رسالة خارج النافذة تظل `QUEUED` وتُرسل تلقائياً عند بداية صباح اليوم التالي (بدون إزعاج أولياء الأمور ليلاً أو إثارة البلاغات `Report/Block`!).
6. **فحص وجود الرقم وتخزينه مؤقتاً (`whatsapp_contacts_cache`):**
   - تطبيع الرقم عبر `normalizeWhatsAppPhone` (`201XXXXXXXXX`).
   - التحقق مرة واحدة عبر `sock.onWhatsApp(phone)` (بفاصل `1–2s` لكل رقم جديد) وحفظ النتيجة **30 يوماً**.
   - الأرقام غير المسجلة تُعلَّم `SKIPPED_INVALID_PHONE` فوراً دون تكرار المحاولة.
7. **تنويع النص الطبيعي ومنع الرسائل المتطابقة (Personalization + Arabic Spintax):**
   - إلزام وجود متغير ديناميكي واحد على الأقل في الإرسال الجماعي (`{اسم_الطالب}` / `{المجموعة}` / `{التاريخ}` / `{رقم_الإيصال}`).
   - دعم صيغة **Spintax** طبيعية في كل القوالب: `{السلام عليكم|أهلاً بحضرتك|تحية طيبة}` وتذييل متنوع `{إدارة|فريق متابعة} {اسم_السنتر}`.
   - حساب `sha256` لمحتوى الرسالة والتحذير إذا تكرر نفس النص حرفياً لعدة أرقام متتالية.
8. **منع التكرار والإزعاج (Idempotency + Category Cooldown):**
   - قيد `external_event_key` فريد في قاعدة البيانات لمنع تكرار نفس الإيصال أو الغياب أو الحضور (`wa:pay:{paymentId}`, `wa:att:{sessionId}:{studentId}:ABSENT`).
   - قاعدة Cooldown قابلة للتعديل لكل نوع (مثلاً: `OVERDUE` مرة كل 24 ساعة لنفس الرقم، `SCHEDULE`/`GENERAL` مرة كل 6 ساعات) لمنع الإزعاج والبلاغات.
9. **قائمة إيقاف الاستلام التلقائي (`whatsapp_opt_outs`):**
   - مستمع الرسائل الواردة في `Baileys` يلتقط تلقائياً ردود الإيقاف (`الغاء`, `إلغاء`, `وقف`, `توقف`, `لا ترسل`, `stop`, `unsubscribe`) ويضيف الرقم للقائمة، وردود إعادة التفعيل (`تفعيل`, `اشتراك`, `start`).
   - إدارة يدوية كاملة (إضافة/إزالة) من لوحة واتساب.
10. **قاطع الدائرة الذكي (Circuit Breaker & Backoff):**
    - إيقاف فوري للطابور (`is_paused = true` / `PAUSED_RISK`) **بدون إعادة اتصال متكررة** عند `401 loggedOut` أو `403 forbidden` أو `rate-overlimit` أو **3 أخطاء متتالية** خلال 5 دقائق.
    - للأعطال الشبكية العابرة (`515 restartRequired` / انقطاع إنترنت): Exponential Backoff مع Jitter (`5s -> 15s -> 45s -> 2m -> 5m` بحد أقصى 5 محاولات).
    - `markOnlineOnConnect: false` و`syncFullHistory: false` لتخفيف بصمة الجلسة والحفاظ على إشعارات موبايل السنتر.

---

## 2. مصفوفة التحكم في كل الإشعارات (اختياري للمالك وللموظف)

كل نوع إشعار يملك **مفتاح تحكم عام في الإعدادات** (مغلق افتراضياً حتى يربط السنتر الرقم ويفعّل اللي عايزه) **و** **اختيار لحظي في الشاشة وقت التنفيذ** عشان اللي قاعد على السيستم يختار بنفسه:

| نوع الإشعار | الأولوية | مفتاح التلقائي في الإعدادات | التحكم اللحظي للموظف على السيستم |
|---|---|---|---|
| **إشعار الغياب** | `P2` | `autoNotifyAbsence` | Checkbox في `SessionSheetModal` عند حفظ كشف الحضور + زر إرسال غائبي الحصة |
| **تأكيد الحضور** | `P4` | `autoNotifyAttendance` *(مع تحذير حجم الرسائل لو >150 طالب/يوم)* | Checkbox في `SessionSheetModal` وبوابة الـ QR |
| **إيصال السداد** | `P1` | `autoNotifyPayment` | Checkbox في `CollectPaymentModal` ("إرسال إيصال واتساب لولي الأمر") |
| **تذكير المتأخرات** | `P3` | `autoNotifyOverdueEnabled` + `overdueScheduleTime` (اختياري، حتى الشهر الحالي فقط!) | زر **"إرسال تذكير متأخرات"** من صفحة المالية (للصفحة/المجموعة/طالب محدد) ومن صفحة واتساب |
| **تعديل / إلغاء موعد حصة** | `P2` | `autoNotifyScheduleChange` | Checkbox عند تعديل/إلغاء الحصة أو إرسال من صفحة واتساب |
| **رسالة فردية أو لمجموعة كاملة** | `P4` | اختيار يدوي بالكامل | اختيار: **إرسال تلقائي عبر الطابور** أو **فتح يدوي (WhatsApp Web)** + اختيار المستلم (`ولي الأمر` / `الطالب` / `تلقائي`) |

> **ميزة "اختيار رقم المستلم" في الإعدادات (`recipientPhonePreference`):** `'guardian'` (افتراضي) | `'student'` | `'auto'` (ولي الأمر أولاً ثم الطالب لو مفيش رقم ولي أمر).

> **تنبيه ميزانية الحماية في الواجهة:** لما الموظف يفعّل "تأكيد الحضور اليومي" + "الغياب" + "إيصالات السداد" + "تذكير المتأخرات"، لو عدد الطلاب النشطين × الإشعارات المفعلة يتعدى `dailyLimit`، يظهر شريط تحذير برتقالي واضح يشرح إنه يفضل قصر الحضور اليومي على حالات معينة أو الاعتماد على الاختيار اليدوي عند اللزوم لتفادي الحظر.

---

## 3. هيكل الملفات (File Structure — SRP / Monolith-Free)

### Shared (`packages/shared`)
- **Create:** `packages/shared/src/utils/whatsapp.util.ts` — `normalizeWhatsAppPhone`, `renderWhatsAppTemplate`, `expandSpintax`, `hasDynamicVariable` (مصدر واحد مشترك بين API وWeb).
- **Modify:** `packages/shared/src/constants/permissions.constants.ts` — إضافة `WHATSAPP_VIEW`, `WHATSAPP_SEND`, `WHATSAPP_MANAGE`.
- **Modify:** `packages/shared/src/index.ts` — تصدير الـ utils الجديدة.

### Database (`apps/api/src/database`)
- **Create:** `apps/api/src/database/schemas/whatsapp.schema.ts` — جداول `whatsappSettings`, `whatsappMessages`, `whatsappContactsCache`, `whatsappOptOuts` (بدون أي أعمدة Cloud API مدفوعة!).
- **Modify:** `apps/api/src/database/schemas/index.ts` — تصدير `./whatsapp.schema`.
- **Create:** `apps/api/drizzle/0010_whatsapp_automation.sql` — هجرة SQL مرقمة.
- **Modify:** `apps/api/drizzle/meta/_journal.json` — مدخل `idx: 10`.

### Backend (`apps/api/src/modules/whatsapp`)
- **Modify:** `apps/api/package.json` — إضافة `@whiskeysockets/baileys` و`pino` فقط.
- **Modify:** `apps/api/src/modules/whatsapp/whatsapp-templates.service.ts` — إضافة قوالب افتراضية لـ **إيصال السداد (`PAYMENT`)** و**تذكير المتأخرات (`OVERDUE`)** (مع Spintax عربي اختياري) دون كسر القوالب الحالية.
- **Create:** `apps/api/src/modules/whatsapp/dto/whatsapp-automation.dto.ts` — DTOs الإعدادات، الإرسال الفردي/الجماعي/المتأخرات، الطابور، Opt-out.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp.types.ts` — أنواع الموصل، حالات الاتصال والرسائل، خيارات الإرسال.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-settings.service.ts` — إدارة إعدادات الإرسال التلقائي + مفاتيح الإشعارات + حدود الـ Anti-Ban.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-messages.repository.ts` — استعلامات Drizzle للطابور (`FOR UPDATE SKIP LOCKED`), الكاش، الـ Opt-Out، الاستهلاك اليومي/الساعي، والتنظيف التلقائي (`retention_days`).
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-antiban.service.ts` — حساب الإحماء التدريجي، الساعات المسموحة (`Africa/Cairo`)، التأخير العشوائي، تبريد الدفعات، مدة الكتابة، و`cooldown`.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-recipients.repository.ts` — جلب أرقام الطلاب/المجموعات والمتأخرات (حتى الشهر الحالي فقط!) واسم السنتر.
- **Create:** `apps/api/src/modules/whatsapp/providers/baileys-sidecar.mjs` — سكربت Node 20 ESM مستقل يشغّل `@whiskeysockets/baileys` ويتواصل مع NestJS عبر JSON-lines على `stdin/stdout`.
- **Create:** `apps/api/src/modules/whatsapp/providers/baileys-worker-host.service.ts` — إدارة دورة حياة عملية الـ sidecar (`connect`, `disconnect`, `logout`, `checkNumber`, `sendPresence`, `sendText`, `inboundMessage` -> Opt-Out).
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-queue.service.ts` — إدراج الرسائل في الطابور بأولوياتها (`P1–P4`) مع `external_event_key` و`body_hash` وفحص `Opt-Out` و`Cooldown`.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-queue.worker.ts` — Worker تسلسلي بـ `OnModuleInit` / `OnModuleDestroy` (يستفيد من `app.enableShutdownHooks()` في `apps/api/src/main.ts`) + جدولة اختيارية لتذكير المتأخرات اليومي + Circuit Breaker + Retention Cleanup.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-auto-hooks.service.ts` — Hooks غير معطّلة للعملية لـ: الغياب، الحضور، إيصالات السداد، وتغيير/إلغاء الحصص (تحترم الإعدادات **و** اختيار الموظف اللحظي `sendWhatsapp?: boolean`).
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-connection.controller.ts` — `/api/whatsapp/connection/*`.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-messages.controller.ts` — `/api/whatsapp/messages/*`.
- **Create:** `apps/api/src/modules/whatsapp/whatsapp-settings.controller.ts` — `/api/whatsapp/settings`.
- **Modify:** `apps/api/src/modules/whatsapp/whatsapp.module.ts` — تسجيل كل المكونات الجديدة.
- **Modify:** `apps/api/src/modules/finance/payments.service.ts:103-110,170-177` & `dto/payments-payouts.dto.ts` — إضافة حقل اختياري `sendWhatsapp?: boolean` واستدعاء `whatsappAutoHooks?.onPaymentReceipt(...)`.
- **Modify:** `apps/api/src/modules/attendance/attendance.service.ts:416-423` & `dto/attendance-record.dto.ts` — إضافة `sendWhatsappAbsence?: boolean` و`sendWhatsappAttendance?: boolean` واستدعاء `whatsappAutoHooks?.onAttendanceRecorded(...)`.
- **Modify:** `apps/api/src/modules/attendance/attendance-qr.service.ts:310-318` & `dto/qr-attendance.dto.ts` — استدعاء `whatsappAutoHooks?.onAttendanceRecorded(...)`.

### Desktop Packaging (`apps/desktop`)
- **Modify:** `apps/desktop/scripts/stage-desktop-runtime.mjs` — نسخ `baileys-sidecar.mjs` إلى `runtime/app-runtime/api/dist/whatsapp-baileys-sidecar.mjs` وتجميع شجرة `@whiskeysockets/baileys` و`pino` (بدون `sharp`/`jimp`/`link-preview-js`) إلى `runtime/app-runtime/api/node_modules/`.
- **Modify:** `apps/desktop/src/main/server-manager.ts` — تمرير مسار الـ sidecar عند تشغيل الـ API المدمج والتأكد من إنهاء الـ sidecar عند الإغلاق.
- **Keep Intact:** `apps/desktop/src/main/whatsapp-window-manager.ts` كوضع يدوي احتياطي دائم (`MANUAL_WEB`).

### Frontend (`apps/web`)
- **Modify:** `apps/web/src/lib/whatsapp.util.ts` — إعادة التصدير من `@edu-center/shared`.
- **Modify:** `apps/web/src/features/whatsapp/whatsapp.types.ts` & `whatsapp.api.ts`.
- **Create:** `apps/web/src/features/whatsapp/components/whatsapp-connection-panel.tsx` — حالة الاتصال الحية، عرض **QR Code** (بمكتبة `qrcode` الموجودة في `apps/web`), اختيار وضع الإرسال (`تلقائي بالرقم عبر QR` / `يدوي احتياطي`)، زر إيقاف الطوارئ، وزر الرسالة التجريبية.
- **Create:** `apps/web/src/features/whatsapp/components/whatsapp-anti-ban-settings-card.tsx` — مفاتيح تشغيل/إيقاف **كل أنواع الإشعارات** (غياب / حضور / دفع / متأخرات مجدولة / تغيير موعد) + اختيار المستلم (`ولي الأمر` / `الطالب` / `تلقائي`) + إعدادات الـ Anti-Ban + مؤشر خطر الحظر وميزانية الرسائل اليومية.
- **Create:** `apps/web/src/features/whatsapp/components/whatsapp-queue-panel.tsx` — جدول الطابور والسجل (`QUEUED`/`SENT`/`FAILED`/`SKIPPED_*`) مع فلتر + إيقاف مؤقت / استئناف / إعادة محاولة / إلغاء.
- **Create:** `apps/web/src/features/whatsapp/components/whatsapp-opt-outs-panel.tsx` — إدارة الأرقام الموقوفة من الاستلام.
- **Modify:** `apps/web/src/features/whatsapp/whatsapp-page.tsx` — تبويبات واضحة + زر **"إرسال تلقائي عبر الطابور"** مع تقدير المدة الزمنية + زر **"تذكير المتأخرات الآن"**.
- **Modify:** `apps/web/src/features/whatsapp/components/whatsapp-message-composer.tsx` — أزرار إدراج Spintax سريعة وتحذير لو الرسالة الجماعية بلا متغيرات ديناميكية.
- **Modify:** `apps/web/src/features/finance/modals/collect-payment-modal.tsx` — إضافة Checkbox اختياري ("إرسال إيصال السداد عبر واتساب تلقائياً") يُهيَّأ افتراضياً حسب إعدادات السنتر ويسمح للموظف بتغييره لكل عملية.
- **Modify:** `apps/web/src/features/attendance/session-sheet-modal.tsx` — إضافة Checkboxes اختيارية عند حفظ الكشف ("إرسال إشعار الغياب" / "إرسال تأكيد الحضور") حسب اختيار الموظف ووفق الإعدادات.
- **Modify:** `apps/web/src/features/finance/tabs/student-billing-tab.tsx` — زر **"تذكير متأخرات عبر واتساب"** للطلاب المحددين أو للشهر الحالي (يستبعد الشهور المستقبلية تماماً!).

---

## 4. خطوات التنفيذ (Bite-Sized Tasks)

### Task 1: الأدوات المشتركة والصلاحيات (`packages/shared`)
- [ ] إنشاء `packages/shared/src/utils/whatsapp.util.ts` (`normalizeWhatsAppPhone`, `renderWhatsAppTemplate`, `expandSpintax`, `hasDynamicVariable`).
- [ ] إضافة `WHATSAPP_VIEW`, `WHATSAPP_SEND`, `WHATSAPP_MANAGE` في `packages/shared/src/constants/permissions.constants.ts`.
- [ ] إعادة تصديرها في `packages/shared/src/index.ts` و`apps/web/src/lib/whatsapp.util.ts`.
- [ ] كتابة وتشغيل اختبارات `whatsapp.util.spec.ts` (أرقام مصرية وعربية، Spintax عربي دون المساس بمتغيرات `{اسم_الطالب}`).
- [ ] Commit.

### Task 2: قاعدة البيانات وهجرة `0010_whatsapp_automation.sql`
- [ ] إنشاء `apps/api/src/database/schemas/whatsapp.schema.ts` وتصديره في `schemas/index.ts`:
  - **`whatsapp_settings`**: `provider` (`'MANUAL_WEB' | 'BAILEYS'`), `enabled`, `is_paused`, `pause_reason`, `connected_phone`, `connected_first_at`, `warmup_enabled`, `daily_limit` (120), `hourly_limit` (20), `min_delay_sec` (15), `max_delay_sec` (40), `batch_size` (15), `batch_cooldown_min_sec` (300), `batch_cooldown_max_sec` (600), `allowed_start_hour` (9), `allowed_end_hour` (22), `timezone` (`'Africa/Cairo'`), `typing_simulation_enabled` (true), `category_cooldown_minutes` (360), `overdue_cooldown_hours` (24), `recipient_phone_preference` (`'guardian' | 'student' | 'auto'`), `auto_notify_absence` (false), `auto_notify_attendance` (false), `auto_notify_payment` (false), `auto_notify_schedule_change` (false), `auto_overdue_enabled` (false), `auto_overdue_time` (`'18:00'`), `allow_operator_override` (true), `retention_days` (90), `consecutive_failures` (0), `updated_at`, `updated_by`.
  - **`whatsapp_messages`**: `id`, `external_event_key` (UNIQUE), `student_id`, `group_id`, `recipient_phone`, `recipient_name`, `category` (`'ABSENCE' | 'ATTENDANCE' | 'PAYMENT' | 'OVERDUE' | 'SCHEDULE' | 'GENERAL' | 'TEST'`), `priority` (1..10), `body`, `body_hash` (`sha256`), `status` (`'QUEUED' | 'PROCESSING' | 'SENT' | 'FAILED' | 'CANCELLED' | 'SKIPPED_OPT_OUT' | 'SKIPPED_INVALID_PHONE' | 'SKIPPED_DUPLICATE'`), `attempts`, `max_attempts`, `next_attempt_at`, `sent_at`, `provider_message_id`, `last_error`, `created_by_user_id`, `created_at`, `updated_at`.
  - **`whatsapp_contacts_cache`**: `phone` PK, `exists_on_whatsapp`, `jid`, `checked_at`, `expires_at`.
  - **`whatsapp_opt_outs`**: `phone` PK, `student_id`, `reason`, `source_message`, `created_at`.
- [ ] إنشاء `apps/api/drizzle/0010_whatsapp_automation.sql` وتحديث `apps/api/drizzle/meta/_journal.json` (`idx: 10`).
- [ ] التحقق من نجاح `migrateDatabaseSchema`.
- [ ] Commit.

### Task 3: قوالب الإشعارات وإعداداتها (`whatsapp-templates.service.ts` + `whatsapp-settings.service.ts`)
- [ ] تحديث `whatsapp-templates.service.ts` بإضافة قوالب افتراضية لـ `PAYMENT` (إيصال السداد مع `{المبلغ}` و`{رقم_الإيصال}` و`{المتبقي}`) و`OVERDUE` (تذكير المتأخرات)، مع Spintax عربي اختياري.
- [ ] إنشاء `whatsapp-settings.service.ts` مع تحقق صارم (`minDelaySec >= 5`, `maxDelaySec >= minDelaySec`, `dailyLimit` بين 10 و300، `allowedStartHour`/`allowedEndHour` صالحين) وتسجيل كل تغيير في `AuditLogsService`.
- [ ] اختبارات الوحدة وCommit.

### Task 4: المستودع المعزول ومحرك Anti-Ban (`whatsapp-messages.repository.ts` + `whatsapp-antiban.service.ts`)
- [ ] تنفيذ `claimNextReadyMessage()` بـ `FOR UPDATE SKIP LOCKED` مرتبة بـ `(priority ASC, next_attempt_at ASC, created_at ASC)` و`recoverStuckProcessingMessages(5)`.
- [ ] تنفيذ `whatsapp-antiban.service.ts` (حساب الإحماء التدريجي، الساعات المسموحة بتوقيت `Africa/Cairo`، التأخير العشوائي، `batchCooldown`, `typingDurationMs`, `cooldown`).
- [ ] اختبارات وحدة شاملة لـ `whatsapp-antiban.service.spec.ts`.
- [ ] Commit.

### Task 5: موصل `Baileys` Sidecar المعزول (`baileys-sidecar.mjs` + `baileys-worker-host.service.ts`)
- [ ] إضافة `@whiskeysockets/baileys` و`pino` في `apps/api/package.json`.
- [ ] تنفيذ `baileys-sidecar.mjs` (Node 20 ESM):
  - `authDir = path.join(STORAGE_ROOT_DIR, 'storage', 'whatsapp', 'auth')` (`0o700`).
  - `syncFullHistory: false`, `markOnlineOnConnect: false`, `browser: ['EduCenter ERP', 'Desktop', '1.0.0']`.
  - أوامر IPC JSON-lines: `connect`, `disconnect`, `logout`, `checkNumber`, `sendPresence`, `sendText`.
  - أحداث IPC: `status`, `qr`, `inboundMessage` (لاستخراج كلمات الإيقاف `الغاء`/`وقف`/`STOP` وتفعيل `تفعيل`/`START`), `disconnectReason` (`isRiskError` عند `401`/`403`/rate-limit).
- [ ] تنفيذ `baileys-worker-host.service.ts` مع timeout handling وإعادة تشغيل آمنة وExponential Backoff فقط للأخطاء العابرة.
- [ ] اختبارات `baileys-worker-host.service.spec.ts` بـ fake child process.
- [ ] Commit.

### Task 6: الطابور + الـ Worker + المجدول اليومي للمتأخرات (`whatsapp-queue.service.ts` + `whatsapp-queue.worker.ts`)
- [ ] تنفيذ `WhatsappQueueService`: إدراج فردي، جماعي (حتى 200 طالب)، تذكير متأخرات (حتى الشهر الحالي فقط!)، وتلقائي مع:
  - `external_event_key` لمنع التكرار 100%.
  - فحص `whatsapp_opt_outs` و`cooldown` لكل فئة.
  - تطبيق `expandSpintax` و`renderWhatsAppTemplate` وقت الإدراج مع حفظ `sha256` في `body_hash`.
- [ ] تنفيذ `WhatsappQueueWorker`:
  - استرجاع `PROCESSING` العالقة عند بدء التشغيل.
  - فحص: التفعيل → `isPaused` → ساعات العمل → الاتصال → الحد الساعي/اليومي → سحب رسالة → فحص `Opt-Out` → `onWhatsApp` (من الكاش) → محاكاة الكتابة → إرسال → تأخير عشوائي / تبريد دفعة.
  - Circuit Breaker عند `isRiskError` أو 3 أخطاء متتالية → إيقاف فوري مع سبب عربي واضح و`AuditLog`.
  - جدولة يومية اختيارية لتذكير المتأخرات عند `autoOverdueTime` (مرة واحدة باليوم مع `external_event_key = wa:overdue:{studentId}:{yearMonth}:{date}`).
  - تنظيف دوري (Retention) لمحتوى الرسائل الأقدم من `retention_days`.
- [ ] اختبارات `whatsapp-queue.worker.spec.ts`.
- [ ] Commit.

### Task 7: الـ Controllers وربط الإشعارات التلقائية (مع احترام اختيار الموظف!)
- [ ] إنشاء `whatsapp-connection.controller.ts`, `whatsapp-messages.controller.ts`, `whatsapp-settings.controller.ts` و`dto/whatsapp-automation.dto.ts`.
- [ ] إنشاء `whatsapp-recipients.repository.ts` (يجلب أرقام الطلاب/أولياء الأمور + المتأخرات للشهر <= الشهر الحالي فقط).
- [ ] إنشاء `whatsapp-auto-hooks.service.ts` وحقنه `@Optional()` في:
  - `PaymentsService` (`collectPayment` و`collectGroupBatch`) — يحترم `dto.sendWhatsapp ?? settings.autoNotifyPayment` (إن كان `allowOperatorOverride = true`).
  - `AttendanceService` (`recordSessionAttendance`) — يحترم `dto.sendWhatsappAbsence ?? settings.autoNotifyAbsence` و`dto.sendWhatsappAttendance ?? settings.autoNotifyAttendance`.
  - `AttendanceQrService` (`checkInStudentByQr`) — يحترم `settings.autoNotifyAttendance`.
- [ ] اختبارات `whatsapp-auto-hooks.service.spec.ts` و`whatsapp-messages.controller.spec.ts`.
- [ ] Commit.

### Task 8: تجهيز تغليف Windows Desktop (`Electron + esbuild`)
- [ ] تعديل `apps/desktop/scripts/stage-desktop-runtime.mjs` لنسخ `baileys-sidecar.mjs` وتجميع `@whiskeysockets/baileys` و`pino` وتبعياتهما التشغيلية فقط (مع استبعاد `sharp`/`jimp`/`link-preview-js`) داخل `runtime/app-runtime/api/node_modules/`.
- [ ] التأكد في `apps/desktop/src/main/server-manager.ts` من تمرير مسار الـ sidecar وإغلاقه النظيف عند الخروج من البرنامج.
- [ ] التأكد من عدم تضمين `storage/whatsapp/auth/` في أي مزامنة سحابية (`Supabase Cloud Sync`).
- [ ] تجربة `npm run build && npm run stage --workspace=@edu-center/desktop` والتأكد من تشغيل الـ sidecar عبر Node 20 (`ELECTRON_RUN_AS_NODE=1`) بدون أخطاء.
- [ ] Commit.

### Task 9: واجهة المستخدم الكاملة والتحكم اللحظي في الشاشات
- [ ] بناء `whatsapp-connection-panel.tsx` (QR عبر `qrcode` + حالة حية + إيقاف طوارئ + إرسال تجريبي).
- [ ] بناء `whatsapp-anti-ban-settings-card.tsx` (كل مفاتيح الإشعارات + اختيار رقم المستلم + حدود الحماية والإحماء + مؤشر مستوى الأمان وميزانية الرسائل اليومية).
- [ ] بناء `whatsapp-queue-panel.tsx` (مراقبة الطابور والسجل + إيقاف/استئناف/إعادة محاولة/إلغاء).
- [ ] بناء `whatsapp-opt-outs-panel.tsx` (قائمة إيقاف الاستلام).
- [ ] تحديث `whatsapp-page.tsx` و`whatsapp-message-composer.tsx` (زر "إرسال تلقائي عبر الطابور" + تقدير الوقت + Spintax + زر "تذكير المتأخرات" + الإبقاء على الفتح اليدوي).
- [ ] إضافة Checkboxes اختيارية للموظف في:
  - `apps/web/src/features/finance/modals/collect-payment-modal.tsx` (إرسال إيصال السداد)
  - `apps/web/src/features/attendance/session-sheet-modal.tsx` (إرسال الغياب / إرسال الحضور)
  - `apps/web/src/features/finance/tabs/student-billing-tab.tsx` (زر تذكير المتأخرات للطلاب/المجموعة)
- [ ] كتابة وتشغيل اختبارات الواجهة و`tsc --noEmit`.
- [ ] Commit.

---

## 5. خطة الاختبار الميداني الآمن (Canary Rollout على رقم السنتر)

1. ربط رقم السنتر المخصص عبر QR من **جهاز السيرفر الرئيسي للسنتر فقط**.
2. ترك `warmupEnabled = true` لمدة أول أسبوعين (20 ← 40 ← 75 رسالة/يوم).
3. اختبار 5 رسائل تجريبية لأرقام الإدارة والتحقق من محاكاة الكتابة (`composing`) والتأخير العشوائي.
4. اختبار الرد بكلمة `"الغاء"` والتأكد من دخول الرقم تلقائياً لـ `whatsapp_opt_outs` وتخطي أي رسالة لاحقة (`SKIPPED_OPT_OUT`).
5. اختبار رقم غير مسجل على واتساب والتأكد من `SKIPPED_INVALID_PHONE`.
6. اختبار إغلاق البرنامج وإعادة فتحه أثناء وجود رسائل في الطابور والتأكد من عدم ضياع أو تكرار أي رسالة.
7. اختبار فصل الإنترنت ثم عودته والتأكد من عمل Backoff السليم وعدم توقف السيرفر أو شاشات الحضور/التحصيل.

---

## 6. سياسة الصلاحيات الافتراضية

| الدور | `WHATSAPP_VIEW` | `WHATSAPP_SEND` | `WHATSAPP_MANAGE` (الربط/الإعدادات/الطوارئ) |
|---|---|---|---|
| `OWNER` | ✅ | ✅ | ✅ |
| `MANAGER` | ✅ | ✅ | ✅ |
| `ASSISTANT` | ✅ | ✅ (حسب ما يسمح به المالك) | ❌ |
| `ACCOUNTANT` | ✅ | ✅ (إيصالات ومتأخرات) | ❌ |
| `ATTENDANCE_EMPLOYEE` | ❌ | اختيار الغياب/الحضور فقط وقت الحفظ (لو فعّلها المالك) | ❌ |
| `TEACHER` | ❌ | ❌ | ❌ |
