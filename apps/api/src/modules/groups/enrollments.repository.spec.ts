import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { EnrollmentStatus } from '@edu-center/shared';
import {
  assistantMonthlyRecords,
  enrollments,
  groups,
  paymentAllocations,
  studentMonthBillings,
  studentMonthlyRecords,
  students,
  teacherMonthlyRecords,
} from '../../database/schemas';
import { EnrollmentsRepository } from './enrollments.repository';

describe('EnrollmentsRepository - createBulkWithOptionalTransfer', () => {
  it('blocks bulk transfer with ConflictException when students have paid collections in open month of sourceGroupId', async () => {
    let groupsSelectCount = 0;
    let enrollmentsSelectCount = 0;

    const mockTx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === groups) {
            groupsSelectCount += 1;
            const grp =
              groupsSelectCount === 1
                ? { id: 'grp-src', name: 'المجموعة القديمة', isActive: true, maxStudents: 30 }
                : { id: 'grp-dst', name: 'المجموعة الجديدة', isActive: true, maxStudents: 30 };
            return {
              where: () => ({
                for: () => ({
                  limit: async () => [grp],
                }),
              }),
            };
          }
          if (table === students) {
            return {
              where: async () => [{ id: 'stu-1' }],
            };
          }
          if (table === enrollments) {
            enrollmentsSelectCount += 1;
            const rows = enrollmentsSelectCount === 1 ? [] : [{ studentId: 'stu-1' }];
            return {
              where: async () => rows,
            };
          }
          if (table === paymentAllocations) {
            return {
              innerJoin: () => ({
                leftJoin: () => ({
                  where: () => ({
                    groupBy: async () => [
                      { studentId: 'stu-1', yearMonth: '2026-12', paidSum: '200.00' },
                    ],
                  }),
                }),
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
      insert: () => {
        throw new Error('insert must not be called when open-month payments exist');
      },
      update: () => {
        throw new Error('update must not be called when open-month payments exist');
      },
    };

    const mockDb = {
      transaction: async (cb: (tx: any) => Promise<any>) => cb(mockTx),
    };

    const repo = new EnrollmentsRepository(mockDb as any);

    await expect(
      repo.createBulkWithOptionalTransfer({
        groupId: 'grp-dst',
        sourceGroupId: 'grp-src',
        skipAlreadyEnrolled: true,
        rows: [
          {
            studentId: 'stu-1',
            startDate: '2026-12-07',
            endDate: null,
            agreedMonthlyPrice: '200.00',
            agreedSessionsCount: 4,
            agreedSessionPrice: '50.00',
            notes: null,
          },
        ],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('uses earliest startDate per student in bulk transfer so earlier open-month payments on subsequent rows are still blocked', async () => {
    let groupsSelectCount = 0;
    let enrollmentsSelectCount = 0;

    const mockTx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === groups) {
            groupsSelectCount += 1;
            const grp =
              groupsSelectCount === 1
                ? { id: 'grp-src', name: 'المجموعة القديمة', isActive: true, maxStudents: 30 }
                : { id: 'grp-dst', name: 'المجموعة الجديدة', isActive: true, maxStudents: 30 };
            return {
              where: () => ({
                for: () => ({
                  limit: async () => [grp],
                }),
              }),
            };
          }
          if (table === students) {
            return {
              where: async () => [{ id: 'stu-1' }, { id: 'stu-2' }],
            };
          }
          if (table === enrollments) {
            enrollmentsSelectCount += 1;
            const rows =
              enrollmentsSelectCount === 1
                ? []
                : [{ studentId: 'stu-1' }, { studentId: 'stu-2' }];
            return {
              where: async () => rows,
            };
          }
          if (table === paymentAllocations) {
            return {
              innerJoin: () => ({
                leftJoin: () => ({
                  where: () => ({
                    groupBy: async () => [
                      { studentId: 'stu-2', yearMonth: '2026-11', paidSum: '150.00' },
                    ],
                  }),
                }),
              }),
            };
          }
          return { where: async () => [] };
        },
      }),
      insert: () => {
        throw new Error('insert must not be called');
      },
      update: () => {
        throw new Error('update must not be called');
      },
    };

    const repo = new EnrollmentsRepository({
      transaction: async (cb: (tx: any) => Promise<any>) => cb(mockTx),
    } as any);

    await expect(
      repo.createBulkWithOptionalTransfer({
        groupId: 'grp-dst',
        sourceGroupId: 'grp-src',
        skipAlreadyEnrolled: true,
        rows: [
          {
            studentId: 'stu-1',
            startDate: '2026-12-07',
            endDate: null,
            agreedMonthlyPrice: '200.00',
            agreedSessionsCount: 4,
            agreedSessionPrice: '50.00',
            notes: null,
          },
          {
            studentId: 'stu-2',
            startDate: '2026-11-15',
            endDate: null,
            agreedMonthlyPrice: '200.00',
            agreedSessionsCount: 4,
            agreedSessionPrice: '50.00',
            notes: null,
          },
        ],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects transferEnrollmentTx when effectiveYearMonth is already closed', async () => {
    const mockTx: any = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      select: () => ({
        from: (table: unknown) => {
          const chain: any = {
            where: () => chain,
            for: () => chain,
            limit: () => chain,
            then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
              const rows =
                table === studentMonthlyRecords || table === teacherMonthlyRecords
                  ? [{ isClosed: true }]
                  : table === assistantMonthlyRecords
                    ? []
                    : [];
              return Promise.resolve(rows).then(resolve, reject);
            },
          };
          return chain;
        },
      }),
    };
    const repo = new EnrollmentsRepository({
      transaction: async (cb: any) => cb(mockTx),
    } as any);

    await expect(
      repo.transferEnrollmentTx({
        enrollmentId: 'enr-1',
        sourceGroupId: 'grp-src',
        targetGroupId: 'grp-dst',
        effectiveYearMonth: '2026-10',
        billingMode: 'CURRENT_MONTH_WAIVE_OLD',
        actorUserId: 'owner-1',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('never writes endDate < startDate on source enrollment when CURRENT_MONTH_WAIVE_OLD transfers a student who joined in the same month', async () => {
    const updatedSourcePayloads: any[] = [];
    let enrollmentsSelectCount = 0;
    const mockTx: any = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      select: () => ({
        from: (table: unknown) => {
          const chain: any = {
            where: () => chain,
            for: () => chain,
            limit: () => chain,
            then: (resolve: (v: unknown) => unknown, reject: (r?: unknown) => unknown) => {
              let rows: unknown[] = [];
              if (table === enrollments) {
                enrollmentsSelectCount++;
                if (enrollmentsSelectCount === 1) {
                  rows = [
                    {
                      id: 'enr-1',
                      studentId: 'stu-1',
                      groupId: 'grp-src',
                      status: EnrollmentStatus.ACTIVE,
                      startDate: '2026-11-05',
                      endDate: null,
                      notes: null,
                    },
                  ];
                } else if (enrollmentsSelectCount === 2) {
                  rows = []; // not already in target
                } else {
                  rows = [{ activeCount: 5 }];
                }
              } else if (table === groups) {
                rows = [
                  {
                    id: 'grp-dst',
                    name: 'المجموعة الجديدة',
                    isActive: true,
                    maxStudents: 30,
                    monthlyPrice: '200.00',
                    monthlySessionsCount: 4,
                    calculatedSessionPrice: '50.00',
                  },
                ];
              } else if (table === studentMonthlyRecords) {
                rows = [{ totalPaid: '0.00', isClosed: false }];
              }
              return Promise.resolve(rows).then(resolve, reject);
            },
          };
          return chain;
        },
      }),
      update: () => ({
        set: (payload: any) => {
          updatedSourcePayloads.push(payload);
          return {
            where: () => ({
              returning: async () => [{ id: 'enr-1', ...payload }],
            }),
          };
        },
      }),
      insert: (table: unknown) => ({
        values: (val: any) =>
          table === studentMonthBillings
            ? { onConflictDoUpdate: async () => undefined }
            : { returning: async () => [{ id: 'enr-2', ...val }] },
      }),
    };

    const repo = new EnrollmentsRepository({
      transaction: async (cb: any) => cb(mockTx),
    } as any);

    const res = await repo.transferEnrollmentTx({
      enrollmentId: 'enr-1',
      sourceGroupId: 'grp-src',
      targetGroupId: 'grp-dst',
      effectiveYearMonth: '2026-11',
      billingMode: 'CURRENT_MONTH_WAIVE_OLD',
      actorUserId: 'owner-1',
    });

    // Source enrolled 2026-11-05 -> endDate MUST NOT be 2026-10-31 (< startDate)!
    expect(res.sourceEndDate >= '2026-11-05').toBe(true);
    expect(updatedSourcePayloads[0]?.status).toBe(EnrollmentStatus.CANCELLED);
  });
});
