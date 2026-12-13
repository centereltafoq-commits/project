import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { EnrollmentStatus } from '@edu-center/shared';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export class EnrollmentQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(EnrollmentStatus, { message: 'حالة الاشتراك غير صالحة' })
  status?: EnrollmentStatus;

  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth?: string;
}

export class CreateEnrollmentDto {
  @IsUUID('4', { message: 'اختيار الطالب مطلوب' })
  studentId: string;

  @IsOptional()
  @IsDateString({}, { message: 'تاريخ بدء الاشتراك غير صالح' })
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedMonthlyPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  agreedSessionsCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedSessionPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class BulkCreateEnrollmentsDto {
  @IsArray({ message: 'قائمة الطلاب مطلوبة' })
  @ArrayMinSize(1, { message: 'يرجى اختيار طالب واحد على الأقل' })
  @ArrayMaxSize(200, { message: 'الحد الأقصى للإضافة الجماعية في المرة الواحدة هو 200 طالب' })
  @IsUUID('4', { each: true, message: 'معرّف أحد الطلاب غير صالح' })
  studentIds: string[];

  @IsOptional()
  @IsDateString({}, { message: 'تاريخ بدء الاشتراك غير صالح' })
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedMonthlyPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  agreedSessionsCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedSessionPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  skipAlreadyEnrolled?: boolean = true;
}

export class UpdateEnrollmentDto {
  @IsOptional()
  @IsEnum(EnrollmentStatus, { message: 'حالة الاشتراك غير صالحة' })
  status?: EnrollmentStatus;

  @IsOptional()
  @IsDateString({}, { message: 'تاريخ الإيقاف أو الانتهاء غير صالح' })
  endDate?: string | null;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedMonthlyPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  agreedSessionsCount?: number;

  @IsOptional()
  @IsBoolean()
  resetToGroupPricing?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export enum TransferBillingMode {
  NEXT_MONTH = 'NEXT_MONTH',
  CURRENT_MONTH_WAIVE_OLD = 'CURRENT_MONTH_WAIVE_OLD',
  CURRENT_MONTH_WAIVE_NEW = 'CURRENT_MONTH_WAIVE_NEW',
}

export class TransferEnrollmentDto {
  @IsUUID('4', { message: 'معرّف المجموعة الجديدة غير صالح' })
  targetGroupId: string;

  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'شهر سريان النقل يجب أن يكون بصيغة YYYY-MM',
  })
  effectiveYearMonth: string;

  @IsEnum(TransferBillingMode, { message: 'نظام المحاسبة عند النقل غير صالح' })
  billingMode: TransferBillingMode;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
