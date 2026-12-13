import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException, Injectable } from '@nestjs/common';
import { UpdateParentNotificationsConfigDto } from './dto/parent-notifications.dto';
import { assertSafeGatewayUrl } from './parent-gateway.client';
import {
  ParentNotificationsPublicConfig,
  ParentNotificationsStoredConfig,
} from './parent-notifications.types';

function maskSecret(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

@Injectable()
export class ParentNotificationsConfigService {
  private readonly configDir: string;
  private readonly configPath: string;

  constructor() {
    const storageRoot = process.env.STORAGE_ROOT_DIR || process.cwd();
    this.configDir = path.resolve(storageRoot, 'storage', 'parent-notifications');
    this.configPath = path.join(this.configDir, 'config.json');
  }

  private getEnvDefaults(): ParentNotificationsStoredConfig {
    return {
      enabled: process.env.PARENT_APP_ENABLED === 'true',
      gatewayUrl: (process.env.PARENT_GATEWAY_URL || '').trim().replace(/\/+$/, ''),
      gatewayApiKey: (process.env.PARENT_GATEWAY_API_KEY || '').trim(),
      tursoDatabaseUrl: (process.env.TURSO_DATABASE_URL || '').trim(),
      tursoAuthToken: (process.env.TURSO_AUTH_TOKEN || '').trim(),
      retentionDays: Number(process.env.PARENT_MESSAGE_RETENTION_DAYS || 30) || 30,
      autoNotifyAbsence: true,
      autoNotifyAttendance: false,
      autoNotifyPayment: true,
    };
  }

  loadConfig(): ParentNotificationsStoredConfig {
    const defaults = this.getEnvDefaults();
    try {
      if (!fs.existsSync(this.configPath)) {
        return defaults;
      }
      const parsed = JSON.parse(
        fs.readFileSync(this.configPath, 'utf-8'),
      ) as Partial<ParentNotificationsStoredConfig>;
      return {
        ...defaults,
        ...parsed,
        gatewayUrl: (parsed.gatewayUrl ?? defaults.gatewayUrl).trim().replace(/\/+$/, ''),
        gatewayApiKey: (parsed.gatewayApiKey ?? defaults.gatewayApiKey).trim(),
        tursoDatabaseUrl: (parsed.tursoDatabaseUrl ?? defaults.tursoDatabaseUrl).trim(),
        tursoAuthToken: (parsed.tursoAuthToken ?? defaults.tursoAuthToken).trim(),
        retentionDays: Math.max(
          7,
          Math.min(365, Math.trunc(Number(parsed.retentionDays ?? defaults.retentionDays) || 30)),
        ),
      };
    } catch {
      return defaults;
    }
  }

  saveConfig(dto: UpdateParentNotificationsConfigDto): ParentNotificationsStoredConfig {
    const current = this.loadConfig();
    const nextGatewayUrl =
      dto.gatewayUrl !== undefined
        ? dto.gatewayUrl.trim()
          ? assertSafeGatewayUrl(dto.gatewayUrl)
          : ''
        : current.gatewayUrl;

    const nextTursoUrl =
      dto.tursoDatabaseUrl !== undefined
        ? dto.tursoDatabaseUrl.trim()
        : current.tursoDatabaseUrl;

    if (
      nextTursoUrl &&
      !/^(libsql:\/\/|https:\/\/|file:)/i.test(nextTursoUrl)
    ) {
      throw new BadRequestException(
        'رابط قاعدة Turso SQLite يجب أن يبدأ بـ libsql:// أو https://',
      );
    }

    const next: ParentNotificationsStoredConfig = {
      enabled: dto.enabled ?? current.enabled,
      gatewayUrl: nextGatewayUrl,
      gatewayApiKey:
        dto.gatewayApiKey !== undefined && dto.gatewayApiKey.trim() !== ''
          ? dto.gatewayApiKey.trim()
          : current.gatewayApiKey,
      tursoDatabaseUrl: nextTursoUrl,
      tursoAuthToken:
        dto.tursoAuthToken !== undefined && dto.tursoAuthToken.trim() !== ''
          ? dto.tursoAuthToken.trim()
          : current.tursoAuthToken,
      retentionDays:
        dto.retentionDays !== undefined
          ? Math.max(7, Math.min(365, Math.trunc(dto.retentionDays)))
          : current.retentionDays,
      autoNotifyAbsence: dto.autoNotifyAbsence ?? current.autoNotifyAbsence,
      autoNotifyAttendance: dto.autoNotifyAttendance ?? current.autoNotifyAttendance,
      autoNotifyPayment: dto.autoNotifyPayment ?? current.autoNotifyPayment,
      updatedAt: new Date().toISOString(),
    };

    if (!fs.existsSync(this.configDir)) {
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    return next;
  }

  toPublicConfig(cfg: ParentNotificationsStoredConfig): ParentNotificationsPublicConfig {
    return {
      enabled: cfg.enabled,
      gatewayUrl: cfg.gatewayUrl,
      hasGatewayApiKey: Boolean(cfg.gatewayApiKey),
      gatewayApiKeyPreview: maskSecret(cfg.gatewayApiKey),
      tursoDatabaseUrl: cfg.tursoDatabaseUrl,
      hasTursoAuthToken: Boolean(cfg.tursoAuthToken),
      tursoAuthTokenPreview: maskSecret(cfg.tursoAuthToken),
      retentionDays: cfg.retentionDays,
      autoNotifyAbsence: cfg.autoNotifyAbsence,
      autoNotifyAttendance: cfg.autoNotifyAttendance,
      autoNotifyPayment: cfg.autoNotifyPayment,
      isConfigured: Boolean(cfg.gatewayUrl && cfg.gatewayApiKey),
      updatedAt: cfg.updatedAt,
    };
  }
}
