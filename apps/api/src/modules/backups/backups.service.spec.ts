import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { BackupsService } from './backups.service';

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return { ...actual, spawn: vi.fn() };
});

function mockPsqlProcess(exitCode: number, stderrMessage = '') {
  const child = new EventEmitter() as any;
  child.stdin = {
    on: vi.fn().mockReturnThis(),
    end: vi.fn(() =>
      queueMicrotask(() => {
        if (stderrMessage) child.stderr.emit('data', Buffer.from(stderrMessage));
        child.emit('close', exitCode);
      })),
  };
  child.stderr = new EventEmitter();

  vi.mocked(spawn).mockReturnValue(child);
  return child;
}

describe('BackupsService - Upload & Integrity', () => {
  let service: BackupsService;
  let mockRepo: any;
  let mockUsersRepo: any;
  let mockCache: any;
  let mockConfig: any;
  let mockAudit: any;
  let tempTestDir: string;

  beforeEach(() => {
    tempTestDir = path.resolve(process.cwd(), 'storage', 'test-backups-' + Date.now());
    if (!fs.existsSync(tempTestDir)) {
      fs.mkdirSync(tempTestDir, { recursive: true });
    }

    mockRepo = {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      listRecords: vi.fn(),
      createRecord: vi.fn().mockImplementation((data) => Promise.resolve({ id: 'rec-test-1', ...data })),
      findRecordById: vi.fn(),
      updateRecord: vi.fn(),
    };

    mockUsersRepo = {
      findPasswordHashById: vi.fn(),
    };

    mockCache = {
      invalidatePrefix: vi.fn(),
    };

    mockConfig = {
      getOrThrow: vi.fn().mockReturnValue('postgres://user:pass@localhost:5432/edu_center'),
    };

    mockAudit = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    service = new BackupsService(
      mockRepo,
      {} as any,
      {} as any,
      mockUsersRepo,
      mockConfig,
      mockCache,
      mockAudit,
    );

    // Override storageDir to our test temp directory
    (service as any).storageDir = tempTestDir;
  });

  afterEach(() => {
    if (fs.existsSync(tempTestDir)) {
      fs.rmSync(tempTestDir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported file extensions', async () => {
    const invalidFile = {
      originalname: 'document.pdf',
      buffer: Buffer.from('some-content'),
    } as any;

    await expect(service.uploadBackupFile(invalidFile)).rejects.toThrow(BadRequestException);
  });

  it('accepts and automatically gzips plain .sql backup file', async () => {
    const sqlContent = 'CREATE TABLE test (id int); INSERT INTO test VALUES (1);';
    const sqlFile = {
      originalname: 'database_dump.sql',
      buffer: Buffer.from(sqlContent, 'utf-8'),
    } as any;

    const record = await service.uploadBackupFile(sqlFile, 'actor-1');

    expect(record).toBeDefined();
    expect(record.triggerType).toBe('UPLOADED');
    expect(record.fileName).toMatch(/^upload-database_dump-.*\.sql\.gz$/);
    expect(record.checksum).toHaveLength(64);
    expect(fs.existsSync(record.filePath)).toBe(true);

    // Verify file on disk is valid gzip that decompresses to our SQL
    const fileBytes = fs.readFileSync(record.filePath);
    const decompressed = zlib.gunzipSync(fileBytes).toString('utf-8');
    expect(decompressed).toBe(sqlContent);
  });

  it('accepts already gzipped .sql.gz backup file without double-compressing', async () => {
    const sqlContent = 'SELECT 42;';
    const gzippedBuffer = zlib.gzipSync(Buffer.from(sqlContent, 'utf-8'));
    const gzFile = {
      originalname: 'backup_export.sql.gz',
      buffer: gzippedBuffer,
    } as any;

    const record = await service.uploadBackupFile(gzFile, 'actor-2');

    expect(record).toBeDefined();
    expect(record.triggerType).toBe('UPLOADED');
    expect(record.checksum).toHaveLength(64);

    const fileBytes = fs.readFileSync(record.filePath);
    const decompressed = zlib.gunzipSync(fileBytes).toString('utf-8');
    expect(decompressed).toBe(sqlContent);
  });

  it('rejects .sql.gz with missing gzip magic bytes', async () => {
    const invalidGz = {
      originalname: 'fake_archive.sql.gz',
      buffer: Buffer.from('this is plain text not gzip'),
    } as any;

    await expect(service.uploadBackupFile(invalidGz)).rejects.toThrow(
      'ملف النسخة المضغوطة (.sql.gz) تالف أو غير صالح. الملف لا يحتوي على بيانات Gzip صحيحة',
    );
  });

  it('rejects corrupted or truncated .sql.gz files', async () => {
    // Starts with gzip magic bytes 0x1f, 0x8b but followed by garbage
    const corruptedGz = {
      originalname: 'corrupt.sql.gz',
      buffer: Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x12, 0x34]),
    } as any;

    await expect(service.uploadBackupFile(corruptedGz)).rejects.toThrow(
      /فشل التحقق من سلامة الملف المضغوط/,
    );
  });

  it('rejects binary executable files disguised as .sql', async () => {
    const binaryData = Buffer.concat([
      Buffer.from('MZ'),
      Buffer.from([0x00, 0x00, 0x01, 0x00]),
      Buffer.from('Fake executable'),
    ]);
    const binaryFile = {
      originalname: 'malicious.sql',
      buffer: binaryData,
    } as any;

    await expect(service.uploadBackupFile(binaryFile)).rejects.toThrow(
      'محتوى ملف SQL غير صالح. الملف يبدو أنه ملف ثنائي تنفيذي وليس ملف نصي لأوامر SQL',
    );
  });

  it('rejects gzipped archive that does not contain SQL statements', async () => {
    const nonSqlGz = {
      originalname: 'random_text.sql.gz',
      buffer: zlib.gzipSync(Buffer.from('hello world, just plain text without any sql statements')),
    } as any;

    await expect(service.uploadBackupFile(nonSqlGz)).rejects.toThrow(
      'ملف النسخة الاحتياطية لا يحتوي على أوامر SQL صالحة لقاعدة البيانات',
    );
  });

  it('rejects empty or whitespace-only .sql files', async () => {
    const emptyFile = {
      originalname: 'empty.sql',
      buffer: Buffer.from('   \n\t  '),
    } as any;

    await expect(service.uploadBackupFile(emptyFile)).rejects.toThrow(
      'ملف SQL فارغ ولا يحتوي على أوامر قاعدة البيانات',
    );
  });

  it('rejects restoreBackup when status is FAILED or IN_PROGRESS', async () => {
    service.verifyAdminPassword = vi.fn().mockResolvedValue(undefined as never);
    mockRepo.findRecordById.mockResolvedValue({
      id: 'rec-failed-1',
      fileName: 'failed.sql.gz',
      filePath: path.join(tempTestDir, 'failed.sql.gz'),
      status: 'FAILED',
    });

    await expect(
      service.restoreBackup('rec-failed-1', 'password123', 'admin-id'),
    ).rejects.toThrow(/لا يمكن استعادة نسخة احتياطية غير مكتملة أو فاشلة/);
  });

  it('upgrades DROP TABLE IF EXISTS and schema statements safely during restore prep', () => {
    const sql = [
      'SET transaction_timeout = 0;',
      'DROP SCHEMA IF EXISTS drizzle;',
      'CREATE SCHEMA drizzle;',
      'DROP TABLE IF EXISTS public.system_settings;',
      'CREATE TABLE public.system_settings ();',
    ].join('\n');
    const prepared = (service as any).prepareRestoreSql(sql);
    expect(prepared).not.toContain('transaction_timeout');
    expect(prepared).toContain('DROP SCHEMA IF EXISTS drizzle CASCADE;');
    expect(prepared).toContain('CREATE SCHEMA IF NOT EXISTS drizzle;');
    expect(prepared).toContain('DROP TABLE IF EXISTS public.system_settings CASCADE;');
  });

  it('runs SQL restore in a single transaction and stops on the first SQL error', async () => {
    const testFile = path.join(tempTestDir, 'restore-atomic.sql.gz');
    fs.writeFileSync(testFile, zlib.gzipSync(Buffer.from('SELECT 42;')));
    mockPsqlProcess(0);

    await (service as any).executeRestore(testFile);

    const [command, args] = vi.mocked(spawn).mock.calls[0]!;
    expect(command).toBe((service as any).psqlPath);
    expect(args).toEqual([
      '-X',
      '--single-transaction',
      '-v',
      'ON_ERROR_STOP=1',
      '-f',
      '-',
      '-d',
      'postgres://user:pass@localhost:5432/edu_center',
    ]);
  });

  it('rejects an unsuccessful psql exit even without a parsed SQL error line', async () => {
    const testFile = path.join(tempTestDir, 'restore-failed-exit.sql.gz');
    fs.writeFileSync(testFile, zlib.gzipSync(Buffer.from('SELECT 42;')));
    mockPsqlProcess(3, 'psql: error: restore stopped');

    await expect((service as any).executeRestore(testFile)).rejects.toThrow(
      /restore stopped/,
    );
  });

  it('rejects restoreBackup when checksum does not match', async () => {
    service.verifyAdminPassword = vi.fn().mockResolvedValue(undefined as never);

    const testFile = path.join(tempTestDir, 'test-checksum.sql.gz');
    fs.writeFileSync(testFile, zlib.gzipSync(Buffer.from('SELECT 1;')));

    mockRepo.findRecordById.mockResolvedValue({
      id: 'rec-checksum-1',
      fileName: 'test-checksum.sql.gz',
      filePath: testFile,
      checksum: 'different-checksum-than-actual',
    });

    await expect(
      service.restoreBackup('rec-checksum-1', 'password123', 'admin-id'),
    ).rejects.toThrow(/فشل التحقق من تطابق كود التشفير \(Checksum\)/);
  });

  it('upgrades ALTER TABLE DROP CONSTRAINT statements to CASCADE and prepends public-table cleanup for full dumps', () => {
    const dumpSql = [
      'SET statement_timeout = 0;',
      'ALTER TABLE IF EXISTS ONLY public.users DROP CONSTRAINT IF EXISTS users_pkey;',
      'DROP TABLE IF EXISTS public.users;',
      'CREATE TABLE public.users (id uuid PRIMARY KEY);',
    ].join('\n');

    const prepared = (service as any).prepareRestoreSql(dumpSql);
    expect(prepared).toContain(
      'ALTER TABLE IF EXISTS ONLY public.users DROP CONSTRAINT IF EXISTS users_pkey CASCADE;',
    );
    expect(prepared).toContain('SELECT tablename FROM pg_tables WHERE schemaname = \'public\'');
    expect(prepared).not.toContain('CASCADE CASCADE');
  });

  it('runs post-restore database migrations immediately after executeRestore and before mergeCatalog', async () => {
    const callOrder: string[] = [];
    mockRepo.getCatalog = vi.fn().mockResolvedValue([]);
    mockRepo.mergeCatalog = vi.fn().mockImplementation(async () => {
      callOrder.push('mergeCatalog');
    });
    mockRepo.findInProgressRecords = vi.fn().mockResolvedValue([]);

    (service as any).executeRestore = vi.fn().mockImplementation(async () => {
      callOrder.push('executeRestore');
    });
    (service as any).runPostRestoreMigrations = vi.fn().mockImplementation(async () => {
      callOrder.push('runPostRestoreMigrations');
    });

    await (service as any).restoreDatabase('/tmp/older-snapshot.sql.gz');

    expect((service as any).runPostRestoreMigrations).toHaveBeenCalledWith(
      'postgres://user:pass@localhost:5432/edu_center',
    );
    expect(callOrder).toEqual(['executeRestore', 'runPostRestoreMigrations', 'mergeCatalog']);
  });

  it('ignores Windows EOF/ECONNRESET pipe errors on psql stdin so close handler returns a clear BadRequestException', async () => {
    const testFile = path.join(tempTestDir, 'restore-win-eof.sql.gz');
    fs.writeFileSync(testFile, zlib.gzipSync(Buffer.from('SELECT 42;')));

    const child = new EventEmitter() as any;
    const stdinEmitter = new EventEmitter() as any;
    stdinEmitter.end = vi.fn(() => {
      queueMicrotask(() => {
        const pipeErr = Object.assign(new Error('write EOF'), { code: 'EOF' });
        stdinEmitter.emit('error', pipeErr);
        child.stderr.emit('data', Buffer.from('ERROR: cannot drop constraint users_pkey'));
        child.emit('close', 3);
      });
    });
    child.stdin = stdinEmitter;
    child.stderr = new EventEmitter();
    vi.mocked(spawn).mockReturnValue(child);

    await expect((service as any).executeRestore(testFile)).rejects.toThrow(BadRequestException);
    await expect((service as any).executeRestore(testFile)).rejects.toThrow(/cannot drop constraint/);
  });
});
