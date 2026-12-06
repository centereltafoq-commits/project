import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistants,
  groups,
  studentMonthlyRecords,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
  teachers,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import {
  AssistantRecordsQueryDto,
  TeacherRecordsQueryDto,
} from '../dto/settlement.dto';
import { parseMoney, roundMoney } from '../utils/money.util';

@Injectable()
export class StaffRecordsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findTeacherRecordsPaginated(query: TeacherRecordsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(teacherMonthlyRecords.yearMonth, query.yearMonth));
    }
    if (query.teacherId) {
      conditions.push(eq(teacherMonthlyRecords.teacherId, query.teacherId));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(teachers.fullName, pattern),
          ilike(teachers.teacherCode, pattern),
          ilike(teachers.phone, pattern),
          ilike(teachers.specialization, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: teacherMonthlyRecords.id,
          teacherId: teacherMonthlyRecords.teacherId,
          teacherCode: teachers.teacherCode,
          teacherName: teachers.fullName,
          teacherPhone: teachers.phone,
          specialization: teachers.specialization,
          yearMonth: teacherMonthlyRecords.yearMonth,
          groupsCount: teacherMonthlyRecords.groupsCount,
          executedSessionsCount: teacherMonthlyRecords.executedSessionsCount,
          totalDues: teacherMonthlyRecords.totalDues,
          totalPaidOut: teacherMonthlyRecords.totalPaidOut,
          remainingBalance: teacherMonthlyRecords.remainingBalance,
          isClosed: teacherMonthlyRecords.isClosed,
          updatedAt: teacherMonthlyRecords.updatedAt,
        })
        .from(teacherMonthlyRecords)
        .innerJoin(teachers, eq(teachers.id, teacherMonthlyRecords.teacherId))
        .where(whereClause)
        .orderBy(desc(teacherMonthlyRecords.remainingBalance), teachers.fullName)
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(teacherMonthlyRecords)
        .innerJoin(teachers, eq(teachers.id, teacherMonthlyRecords.teacherId))
        .where(whereClause),
    ]);

    const teacherIds = [...new Set(rows.map((r) => r.teacherId))];
    const months = [...new Set(rows.map((r) => r.yearMonth))];
    const duesRows =
      teacherIds.length > 0
        ? await this.db
            .select({
              teacherId: teacherDues.teacherId,
              yearMonth: teacherDues.yearMonth,
              groupId: teacherDues.groupId,
              groupName: groups.name,
              groupCode: groups.groupCode,
              executedSessionsCount: teacherDues.executedSessionsCount,
              studentsCount: teacherDues.studentsCount,
              grossGroupRevenue: teacherDues.grossGroupRevenue,
              teacherAmount: teacherDues.teacherAmount,
              centerAmount: teacherDues.centerAmount,
              calculationBreakdown: teacherDues.calculationBreakdown,
            })
            .from(teacherDues)
            .innerJoin(groups, eq(groups.id, teacherDues.groupId))
            .where(
              and(
                inArray(teacherDues.teacherId, teacherIds),
                inArray(teacherDues.yearMonth, months),
              ),
            )
        : [];

    const mapped = rows.map((r) => ({
      ...r,
      totalDues: parseMoney(r.totalDues),
      totalPaidOut: parseMoney(r.totalPaidOut),
      remainingBalance: parseMoney(r.remainingBalance),
      groupBreakdown: duesRows
        .filter((d) => d.teacherId === r.teacherId && d.yearMonth === r.yearMonth)
        .map((d) => ({
          ...d,
          grossGroupRevenue: parseMoney(d.grossGroupRevenue),
          teacherAmount: parseMoney(d.teacherAmount),
          centerAmount: parseMoney(d.centerAmount),
        })),
    }));

    return { rows: mapped, total: Number(total), page, limit };
  }

  async findTeacherGroupRecordsPaginated(query: TeacherRecordsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(teacherDues.yearMonth, query.yearMonth));
    }
    if (query.teacherId) {
      conditions.push(eq(teacherDues.teacherId, query.teacherId));
    }
    if (query.groupId) {
      conditions.push(eq(teacherDues.groupId, query.groupId));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(groups.name, pattern),
          ilike(groups.groupCode, pattern),
          ilike(teachers.fullName, pattern),
          ilike(teachers.teacherCode, pattern),
          ilike(teachers.specialization, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: teacherDues.id,
          teacherId: teacherDues.teacherId,
          teacherCode: teachers.teacherCode,
          teacherName: teachers.fullName,
          specialization: teachers.specialization,
          groupId: teacherDues.groupId,
          groupCode: groups.groupCode,
          groupName: groups.name,
          yearMonth: teacherDues.yearMonth,
          executedSessionsCount: teacherDues.executedSessionsCount,
          studentsCount: teacherDues.studentsCount,
          grossGroupRevenue: teacherDues.grossGroupRevenue,
          teacherAmount: teacherDues.teacherAmount,
          centerAmount: teacherDues.centerAmount,
          calculationBreakdown: teacherDues.calculationBreakdown,
          isLocked: teacherDues.isLocked,
          updatedAt: teacherDues.updatedAt,
        })
        .from(teacherDues)
        .innerJoin(groups, eq(groups.id, teacherDues.groupId))
        .innerJoin(teachers, eq(teachers.id, teacherDues.teacherId))
        .where(whereClause)
        .orderBy(desc(teacherDues.teacherAmount), groups.name)
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(teacherDues)
        .innerJoin(groups, eq(groups.id, teacherDues.groupId))
        .innerJoin(teachers, eq(teachers.id, teacherDues.teacherId))
        .where(whereClause),
    ]);

    const groupIds = [...new Set(rows.map((r) => r.groupId))];
    const teacherIds = [...new Set(rows.map((r) => r.teacherId))];
    const months = [...new Set(rows.map((r) => r.yearMonth))];
    const [payoutAggRows, generalPayoutAggRows, teacherMonthlyRows, expectedAggRows] =
      groupIds.length > 0 && months.length > 0
        ? await Promise.all([
            this.db
              .select({
                teacherId: teacherPayouts.teacherId,
                groupId: teacherPayouts.groupId,
                yearMonth: teacherPayouts.yearMonth,
                paidSum: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)`,
              })
              .from(teacherPayouts)
              .where(
                and(
                  inArray(teacherPayouts.groupId, groupIds),
                  inArray(teacherPayouts.yearMonth, months),
                ),
              )
              .groupBy(
                teacherPayouts.teacherId,
                teacherPayouts.groupId,
                teacherPayouts.yearMonth,
              ),
            this.db
              .select({
                teacherId: teacherPayouts.teacherId,
                yearMonth: teacherPayouts.yearMonth,
                paidSum: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)`,
              })
              .from(teacherPayouts)
              .where(
                and(
                  inArray(teacherPayouts.teacherId, teacherIds),
                  inArray(teacherPayouts.yearMonth, months),
                  isNull(teacherPayouts.groupId),
                ),
              )
              .groupBy(teacherPayouts.teacherId, teacherPayouts.yearMonth),
            this.db
              .select({
                teacherId: teacherMonthlyRecords.teacherId,
                yearMonth: teacherMonthlyRecords.yearMonth,
                remainingBalance: teacherMonthlyRecords.remainingBalance,
              })
              .from(teacherMonthlyRecords)
              .where(
                and(
                  inArray(teacherMonthlyRecords.teacherId, teacherIds),
                  inArray(teacherMonthlyRecords.yearMonth, months),
                ),
              ),
            this.db
              .select({
                groupId: studentMonthlyRecords.groupId,
                yearMonth: studentMonthlyRecords.yearMonth,
                dueSum: sql<string>`COALESCE(SUM(${studentMonthlyRecords.totalDue}), 0)`,
              })
              .from(studentMonthlyRecords)
              .where(
                and(
                  inArray(studentMonthlyRecords.groupId, groupIds),
                  inArray(studentMonthlyRecords.yearMonth, months),
                ),
              )
              .groupBy(studentMonthlyRecords.groupId, studentMonthlyRecords.yearMonth),
          ])
        : [[], [], [], []];

    const paidMap = new Map<string, number>();
    for (const p of payoutAggRows) {
      if (p.groupId) {
        paidMap.set(`${p.teacherId}:${p.groupId}:${p.yearMonth}`, parseMoney(p.paidSum));
      }
    }

    const generalPaidMap = new Map<string, number>();
    for (const gp of generalPayoutAggRows) {
      generalPaidMap.set(`${gp.teacherId}:${gp.yearMonth}`, parseMoney(gp.paidSum));
    }

    const teacherMonthlyRemainingMap = new Map<string, number>();
    for (const tm of teacherMonthlyRows) {
      teacherMonthlyRemainingMap.set(
        `${tm.teacherId}:${tm.yearMonth}`,
        parseMoney(tm.remainingBalance),
      );
    }

    const expectedMap = new Map<string, number>();
    for (const e of expectedAggRows) {
      expectedMap.set(`${e.groupId}:${e.yearMonth}`, parseMoney(e.dueSum));
    }

    const mapped = rows.map((r) => {
      const teacherAmount = parseMoney(r.teacherAmount);
      const totalPaidOut = paidMap.get(`${r.teacherId}:${r.groupId}:${r.yearMonth}`) ?? 0;
      const rawGroupRemaining = roundMoney(Math.max(0, teacherAmount - totalPaidOut));
      const teacherMonthlyRemaining = teacherMonthlyRemainingMap.get(
        `${r.teacherId}:${r.yearMonth}`,
      );
      const remainingBalance =
        teacherMonthlyRemaining !== undefined
          ? roundMoney(Math.min(rawGroupRemaining, teacherMonthlyRemaining))
          : rawGroupRemaining;
      const generalTeacherPaidOut = generalPaidMap.get(`${r.teacherId}:${r.yearMonth}`) ?? 0;
      const expectedGroupRevenue = expectedMap.get(`${r.groupId}:${r.yearMonth}`) ?? 0;
      return {
        ...r,
        expectedGroupRevenue,
        grossGroupRevenue: parseMoney(r.grossGroupRevenue),
        teacherAmount,
        centerAmount: parseMoney(r.centerAmount),
        totalPaidOut,
        remainingBalance,
        generalTeacherPaidOut,
        teacherMonthlyRemaining: teacherMonthlyRemaining ?? remainingBalance,
      };
    });

    return { rows: mapped, total: Number(total), page, limit };
  }

  async findAssistantRecordsPaginated(query: AssistantRecordsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    if (query.yearMonth) {
      conditions.push(eq(assistantMonthlyRecords.yearMonth, query.yearMonth));
    }
    if (query.assistantId) {
      conditions.push(eq(assistantMonthlyRecords.assistantId, query.assistantId));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(assistants.fullName, pattern),
          ilike(assistants.assistantCode, pattern),
          ilike(assistants.phone, pattern),
        )!,
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: assistantMonthlyRecords.id,
          assistantId: assistantMonthlyRecords.assistantId,
          assistantCode: assistants.assistantCode,
          assistantName: assistants.fullName,
          assistantPhone: assistants.phone,
          yearMonth: assistantMonthlyRecords.yearMonth,
          calculationMethodSnapshot: assistantMonthlyRecords.calculationMethodSnapshot,
          totalDues: assistantMonthlyRecords.totalDues,
          totalPaidOut: assistantMonthlyRecords.totalPaidOut,
          remainingBalance: assistantMonthlyRecords.remainingBalance,
          detailsNote: assistantMonthlyRecords.detailsNote,
          isClosed: assistantMonthlyRecords.isClosed,
          updatedAt: assistantMonthlyRecords.updatedAt,
        })
        .from(assistantMonthlyRecords)
        .innerJoin(assistants, eq(assistants.id, assistantMonthlyRecords.assistantId))
        .where(whereClause)
        .orderBy(desc(assistantMonthlyRecords.remainingBalance), assistants.fullName)
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(assistantMonthlyRecords)
        .innerJoin(assistants, eq(assistants.id, assistantMonthlyRecords.assistantId))
        .where(whereClause),
    ]);

    const assistantIds = [...new Set(rows.map((r) => r.assistantId))];
    const months = [...new Set(rows.map((r) => r.yearMonth))];
    const duesRows =
      assistantIds.length > 0
        ? await this.db
            .select({
              assistantId: assistantDues.assistantId,
              yearMonth: assistantDues.yearMonth,
              groupId: assistantDues.groupId,
              groupName: groups.name,
              calculationMethod: assistantDues.calculationMethod,
              sessionsCount: assistantDues.sessionsCount,
              studentsCount: assistantDues.studentsCount,
              amount: assistantDues.amount,
              calculationBreakdown: assistantDues.calculationBreakdown,
            })
            .from(assistantDues)
            .leftJoin(groups, eq(groups.id, assistantDues.groupId))
            .where(
              and(
                inArray(assistantDues.assistantId, assistantIds),
                inArray(assistantDues.yearMonth, months),
              ),
            )
        : [];

    const mapped = rows.map((r) => ({
      ...r,
      totalDues: parseMoney(r.totalDues),
      totalPaidOut: parseMoney(r.totalPaidOut),
      remainingBalance: parseMoney(r.remainingBalance),
      duesBreakdown: duesRows
        .filter((d) => d.assistantId === r.assistantId && d.yearMonth === r.yearMonth)
        .map((d) => ({ ...d, amount: parseMoney(d.amount) })),
    }));

    return { rows: mapped, total: Number(total), page, limit };
  }
}
