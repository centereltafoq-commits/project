import { ArgumentsHost, BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AppLoggerService } from '../logger/app-logger.service';
import { GlobalExceptionFilter } from './global-exception.filter';

function createMockHost(url = '/api/test', method = 'POST') {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url, method }),
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('GlobalExceptionFilter', () => {
  const mockLogger = { error: vi.fn() } as unknown as AppLoggerService;
  const filter = new GlobalExceptionFilter(mockLogger);

  it('preserves structured schedule conflict metadata while stripping arbitrary fields', () => {
    const { host, status, json } = createMockHost('/api/classrooms/room-1/allocate-group');
    const exc = new ConflictException({
      message: 'تعارض في جدول المدرس',
      conflictType: 'TEACHER_SCHEDULE_CONFLICT',
      conflictingGroupId: 'grp-2',
      conflictingGroupName: 'مجموعه تانيه اعدادى 1',
      conflictingClassroomId: 'room-9',
      conflictingClassroomName: 'قاعة النور',
      internalSecret: 'should-not-leak',
    });

    filter.catch(exc, host);

    expect(status).toHaveBeenCalledWith(409);
    const payload = json.mock.calls[0]?.[0];
    expect(payload).toMatchObject({
      success: false,
      statusCode: 409,
      message: 'تعارض في جدول المدرس',
      conflictType: 'TEACHER_SCHEDULE_CONFLICT',
      conflictingGroupId: 'grp-2',
      conflictingGroupName: 'مجموعه تانيه اعدادى 1',
      conflictingClassroomId: 'room-9',
      conflictingClassroomName: 'قاعة النور',
      path: '/api/classrooms/room-1/allocate-group',
    });
    expect(payload).not.toHaveProperty('internalSecret');
  });

  it('preserves null conflictingClassroomId and conflictingClassroomName for unassigned groups', () => {
    const { host, json } = createMockHost('/api/classrooms/room-1/allocate-group');
    const exc = new ConflictException({
      message: 'تعارض في جدول المدرس (بدون قاعة مسكنة)',
      conflictType: 'TEACHER_SCHEDULE_CONFLICT',
      conflictingGroupId: 'grp-3',
      conflictingGroupName: 'مجموعة بدون قاعة',
      conflictingClassroomId: null,
      conflictingClassroomName: null,
    });

    filter.catch(exc, host);

    const payload = json.mock.calls[0]?.[0];
    expect(payload.conflictingClassroomId).toBeNull();
    expect(payload.conflictingClassroomName).toBeNull();
  });

  it('keeps validation errors array format for BadRequestException', () => {
    const { host, status, json } = createMockHost('/api/groups');
    const exc = new BadRequestException({
      message: ['الاسم مطلوب', 'السعر غير صالح'],
    });

    filter.catch(exc, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0]?.[0]).toMatchObject({
      success: false,
      statusCode: 400,
      message: 'الاسم مطلوب',
      errors: ['الاسم مطلوب', 'السعر غير صالح'],
    });
  });
});
