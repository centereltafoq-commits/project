import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  WHATSAPP_MESSAGE_CATEGORIES,
  WHATSAPP_MESSAGE_STATUSES,
  WHATSAPP_PHONE_PREFERENCES,
  WHATSAPP_PROVIDERS,
  WhatsappMessageCategory,
  WhatsappMessageStatus,
  WhatsappPhonePreference,
  WhatsappProviderType,
} from '../whatsapp.types';

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export class UpdateWhatsappSettingsDto {
  @IsOptional()
  @IsIn(WHATSAPP_PROVIDERS, { message: 'نوع مزوّد واتساب غير مدعوم' })
  provider?: WhatsappProviderType;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  warmupEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10, { message: 'الحد اليومي يجب ألا يقل عن 10 رسائل' })
  @Max(300, { message: 'الحد اليومي الآمن للرقم المجاني يجب ألا يتجاوز 300 رسالة' })
  dailyLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(3, { message: 'الحد الساعي يجب ألا يقل عن 3 رسائل' })
  @Max(60, { message: 'الحد الساعي يجب ألا يتجاوز 60 رسالة' })
  hourlyLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5, { message: 'أقل فاصل زمني يجب ألا يقل عن 5 ثوانٍ لحماية الرقم' })
  @Max(300)
  minDelaySec?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(8)
  @Max(600)
  maxDelaySec?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(50)
  batchSize?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(3600)
  batchCooldownMinSec?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(7200)
  batchCooldownMaxSec?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  allowedStartHour?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  allowedEndHour?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  typingSimulationEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10080)
  categoryCooldownMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  overdueCooldownHours?: number;

  @IsOptional()
  @IsIn(WHATSAPP_PHONE_PREFERENCES)
  recipientPhonePreference?: WhatsappPhonePreference;

  @IsOptional()
  @IsBoolean()
  autoNotifyAbsence?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNotifyAttendance?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNotifyPayment?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNotifyScheduleChange?: boolean;

  @IsOptional()
  @IsBoolean()
  autoOverdueEnabled?: boolean;

  @IsOptional()
  @Matches(TIME_HH_MM_REGEX, { message: 'وقت تذكير المتأخرات يجب أن يكون بصيغة HH:mm' })
  autoOverdueTime?: string;

  @IsOptional()
  @IsBoolean()
  allowOperatorOverride?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(365)
  retentionDays?: number;
}

export class TestSendWhatsappDto {
  @IsString({ message: 'رقم الهاتف التجريبي مطلوب' })
  @MinLength(8)
  @MaxLength(32)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

export class PauseWhatsappDto {
  @IsOptional()
  @IsString()
  @MaxLength(250)
  reason?: string;
}

export class EnqueueSingleWhatsappDto {
  @IsString({ message: 'رقم الهاتف مطلوب' })
  @MinLength(8)
  @MaxLength(32)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  recipientName?: string;

  @IsOptional()
  @IsUUID('4')
  studentId?: string;

  @IsOptional()
  @IsUUID('4')
  groupId?: string;

  @IsOptional()
  @IsIn(WHATSAPP_MESSAGE_CATEGORIES)
  category?: WhatsappMessageCategory;

  @IsString({ message: 'نص الرسالة مطلوب' })
  @MinLength(2)
  @MaxLength(2000)
  message: string;

  @IsOptional()
  @IsBoolean()
  bypassCooldown?: boolean;
}

export class EnqueueBatchRecipientItemDto {
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  recipientName?: string;

  @IsOptional()
  @IsUUID('4')
  studentId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  message: string;
}

export class EnqueueBatchWhatsappDto {
  @IsOptional()
  @IsUUID('4')
  groupId?: string;

  @IsOptional()
  @IsIn(WHATSAPP_MESSAGE_CATEGORIES)
  category?: WhatsappMessageCategory;

  @IsArray()
  @ArrayMinSize(1, { message: 'يجب تحديد مستلم واحد على الأقل' })
  @ArrayMaxSize(200, { message: 'الحد الأقصى للدفعة الواحدة هو 200 رسالة لحماية الرقم' })
  @ValidateNested({ each: true })
  @Type(() => EnqueueBatchRecipientItemDto)
  recipients: EnqueueBatchRecipientItemDto[];

  @IsOptional()
  @IsBoolean()
  allowIdenticalBody?: boolean;
}

export class EnqueueOverdueWhatsappDto {
  @Matches(YEAR_MONTH_REGEX, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth: string;

  @IsOptional()
  @IsUUID('4')
  groupId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  studentIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  customTemplate?: string;
}

export class WhatsappMessagesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(WHATSAPP_MESSAGE_STATUSES)
  status?: WhatsappMessageStatus;

  @IsOptional()
  @IsIn(WHATSAPP_MESSAGE_CATEGORIES)
  category?: WhatsappMessageCategory;

  @IsOptional()
  @IsUUID('4')
  studentId?: string;
}

export class AddWhatsappOptOutDto {
  @IsString({ message: 'رقم الهاتف مطلوب' })
  @MinLength(8)
  @MaxLength(32)
  phone: string;

  @IsOptional()
  @IsUUID('4')
  studentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  reason?: string;
}
