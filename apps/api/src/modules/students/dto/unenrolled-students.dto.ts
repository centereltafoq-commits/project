import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export const UNENROLLED_SCAN_CATEGORIES = [
  'ALL',
  'NEVER_ENROLLED',
  'FORMER_STUDENT',
] as const;

export type UnenrolledScanCategory = (typeof UNENROLLED_SCAN_CATEGORIES)[number];

export const BULK_UNENROLLED_ACTIONS = ['SUSPEND', 'ARCHIVE', 'DELETE'] as const;

export type BulkUnenrolledActionType = (typeof BULK_UNENROLLED_ACTIONS)[number];

export class UnenrolledStudentsScanQueryDto {
  @IsOptional()
  @IsIn(UNENROLLED_SCAN_CATEGORIES, { message: 'تصنيف الفحص غير صالح' })
  category?: UnenrolledScanCategory;

  @IsOptional()
  @IsString()
  includeInactive?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  gradeLevel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class BulkUnenrolledActionDto {
  @IsArray({ message: 'يرجى تحديد طالب واحد على الأقل' })
  @ArrayMinSize(1, { message: 'يرجى تحديد طالب واحد على الأقل' })
  @ArrayMaxSize(500, { message: 'الحد الأقصى للعملية الواحدة هو 500 طالب' })
  @IsUUID('4', { each: true, message: 'معرف أحد الطلاب غير صالح' })
  studentIds: string[];

  @IsIn(BULK_UNENROLLED_ACTIONS, { message: 'الإجراء المطلوب غير صالح' })
  action: BulkUnenrolledActionType;

  @IsOptional()
  @IsBoolean()
  waiveDues?: boolean;
}
