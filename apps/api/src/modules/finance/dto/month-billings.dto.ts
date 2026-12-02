import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class ActivateGroupMonthDto {
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-10',
  })
  yearMonth!: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  studentIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class BulkActivateGroupsMonthDto {
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-10',
  })
  yearMonth!: string;

  @IsOptional()
  @IsBoolean()
  applyToAllActiveGroups?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  groupIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class DeactivateGroupMonthDto {
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-10',
  })
  yearMonth!: string;

  @IsOptional()
  @IsUUID('4')
  studentId?: string;
}

export class StopStudentMonthsDto {
  @IsUUID('4', { message: 'معرف الطالب غير صالح' })
  studentId!: string;

  @IsArray({ message: 'يرجى تحديد شهر واحد على الأقل' })
  @ArrayMinSize(1, { message: 'يرجى تحديد شهر واحد على الأقل' })
  @ArrayMaxSize(12, { message: 'الحد الأقصى هو 12 شهراً في المرة الواحدة' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    each: true,
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-10',
  })
  yearMonths!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
