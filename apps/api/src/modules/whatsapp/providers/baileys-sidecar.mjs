import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  jidNormalizedUser,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';

const logger = pino({ level: 'silent' });
const AUTH_DIR = path.resolve(
  process.env.WHATSAPP_AUTH_DIR ||
    path.join(process.env.STORAGE_ROOT_DIR || process.cwd(), 'storage', 'whatsapp', 'auth'),
);

let sock = null;
let connectionState = 'DISCONNECTED';
let manualDisconnect = false;
let connectingPromise = null;
let reconnectTimer = null;
let reconnectAttempt = 0;

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function setState(nextState, extra = {}) {
  connectionState = nextState;
  emit({ event: 'status', state: nextState, ...extra });
}

function extractPhoneFromJid(jid) {
  if (!jid || typeof jid !== 'string') return '';
  const normalized = jidNormalizedUser(jid);
  const userPart = normalized.split('@')[0] || '';
  return userPart.split(':')[0].replace(/\D/g, '');
}

function extractMessageText(message) {
  if (!message || typeof message !== 'object') return '';
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    ''
  ).trim();
}

function classifyDisconnectError(statusCode, rawMessage) {
  const msg = String(rawMessage || '');
  const code = Number(statusCode || 0);
  const isRisk =
    code === DisconnectReason.loggedOut ||
    code === DisconnectReason.forbidden ||
    code === DisconnectReason.connectionReplaced ||
    code === DisconnectReason.badSession ||
    code === 401 ||
    code === 403 ||
    code === 429 ||
    /rate.?overlimit|forbidden|logged.?out|banned|blocked|temporarily/i.test(msg);

  return { code, isRiskError: isRisk };
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (manualDisconnect || reconnectTimer) return;
  reconnectAttempt += 1;
  if (reconnectAttempt > 5) {
    setState('PAUSED_RISK', {
      reason: 'تكرر انقطاع الاتصال بواتساب 5 مرات — تم إيقاف إعادة الاتصال التلقائي لحماية الرقم',
      isRiskError: true,
    });
    return;
  }
  const baseMs = Math.min(300_000, 5_000 * Math.pow(3, reconnectAttempt - 1));
  const jitterMs = Math.round(Math.random() * 2_500);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectSocket();
  }, baseMs + jitterMs);
}

async function connectSocket() {
  if (connectingPromise) return connectingPromise;
  manualDisconnect = false;
  clearReconnectTimer();

  connectingPromise = (async () => {
    try {
      await fs.promises.mkdir(AUTH_DIR, { recursive: true, mode: 0o700 });
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

      let version;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        version = undefined;
      }

      setState('CONNECTING');

      const nextSock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: Browsers.windows('Desktop'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 25_000,
        defaultQueryTimeoutMs: 20_000,
      });

      sock = nextSock;
      nextSock.ev.on('creds.update', saveCreds);

      nextSock.ev.on('connection.update', (update) => {
        if (sock !== nextSock) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          setState('QR_READY', { qr });
        }

        if (connection === 'open') {
          reconnectAttempt = 0;
          const phone = extractPhoneFromJid(nextSock.user?.id || '');
          setState('CONNECTED', { phone: phone || null, qr: null });
        }

        if (connection === 'close') {
          sock = null;
          const errObj = lastDisconnect?.error;
          const statusCode =
            errObj?.output?.statusCode ?? errObj?.statusCode ?? 0;
          const errMessage = errObj?.message || 'تم إغلاق الاتصال بواتساب';
          const { code, isRiskError } = classifyDisconnectError(statusCode, errMessage);

          if (manualDisconnect) {
            setState('DISCONNECTED', { qr: null });
            return;
          }

          if (code === DisconnectReason.restartRequired) {
            setState('CONNECTING');
            void connectSocket();
            return;
          }

          if (isRiskError) {
            manualDisconnect = true;
            setState('PAUSED_RISK', {
              code,
              isRiskError: true,
              reason:
                code === DisconnectReason.loggedOut || code === 401
                  ? 'تم تسجيل الخروج من جلسة واتساب — أعد مسح QR لاستئناف الإرسال'
                  : code === DisconnectReason.connectionReplaced || code === 440
                    ? 'تم فتح جلسة واتساب من جهاز آخر — تأكد من عدم تشغيل جلستين معاً'
                    : `تم إيقاف الإرسال لحماية الرقم (كود: ${code || 'RISK'})`,
              qr: null,
            });
            return;
          }

          setState('DISCONNECTED', { code, reason: errMessage, qr: null });
          scheduleReconnect();
        }
      });

      nextSock.ev.on('messages.upsert', (upsert) => {
        if (upsert.type !== 'notify' || !Array.isArray(upsert.messages)) return;
        for (const msg of upsert.messages) {
          const remoteJid = msg?.key?.remoteJid || '';
          if (
            msg?.key?.fromMe ||
            !remoteJid ||
            isJidGroup(remoteJid) ||
            isJidBroadcast(remoteJid) ||
            isJidNewsletter(remoteJid) ||
            isJidStatusBroadcast(remoteJid)
          ) {
            continue;
          }
          const text = extractMessageText(msg.message);
          const phone = extractPhoneFromJid(remoteJid);
          if (phone && text) {
            emit({ event: 'inboundMessage', phone, text });
          }
        }
      });
    } catch (err) {
      sock = null;
      setState('DISCONNECTED', {
        reason: err?.message || 'تعذر بدء اتصال واتساب',
        qr: null,
      });
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}

async function disconnectSocket(wipeAuth = false) {
  manualDisconnect = true;
  clearReconnectTimer();
  const active = sock;
  sock = null;

  if (active) {
    try {
      if (wipeAuth) {
        await active.logout();
      } else {
        active.end(undefined);
      }
    } catch {
      // Best-effort cleanup
    }
  }

  if (wipeAuth) {
    try {
      await fs.promises.rm(AUTH_DIR, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  reconnectAttempt = 0;
  setState('DISCONNECTED', { qr: null });
}

function toSafeJid(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

async function handleCommand(cmd) {
  const { reqId, action, payload } = cmd || {};
  const reply = (data) => emit({ reqId, ...data });

  try {
    switch (action) {
      case 'ping':
        return reply({ ok: true, state: connectionState });

      case 'connect':
        void connectSocket();
        return reply({ ok: true });

      case 'disconnect':
        await disconnectSocket(false);
        return reply({ ok: true });

      case 'logout':
        await disconnectSocket(true);
        return reply({ ok: true });

      case 'checkNumber': {
        if (!sock || connectionState !== 'CONNECTED') {
          return reply({ ok: false, exists: false, error: 'واتساب غير متصل حالياً' });
        }
        const jid = toSafeJid(payload?.phone);
        if (!jid) {
          return reply({ ok: true, exists: false, jid: null });
        }
        const results = await sock.onWhatsApp(jid);
        const match = Array.isArray(results) ? results[0] : null;
        return reply({
          ok: true,
          exists: Boolean(match?.exists),
          jid: match?.jid || (match?.exists ? jid : null),
        });
      }

      case 'sendPresence': {
        if (!sock || connectionState !== 'CONNECTED') {
          return reply({ ok: false });
        }
        const targetJid = payload?.jid || toSafeJid(payload?.phone);
        const type = payload?.type === 'paused' ? 'paused' : 'composing';
        if (targetJid) {
          await sock.sendPresenceUpdate(type, targetJid);
        }
        return reply({ ok: true });
      }

      case 'sendText': {
        if (!sock || connectionState !== 'CONNECTED') {
          return reply({
            ok: false,
            success: false,
            error: 'واتساب غير متصل حالياً',
          });
        }
        const targetJid = payload?.jid || toSafeJid(payload?.phone);
        const text = String(payload?.text || '').trim();
        if (!targetJid || !text) {
          return reply({
            ok: false,
            success: false,
            error: 'بيانات المستلم أو نص الرسالة غير صالحة',
          });
        }
        const sent = await sock.sendMessage(targetJid, { text });
        return reply({
          ok: true,
          success: true,
          messageId: sent?.key?.id || null,
        });
      }

      default:
        return reply({ ok: false, error: `Unknown command: ${String(action)}` });
    }
  } catch (err) {
    const statusCode = err?.output?.statusCode ?? err?.statusCode ?? 0;
    const msg = err?.message || 'حدث خطأ أثناء تنفيذ أمر واتساب';
    const { code, isRiskError } = classifyDisconnectError(statusCode, msg);
    return reply({
      ok: false,
      success: false,
      error: msg,
      code,
      isRiskError,
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    void handleCommand(parsed);
  } catch {
    // Ignore malformed lines
  }
});

const shutdown = async () => {
  await disconnectSocket(false);
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
process.stdin.on('close', () => void shutdown());

emit({ event: 'ready', state: connectionState });
