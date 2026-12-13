import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { GroupRevenueSplitMethod } from '@edu-center/shared';

export class UpsertGroupMonthlyPricingDto {
  @Type(() => Number)
  @IsNumber({}, { message: 'قيمة الاشتراك الشهري يجب أن تكون رقماً' })
  @Min(0, { message: 'قيمة الاشتراك الشهري لا يمكن أن تكون سالبة' })
  monthlyPrice: number;

  @Type(() => Number)
  @IsInt({ message: 'عدد الحصص الشهرية يجب أن يكون رقماً صحيحاً' })
  @Min(1, { message: 'عدد الحصص الشهرية يجب أن يكون 1 على الأقل' })
  monthlySessionsCount: number;

  @IsOptional()
  @IsEnum(GroupRevenueSplitMethod, { message: 'طريقة توزيع الإيراد غير صالحة' })
  revenueSplitMethod?: GroupRevenueSplitMethod;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'نصيب المدرس يجب أن يكون رقماً' })
  @Min(0, { message: 'نصيب المدرس لا يمكن أن يكون سالباً' })
  teacherSharePerStudent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'نصيب السنتر يجب أن يكون رقماً' })
  @Min(0, { message: 'نصيب السنتر لا يمكن أن يكون سالباً' })
  centerSharePerStudent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'نسبة المدرس يجب أن تكون رقماً' })
  @Min(0)
  @Max(100)
  teacherPercentage?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}
