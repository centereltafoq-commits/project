import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateParentNotificationsConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  gatewayUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  gatewayApiKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  tursoDatabaseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  tursoAuthToken?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'مدة الاحتفاظ بالرسائل يجب أن تكون عدداً صحيحاً من الأيام' })
  @Min(7, { message: 'الحد الأدنى للاحتفاظ بالرسائل هو 7 أيام' })
  @Max(365, { message: 'الحد الأقصى للاحتفاظ بالرسائل هو 365 يوماً' })
  retentionDays?: number;

  @IsOptional()
  @IsBoolean()
  autoNotifyAbsence?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNotifyAttendance?: boolean;

  @IsOptional()
  @IsBoolean()
  autoNotifyPayment?: boolean;
}

export class SendParentAppMessageDto {
  @IsIn(['STUDENT', 'GROUP', 'ALL'], { message: 'نطاق الإرسال غير صالح' })
  targetScope!: 'STUDENT' | 'GROUP' | 'ALL';

  @IsOptional()
  @IsUUID('4', { message: 'معرف الطالب غير صالح' })
  studentId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'معرف المجموعة غير صالح' })
  groupId?: string;

  @IsIn(['ADMIN', 'FINANCE', 'ATTENDANCE', 'GROUP'])
  channel!: 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP';

  @IsString()
  @IsNotEmpty({ message: 'نص الرسالة مطلوب' })
  @MaxLength(1500, { message: 'نص الرسالة لا يجب أن يتجاوز 1500 حرف' })
  body!: string;
}

export class SendOverdueRemindersDto {
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth!: string;

  @IsOptional()
  @IsUUID('4')
  groupId?: string;
}

export class DeliveryReportQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['ALL', 'READ', 'UNREAD', 'DELIVERED'])
  status?: 'ALL' | 'READ' | 'UNREAD' | 'DELIVERED';

  @IsOptional()
  @IsIn(['ALL', 'ADMIN', 'FINANCE', 'ATTENDANCE', 'GROUP'])
  channel?: 'ALL' | 'ADMIN' | 'FINANCE' | 'ATTENDANCE' | 'GROUP';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
