import { ChildProcess, spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { WhatsappMessagesRepository } from '../whatsapp-messages.repository';
import { WhatsappSettingsService } from '../whatsapp-settings.service';
import {
  SidecarNumberCheckResult,
  SidecarSendResult,
  WhatsappConnectionState,
} from '../whatsapp.types';

const OPT_OUT_KEYWORDS = [
  'الغاء',
  'إلغاء',
  'وقف',
  'توقف',
  'لا ترسل',
  'ممنوع',
  'stop',
  'unsubscribe',
];
const OPT_IN_KEYWORDS = ['تفعيل', 'اشتراك', 'استئناف', 'start'];

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export const BAILEYS_WORKER_HOST_OPTIONS = 'BAILEYS_WORKER_HOST_OPTIONS';

export interface BaileysWorkerHostOptions {
  spawnFn?: typeof spawn;
  sidecarPath?: string;
}

@Injectable()
export class BaileysWorkerHostService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BaileysWorkerHostService.name);
  private child: ChildProcess | null = null;
  private rl: readline.Interface | null = null;
  private pending = new Map<string, PendingRequest>();

  private state: WhatsappConnectionState = 'DISCONNECTED';
  private qr: string | null = null;
  private connectedPhone: string | null = null;
  private lastError: string | null = null;

  private readonly spawnFn: typeof spawn;
  private readonly customSidecarPath?: string;

  constructor(
    private readonly settingsService: WhatsappSettingsService,
    private readonly messagesRepo: WhatsappMessagesRepository,
    @Optional()
    @Inject(BAILEYS_WORKER_HOST_OPTIONS)
    options?: BaileysWorkerHostOptions,
  ) {
    this.spawnFn = options?.spawnFn ?? spawn;
    this.customSidecarPath = options?.sidecarPath;
  }

  getRuntimeSnapshot() {
    return {
      state: this.state,
      qr: this.qr,
      connectedPhone: this.connectedPhone,
      lastError: this.lastError,
    };
  }

  private getAuthDir(): string {
    const storageRoot = process.env.STORAGE_ROOT_DIR || process.cwd();
    return path.resolve(storageRoot, 'storage', 'whatsapp', 'auth');
  }

  onModuleInit(): void {
    void this.tryAutoReconnectOnStartup();
  }

  async tryAutoReconnectOnStartup(): Promise<void> {
    try {
      const credsFile = path.join(this.getAuthDir(), 'creds.json');
      if (!fs.existsSync(credsFile)) return;
      if (typeof this.settingsService.getSettings !== 'function') return;

      const settings = await this.settingsService.getSettings();
      if (settings.provider !== 'BAILEYS' || !settings.enabled || settings.isPaused) {
        return;
      }

      this.logger.log('Saved WhatsApp session found; auto-reconnecting Baileys sidecar...');
      await this.connect();
    } catch (err: any) {
      this.logger.warn(`WhatsApp auto-reconnect on startup skipped: ${err?.message ?? err}`);
    }
  }

  private resolveSidecarPath(): string | null {
    if (this.customSidecarPath) return this.customSidecarPath;
    const candidates = [
      process.env.WHATSAPP_SIDECAR_PATH,
      path.resolve(__dirname, 'baileys-sidecar.mjs'),
      path.resolve(__dirname, 'whatsapp-baileys-sidecar.mjs'),
      path.resolve(process.cwd(), 'dist', 'whatsapp-baileys-sidecar.mjs'),
      path.resolve(
        process.cwd(),
        'src',
        'modules',
        'whatsapp',
        'providers',
        'baileys-sidecar.mjs',
      ),
      path.resolve(
        process.cwd(),
        'apps',
        'api',
        'src',
        'modules',
        'whatsapp',
        'providers',
        'baileys-sidecar.mjs',
      ),
    ].filter((p): p is string => Boolean(p));

    return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  }

  private ensureProcess(): ChildProcess {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }

    const sidecarPath = this.resolveSidecarPath();
    if (!sidecarPath) {
      throw new Error('ملف محرك واتساب (baileys-sidecar.mjs) غير موجود');
    }

    const authDir = this.getAuthDir();

    const child = this.spawnFn(process.execPath, [sidecarPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        WHATSAPP_AUTH_DIR: authDir,
      },
      windowsHide: true,
    });

    this.child = child;
    if (child.stdout) {
      this.rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      this.rl.on('line', (line) => this.handleLine(line));
    }
    child.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf-8').trim();
      if (msg) {
        this.logger.warn(`[BaileysSidecar] ${msg.slice(0, 300)}`);
      }
    });
    child.on('exit', (code) => {
      this.logger.warn(`Baileys sidecar exited with code ${code ?? 'null'}`);
      this.rejectAllPending(new Error('انقطع اتصال محرك واتساب المحلي'));
      if (this.child === child) {
        this.child = null;
        this.rl?.close();
        this.rl = null;
        if (this.state !== 'PAUSED_RISK') {
          this.state = 'DISCONNECTED';
          this.qr = null;
        }
      }
    });

    return child;
  }

  private rejectAllPending(err: Error): void {
    for (const [reqId, pending] of this.pending.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pending.delete(reqId);
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof payload.reqId === 'string') {
      const pending = this.pending.get(payload.reqId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(payload.reqId);
        pending.resolve(payload);
      }
      return;
    }

    if (payload.event === 'status') {
      void this.handleStatusEvent(payload);
    } else if (payload.event === 'inboundMessage') {
      void this.handleInboundMessage(
        String(payload.phone ?? ''),
        String(payload.text ?? ''),
      );
    }
  }

  private async handleStatusEvent(payload: Record<string, unknown>): Promise<void> {
    const nextState = String(payload.state ?? 'DISCONNECTED') as WhatsappConnectionState;
    this.state = nextState;

    if (payload.qr !== undefined) {
      this.qr = typeof payload.qr === 'string' && payload.qr ? payload.qr : null;
    }

    if (nextState === 'CONNECTED') {
      this.lastError = null;
      this.qr = null;
      const phone = typeof payload.phone === 'string' ? payload.phone.trim() : '';
      if (phone) {
        this.connectedPhone = phone;
        await this.settingsService.markConnectedPhone(phone).catch(() => undefined);
      }
      return;
    }

    if (nextState === 'PAUSED_RISK') {
      const reason =
        typeof payload.reason === 'string' && payload.reason.trim()
          ? payload.reason.trim()
          : 'تم إيقاف واتساب مؤقتاً لحماية الرقم من الحظر';
      this.lastError = reason;
      this.qr = null;
      await this.settingsService.setPaused(true, reason).catch(() => undefined);
      return;
    }

    if (typeof payload.reason === 'string' && payload.reason.trim()) {
      this.lastError = payload.reason.trim();
    }
  }

  private async handleInboundMessage(phone: string, text: string): Promise<void> {
    const cleanPhone = phone.replace(/\D/g, '');
    const normalizedText = text.trim().toLowerCase();
    if (!cleanPhone || !normalizedText) return;

    const isOptOut = OPT_OUT_KEYWORDS.some(
      (kw) => normalizedText === kw || normalizedText.startsWith(`${kw} `),
    );
    if (isOptOut) {
      await this.messagesRepo
        .upsertOptOut({
          phone: cleanPhone,
          reason: 'USER_REPLY_STOP',
          sourceMessage: text.slice(0, 200),
        })
        .catch(() => undefined);
      this.logger.log(`Auto opt-out registered for ${cleanPhone}`);
      return;
    }

    const isOptIn = OPT_IN_KEYWORDS.some(
      (kw) => normalizedText === kw || normalizedText.startsWith(`${kw} `),
    );
    if (isOptIn) {
      await this.messagesRepo.removeOptOut(cleanPhone).catch(() => undefined);
      this.logger.log(`Auto opt-in restored for ${cleanPhone}`);
    }
  }

  private sendCommand(
    action: string,
    payload?: Record<string, unknown>,
    timeoutMs = 20_000,
  ): Promise<Record<string, unknown>> {
    const child = this.ensureProcess();
    const stdin = child.stdin;
    if (!stdin || stdin.destroyed) {
      return Promise.reject(new Error('قناة التواصل مع محرك واتساب مغلقة'));
    }

    const reqId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`انتهت مهلة تنفيذ أمر واتساب (${action})`));
      }, timeoutMs);

      this.pending.set(reqId, { resolve, reject, timer });
      stdin.write(`${JSON.stringify({ reqId, action, payload })}\n`, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(reqId);
          reject(err);
        }
      });
    });
  }

  async connect(): Promise<void> {
    this.lastError = null;
    await this.sendCommand('connect', undefined, 15_000);
  }

  async disconnect(): Promise<void> {
    if (!this.child) {
      this.state = 'DISCONNECTED';
      this.qr = null;
      return;
    }
    await this.sendCommand('disconnect', undefined, 10_000).catch(() => undefined);
    this.state = 'DISCONNECTED';
    this.qr = null;
  }

  async logout(): Promise<void> {
    if (this.child) {
      await this.sendCommand('logout', undefined, 15_000).catch(() => undefined);
    } else {
      const authDir = this.getAuthDir();
      await fs.promises.rm(authDir, { recursive: true, force: true }).catch(() => undefined);
    }
    this.state = 'DISCONNECTED';
    this.qr = null;
    this.connectedPhone = null;
  }

  async checkNumber(phone: string): Promise<SidecarNumberCheckResult> {
    try {
      const res = await this.sendCommand('checkNumber', { phone }, 15_000);
      if (!res.ok) {
        return {
          exists: false,
          error: typeof res.error === 'string' ? res.error : undefined,
          isRiskError: Boolean(res.isRiskError),
        };
      }
      return {
        exists: Boolean(res.exists),
        jid: typeof res.jid === 'string' ? res.jid : null,
      };
    } catch (err: any) {
      return { exists: false, error: err?.message ?? 'تعذر فحص الرقم' };
    }
  }

  async sendPresence(
    phone: string,
    type: 'composing' | 'paused',
    jid?: string | null,
  ): Promise<void> {
    await this.sendCommand('sendPresence', { phone, type, jid }, 5_000).catch(
      () => undefined,
    );
  }

  async sendText(
    phone: string,
    text: string,
    jid?: string | null,
  ): Promise<SidecarSendResult> {
    try {
      const res = await this.sendCommand('sendText', { phone, text, jid }, 25_000);
      return {
        success: Boolean(res.success),
        messageId: typeof res.messageId === 'string' ? res.messageId : undefined,
        error: typeof res.error === 'string' ? res.error : undefined,
        code:
          typeof res.code === 'number' || typeof res.code === 'string'
            ? res.code
            : undefined,
        isRiskError: Boolean(res.isRiskError),
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message ?? 'تعذر إرسال الرسالة عبر محرك واتساب',
      };
    }
  }

  async onModuleDestroy(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = null;
    this.rl?.close();
    this.rl = null;
    this.rejectAllPending(new Error('جاري إيقاف الخادم'));
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    if (child.exitCode !== null) {
      return;
    }
    await new Promise<void>((resolve) => {
      const forceKill = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(forceKill);
        resolve();
      });
    });
  }
}
