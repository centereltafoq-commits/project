import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CenterRevenueCategory, PaymentMethod } from '@edu-center/shared';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { ISO_DATE_REGEX } from './payments-payouts.dto';
import { YEAR_MONTH_REGEX } from './settlement.dto';

export class CreateOtherRevenueDto {
  @IsEnum(CenterRevenueCategory, { message: 'تصنيف الإيراد الإضافي غير صالح' })
  category: CenterRevenueCategory;

  @IsString({ message: 'بيان / عنوان الإيراد مطلوب' })
  @MinLength(2, { message: 'بيان الإيراد يجب أن يكون حرفين على الأقل' })
  @MaxLength(180)
  title: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'قيمة الإيراد يجب أن تكون رقماً' })
  @Min(0.01, { message: 'قيمة الإيراد يجب أن تكون أكبر من صفر' })
  amount: number;

  @Matches(ISO_DATE_REGEX, { message: 'تاريخ الإيراد يجب أن يكون بصيغة YYYY-MM-DD' })
  revenueDate: string;

  @IsOptional()
  @Matches(YEAR_MONTH_REGEX, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth?: string;

  @IsOptional()
  @IsEnum(PaymentMethod, { message: 'وسيلة التحصيل غير صالحة' })
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateOtherRevenueDto {
  @IsOptional()
  @IsEnum(CenterRevenueCategory, { message: 'تصنيف الإيراد الإضافي غير صالح' })
  category?: CenterRevenueCategory;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  title?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'تاريخ الإيراد يجب أن يكون بصيغة YYYY-MM-DD' })
  revenueDate?: string;

  @IsOptional()
  @Matches(YEAR_MONTH_REGEX, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth?: string;

  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class OtherRevenuesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Matches(YEAR_MONTH_REGEX, { message: 'صيغة الشهر يجب أن تكون YYYY-MM' })
  yearMonth?: string;

  @IsOptional()
  @Matches(ISO_DATE_REGEX, { message: 'صيغة التاريخ يجب أن تكون YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsEnum(CenterRevenueCategory)
  category?: CenterRevenueCategory;
}
