import { describe, expect, it, vi } from 'vitest';
import {
  groupMonthlyPricings,
  groups,
  paymentAllocations,
  studentMonthlyRecords,
} from '../../../database/schemas';
import { GroupCollectionRepository } from './group-collection.repository';
import { AttendanceService } from '../../attendance/attendance.service';

describe('Step 6 - GroupCollection EXEMPT Classification & Ghost Session Guard', () => {
  it('classifies zero-due exempt/stopped students as EXEMPT instead of PAID in getGroupCollectionSheet', async () => {
    const mockDb: any = {
      select: () => ({
        from: (table: unknown) => {
          const chain: any = {
            innerJoin: () => chain,
            leftJoin: () => chain,
            where: () => chain,
            orderBy: () => chain,
            limit: () => chain,
            then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
              let rows: unknown[] = [];
              if (table === groups) {
                rows = [
                  {
                    id: 'grp-1',
                    code: 'G-1',
                    name: 'فيزياء 3ث',
                    subject: 'فيزياء',
                    gradeLevel: '3ث',
                    teacherName: 'أ. علي',
                    monthlyPrice: '200.00',
                    monthlySessionsCount: 4,
                    calculatedSessionPrice: '50.00',
                    isActive: true,
                    revenueSplitMethod: 'FIXED_PER_STUDENT',
                    teacherSharePerStudent: '120.00',
                    centerSharePerStudent: '80.00',
                    teacherPercentage: '0.00',
                  },
                ];
              } else if (table === studentMonthlyRecords) {
                rows = [
                  {
                    recordId: 'r-1',
                    studentId: 'stu-exempt',
                    studentCode: 'STU-1',
                    studentName: 'طالب معفى',
                    studentPhone: '010',
                    guardianPhone: '011',
                    totalDue: '0.00',
                    totalPaid: '0.00',
                    remainingBalance: '0.00',
                    isClosed: false,
                  },
                  {
                    recordId: 'r-2',
                    studentId: 'stu-paid',
                    studentCode: 'STU-2',
                    studentName: 'طالب مسدد',
                    studentPhone: '012',
                    guardianPhone: '013',
                    totalDue: '200.00',
                    totalPaid: '200.00',
                    remainingBalance: '0.00',
                    isClosed: false,
                  },
                ];
              } else if (table === paymentAllocations) {
                rows = [];
              }
              return Promise.resolve(rows).then(resolve, reject);
            },
          };
          return chain;
        },
      }),
    };

    const repo = new GroupCollectionRepository(mockDb);
    const sheet = await repo.getGroupCollectionSheet('grp-1', '2026-11');

    const exemptStudent = sheet.students.find((s) => s.studentId === 'stu-exempt');
    const paidStudent = sheet.students.find((s) => s.studentId === 'stu-paid');
    expect(exemptStudent?.status).toBe('EXEMPT');
    expect(paidStudent?.status).toBe('PAID');
    expect(sheet.summary.paidStudentsCount).toBe(1);
    expect((sheet.summary as any).exemptStudentsCount).toBe(1);
  });

  it('does not generate ghost SCHEDULED sessions in open months strictly before group.createdAt', async () => {
    const insertSessionsBatch = vi.fn().mockResolvedValue([]);
    const mockAttendanceRepo: any = {
      findActiveGroupsWithScheduleSlots: vi.fn().mockResolvedValue([
        {
          id: 'grp-new',
          primaryTeacherId: 'tch-1',
          defaultClassroomId: null,
          createdAt: new Date('2026-11-10T10:00:00Z'),
          scheduleSlots: [{ dayOfWeek: 6, startTime: '16:00', endTime: '18:00' }],
        },
      ]),
      findExistingSessionsKeysInMonth: vi.fn().mockResolvedValue([]),
      insertSessionsBatch,
    };

    const service = new AttendanceService(
      mockAttendanceRepo,
      {} as any,
      {} as any,
      {} as any,
    );

    const createdCount = await service.ensureMonthSessionsForActiveGroups('2026-09');
    expect(createdCount).toBe(0);
    expect(insertSessionsBatch).not.toHaveBeenCalled();
  });

  it('overlays group_monthly_pricings onto sheet.group in getGroupCollectionSheet', async () => {
    const mockDb: any = {
      select: () => ({
        from: (table: unknown) => {
          const chain: any = {
            innerJoin: () => chain,
            leftJoin: () => chain,
            where: () => chain,
            orderBy: () => chain,
            limit: () => chain,
            then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
              let rows: unknown[] = [];
              if (table === groups) {
                rows = [
                  {
                    id: 'grp-1',
                    code: 'G-1',
                    name: 'رياضيات',
                    subject: 'رياضيات',
                    gradeLevel: '3ث',
                    teacherName: 'أ. علي',
                    monthlyPrice: '200.00',
                    monthlySessionsCount: 4,
                    calculatedSessionPrice: '50.00',
                    isActive: true,
                    revenueSplitMethod: 'ACTUAL_ATTENDANCE_RATIO',
                    teacherSharePerStudent: '150.00',
                    centerSharePerStudent: '50.00',
                    teacherPercentage: '0.00',
                  },
                ];
              } else if (table === groupMonthlyPricings) {
                rows = [
                  {
                    id: 'gmp-1',
                    groupId: 'grp-1',
                    yearMonth: '2026-03',
                    monthlyPrice: '300.00',
                    monthlySessionsCount: 6,
                    calculatedSessionPrice: '50.00',
                    revenueSplitMethod: 'ACTUAL_ATTENDANCE_RATIO',
                    teacherSharePerStudent: '210.00',
                    centerSharePerStudent: '90.00',
                    teacherPercentage: '0.00',
                  },
                ];
              }
              return Promise.resolve(rows).then(resolve, reject);
            },
          };
          return chain;
        },
      }),
    };

    const repo = new GroupCollectionRepository(mockDb);
    const sheet = await repo.getGroupCollectionSheet('grp-1', '2026-03');
    expect(sheet.group.monthlyPrice).toBe(300);
    expect(sheet.group.monthlySessionsCount).toBe(6);
    expect(sheet.group.teacherSharePerStudent).toBe(210);
    expect(sheet.group.centerSharePerStudent).toBe(90);
  });
});
