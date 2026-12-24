import { ForbiddenException } from '@nestjs/common';
import { PERMISSIONS, StudentStatus, SystemRole } from '@edu-center/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentsUnenrolledService } from './students-unenrolled.service';

describe('StudentsUnenrolledService', () => {
  const ownerActor = {
    id: 'owner-1',
    fullName: 'المالك',
    roleCode: SystemRole.OWNER,
    permissions: [PERMISSIONS.STUDENTS_UPDATE, PERMISSIONS.STUDENTS_ARCHIVE],
  } as any;

  const updateOnlyActor = {
    id: 'ast-1',
    fullName: 'أسيستنت',
    roleCode: SystemRole.ASSISTANT,
    permissions: [PERMISSIONS.STUDENTS_UPDATE],
  } as any;

  let unenrolledRepo: any;
  let studentsRepo: any;
  let audit: any;
  let cache: any;
  let settlement: any;
  let service: StudentsUnenrolledService;

  beforeEach(() => {
    unenrolledRepo = {
      scanUnenrolledStudents: vi.fn(),
      inspectStudentsForBulkAction: vi.fn(),
      bulkUpdateStatus: vi.fn(),
    };
    studentsRepo = {
      hardDeleteStudentTx: vi.fn(),
    };
    audit = { record: vi.fn(async () => undefined) };
    cache = {
      invalidateRosterViews: vi.fn(async () => undefined),
      invalidatePrefix: vi.fn(async () => undefined),
    };
    settlement = {
      isMonthClosed: vi.fn(async () => false),
      recalculateMonth: vi.fn(async () => ({})),
    };
    service = new StudentsUnenrolledService(
      unenrolledRepo,
      studentsRepo,
      audit,
      cache,
      settlement,
    );
  });

  it('computes scan summary counts and filters by NEVER_ENROLLED or FORMER_STUDENT category', async () => {
    unenrolledRepo.scanUnenrolledStudents.mockResolvedValue([
      {
        id: 's1',
        studentCode: '101',
        fullName: 'طالب جديد',
        category: 'NEVER_ENROLLED',
        pastEnrollmentsCount: 0,
        paymentsCount: 0,
        totalPaidAllTime: 0,
        totalRemainingDues: 0,
        hasClosedMonthFinancials: false,
      },
      {
        id: 's2',
        studentCode: '102',
        fullName: 'طالب مشي',
        category: 'FORMER_STUDENT',
        pastEnrollmentsCount: 2,
        paymentsCount: 1,
        totalPaidAllTime: 200,
        totalRemainingDues: 150,
        hasClosedMonthFinancials: false,
      },
    ]);

    const res = await service.scan({ category: 'FORMER_STUDENT' });
    expect(res.summary).toEqual({
      totalCount: 2,
      neverEnrolledCount: 1,
      formerStudentsCount: 1,
      withOutstandingDuesCount: 1,
      withPaymentsHistoryCount: 1,
    });
    expect(res.students).toHaveLength(1);
    expect(res.students[0]?.id).toBe('s2');
  });

  it('suspends selected unenrolled students and skips any student who now has an active enrollment', async () => {
    unenrolledRepo.inspectStudentsForBulkAction.mockResolvedValue([
      {
        id: 's1',
        studentCode: '101',
        fullName: 'طالب 1',
        status: StudentStatus.ACTIVE,
        activeEnrollmentsCount: 0,
        totalRemainingDues: 0,
        hasClosedMonthFinancials: false,
      },
      {
        id: 's2',
        studentCode: '102',
        fullName: 'طالب نشط بمجموعة',
        status: StudentStatus.ACTIVE,
        activeEnrollmentsCount: 1,
        totalRemainingDues: 0,
        hasClosedMonthFinancials: false,
      },
    ]);
    unenrolledRepo.bulkUpdateStatus.mockResolvedValue(1);

    const res = await service.executeBulkAction(
      { studentIds: ['s1', 's2'], action: 'SUSPEND' },
      updateOnlyActor,
    );

    expect(unenrolledRepo.bulkUpdateStatus).toHaveBeenCalledWith(['s1'], StudentStatus.SUSPENDED);
    expect(res.processedCount).toBe(1);
    expect(res.skippedCount).toBe(1);
    expect(res.skippedStudents[0]?.id).toBe('s2');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BULK_SUSPEND_UNENROLLED_STUDENTS' }),
    );
  });

  it('forbids DELETE action when actor lacks STUDENTS_ARCHIVE permission', async () => {
    await expect(
      service.executeBulkAction(
        { studentIds: ['s1'], action: 'DELETE' },
        updateOnlyActor,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('protects closed-month students and unpaid dues on bulk DELETE, recalculating affected open months once', async () => {
    unenrolledRepo.inspectStudentsForBulkAction.mockResolvedValue([
      {
        id: 's-clean',
        studentCode: '201',
        fullName: 'طالب نظيف',
        status: StudentStatus.ACTIVE,
        activeEnrollmentsCount: 0,
        totalRemainingDues: 0,
        hasClosedMonthFinancials: false,
      },
      {
        id: 's-dues',
        studentCode: '202',
        fullName: 'طالب عليه متأخرات',
        status: StudentStatus.ACTIVE,
        activeEnrollmentsCount: 0,
        totalRemainingDues: 300,
        hasClosedMonthFinancials: false,
      },
      {
        id: 's-closed',
        studentCode: '203',
        fullName: 'طالب بشهر مغلق',
        status: StudentStatus.ACTIVE,
        activeEnrollmentsCount: 0,
        totalRemainingDues: 0,
        hasClosedMonthFinancials: true,
      },
    ]);
    studentsRepo.hardDeleteStudentTx.mockResolvedValue({
      deleted: { id: 's-clean' },
      affectedYearMonths: ['2026-12'],
    });

    const res = await service.executeBulkAction(
      { studentIds: ['s-clean', 's-dues', 's-closed'], action: 'DELETE', waiveDues: false },
      ownerActor,
    );

    expect(studentsRepo.hardDeleteStudentTx).toHaveBeenCalledTimes(1);
    expect(studentsRepo.hardDeleteStudentTx).toHaveBeenCalledWith('s-clean');
    expect(res.processedCount).toBe(1);
    expect(res.skippedCount).toBe(2);
    expect(settlement.recalculateMonth).toHaveBeenCalledTimes(1);
    expect(settlement.recalculateMonth).toHaveBeenCalledWith('2026-12');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BULK_DELETE_UNENROLLED_STUDENTS' }),
    );
  });
});
