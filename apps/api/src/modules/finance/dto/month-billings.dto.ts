import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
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

export class OverrideStudentMonthDueDto {
  @IsUUID('4', { message: 'معرف الطالب غير صالح' })
  studentId!: string;

  @IsUUID('4', { message: 'معرف المجموعة غير صالح' })
  groupId!: string;

  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-11',
  })
  yearMonth!: string;

  @IsNumber({}, { message: 'قيمة المستحق يجب أن تكون رقماً صالحاً' })
  @Min(0, { message: 'قيمة المستحق لا يمكن أن تكون سالبة' })
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class OverrideAssistantMonthDueDto {
  @IsUUID('4', { message: 'معرف المساعد غير صالح' })
  assistantId!: string;

  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'صيغة الشهر يجب أن تكون YYYY-MM مثل 2026-11',
  })
  yearMonth!: string;

  @IsNumber({}, { message: 'قيمة الراتب يجب أن تكون رقماً صالحاً' })
  @Min(0, { message: 'قيمة الراتب لا يمكن أن تكون سالبة' })
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}
