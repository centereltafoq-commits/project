import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { describe, expect, it, vi } from 'vitest';
import { BaileysWorkerHostService } from './baileys-worker-host.service';

function createFakeChild() {
  const proc = new EventEmitter() as any;
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.stdin = new PassThrough();
  proc.killed = false;
  proc.exitCode = null;
  proc.kill = vi.fn(() => {
    proc.killed = true;
    proc.exitCode = 0;
    proc.emit('exit', 0);
  });
  return proc;
}

describe('BaileysWorkerHostService', () => {
  it('handles QR_READY, CONNECTED, PAUSED_RISK, and inbound STOP opt-out events', async () => {
    const fakeChild = createFakeChild();
    const spawnFn = vi.fn().mockReturnValue(fakeChild);
    const settingsService = {
      markConnectedPhone: vi.fn().mockResolvedValue(undefined),
      setPaused: vi.fn().mockResolvedValue(undefined),
    };
    const messagesRepo = {
      upsertOptOut: vi.fn().mockResolvedValue(undefined),
      removeOptOut: vi.fn().mockResolvedValue(true),
    };

    const host = new BaileysWorkerHostService(
      settingsService as never,
      messagesRepo as never,
      { spawnFn, sidecarPath: '/fake/baileys-sidecar.mjs' },
    );

    const written: string[] = [];
    fakeChild.stdin.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8').trim();
      written.push(line);
      const parsed = JSON.parse(line);
      fakeChild.stdout.write(`${JSON.stringify({ reqId: parsed.reqId, ok: true, success: true, messageId: 'msg-1' })}\n`);
    });

    await host.connect();
    expect(spawnFn).toHaveBeenCalledTimes(1);

    fakeChild.stdout.write(`${JSON.stringify({ event: 'status', state: 'QR_READY', qr: 'RAW-QR-DATA' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getRuntimeSnapshot().state).toBe('QR_READY');
    expect(host.getRuntimeSnapshot().qr).toBe('RAW-QR-DATA');

    fakeChild.stdout.write(`${JSON.stringify({ event: 'status', state: 'CONNECTED', phone: '201012345678' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getRuntimeSnapshot().state).toBe('CONNECTED');
    expect(settingsService.markConnectedPhone).toHaveBeenCalledWith('201012345678');

    const sent = await host.sendText('201099999999', 'مرحباً');
    expect(sent).toMatchObject({ success: true, messageId: 'msg-1', isRiskError: false });

    fakeChild.stdout.write(`${JSON.stringify({ event: 'inboundMessage', phone: '201055555555', text: 'الغاء' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    expect(messagesRepo.upsertOptOut).toHaveBeenCalledWith({
      phone: '201055555555',
      reason: 'USER_REPLY_STOP',
      sourceMessage: 'الغاء',
    });

    fakeChild.stdout.write(`${JSON.stringify({ event: 'inboundMessage', phone: '201055555555', text: 'تفعيل' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    expect(messagesRepo.removeOptOut).toHaveBeenCalledWith('201055555555');

    fakeChild.stdout.write(`${JSON.stringify({ event: 'status', state: 'PAUSED_RISK', reason: 'loggedOut' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    expect(host.getRuntimeSnapshot().state).toBe('PAUSED_RISK');
    expect(settingsService.setPaused).toHaveBeenCalledWith(true, 'loggedOut');

    await host.onModuleDestroy();
  });

  it('auto-reconnects on startup when saved creds.json exists and BAILEYS is enabled', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autoreconnect-'));
    const prevStorageRoot = process.env.STORAGE_ROOT_DIR;
    process.env.STORAGE_ROOT_DIR = tmpRoot;

    try {
      const authDir = path.join(tmpRoot, 'storage', 'whatsapp', 'auth');
      fs.mkdirSync(authDir, { recursive: true });
      fs.writeFileSync(path.join(authDir, 'creds.json'), '{}', 'utf8');

      const fakeChild = createFakeChild();
      fakeChild.stdin.on('data', (chunk: Buffer) => {
        const parsed = JSON.parse(chunk.toString('utf8').trim());
        fakeChild.stdout.write(`${JSON.stringify({ reqId: parsed.reqId, ok: true })}\n`);
      });

      const spawnFn = vi.fn().mockReturnValue(fakeChild);
      const settingsService = {
        getSettings: vi.fn().mockResolvedValue({
          provider: 'BAILEYS',
          enabled: true,
          isPaused: false,
        }),
      };

      const host = new BaileysWorkerHostService(
        settingsService as never,
        {} as never,
        { spawnFn, sidecarPath: '/fake/baileys-sidecar.mjs' },
      );

      await host.tryAutoReconnectOnStartup();
      expect(spawnFn).toHaveBeenCalledTimes(1);

      await host.onModuleDestroy();
    } finally {
      if (prevStorageRoot === undefined) delete process.env.STORAGE_ROOT_DIR;
      else process.env.STORAGE_ROOT_DIR = prevStorageRoot;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
