import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser } from '../../../common/decorators/current-user.decorator';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  assistantPayouts,
  assistants,
  centerRevenues,
  expenses,
  payments,
  students,
  teacherPayouts,
  teachers,
  users,
} from '../../../database/schemas';
import { DailyLedgerQueryDto } from '../dto/daily-ledger.dto';
import { getAccountingDate, parseMoney, roundMoney } from '../utils/money.util';

export interface DailyLedgerEntry {
  id: string;
  type: 'PAYMENT' | 'OTHER_REVENUE' | 'TEACHER_PAYOUT' | 'ASSISTANT_PAYOUT' | 'EXPENSE';
  direction: 'INFLOW' | 'OUTFLOW';
  date: string;
  yearMonth: string;
  referenceNumber: string;
  partyName: string;
  partyCode: string | null;
  categoryLabel: string;
  amount: number;
  paymentMethod: string;
  recordedByName: string | null;
  notes: string | null;
  createdAt: Date | string;
}

export interface DailyLedgerDaySummary {
  date: string;
  paymentsCount: number;
  paymentsTotal: number;
  otherRevenuesCount: number;
  otherRevenuesTotal: number;
  teacherPayoutsCount: number;
  teacherPayoutsTotal: number;
  assistantPayoutsCount: number;
  assistantPayoutsTotal: number;
  expensesCount: number;
  expensesTotal: number;
  totalInflow: number;
  totalOutflow: number;
  netCashFlow: number;
  totalTransactionsCount: number;
}

export interface DailyLedgerSummary {
  paymentsCount: number;
  paymentsTotal: number;
  otherRevenuesCount: number;
  otherRevenuesTotal: number;
  teacherPayoutsCount: number;
  teacherPayoutsTotal: number;
  assistantPayoutsCount: number;
  assistantPayoutsTotal: number;
  expensesCount: number;
  expensesTotal: number;
  totalInflow: number;
  totalOutflow: number;
  netCashFlow: number;
}

const OTHER_REVENUE_CATEGORY_LABELS_AR: Record<string, string> = {
  NOTEBOOKS: 'إيراد إضافي: مذكرات وملازم',
  BOOKS: 'إيراد إضافي: كتب ومراجع',
  REVIEWS: 'إيراد إضافي: مراجعات ومحاضرات',
  PRINTING: 'إيراد إضافي: تصوير وطباعة',
  ROOM_RENTAL: 'إيراد إضافي: إيجار قاعات',
  OTHER: 'إيراد إضافي: أخرى',
};

const EXPENSE_CATEGORY_LABELS_AR: Record<string, string> = {
  RENT: 'مصروفات: الإيجار',
  ELECTRICITY_WATER: 'مصروفات: الكهرباء والمياه',
  INTERNET: 'مصروفات: الإنترنت',
  MAINTENANCE: 'مصروفات: الصيانة',
  SUPPLIES: 'مصروفات: الأدوات والمستلزمات',
  ADMINISTRATIVE: 'مصروفات: إدارية وتشغيلية',
  OTHER: 'مصروفات: أخرى',
};

@Injectable()
export class DailyLedgerRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getDailyLedger(query: DailyLedgerQueryDto, actor?: AuthenticatedUser) {
    const isOwner = !actor || actor.roleCode === SystemRole.OWNER;
    const perms = actor?.permissions ?? [];
    const canViewFullFinance = isOwner || perms.includes(PERMISSIONS.FINANCE_VIEW);
    const allowPayments =
      canViewFullFinance || perms.includes(PERMISSIONS.FINANCE_COLLECT_PAYMENT);
    const allowPayouts = canViewFullFinance || perms.includes(PERMISSIONS.FINANCE_PAYOUTS);
    const allowExpenses = canViewFullFinance || perms.includes(PERMISSIONS.FINANCE_EXPENSES);
    const allowOtherRevenues = allowPayments || allowExpenses;

    const fallbackYearMonth = getAccountingDate().slice(0, 7);
    const resolvedYearMonth =
      query.yearMonth || (query.date ? query.date.slice(0, 7) : fallbackYearMonth);

    const [paymentRows, teacherPayoutRows, assistantPayoutRows, expenseRows, otherRevenueRows] =
      await Promise.all([
        allowPayments
          ? this.db
              .select({
                id: payments.id,
                receiptNumber: payments.receiptNumber,
                yearMonth: payments.yearMonth,
                amount: payments.amount,
                paymentDate: payments.paymentDate,
                paymentMethod: payments.paymentMethod,
                notes: payments.notes,
                createdAt: payments.createdAt,
                studentName: students.fullName,
                studentCode: students.studentCode,
                receivedByName: users.fullName,
              })
              .from(payments)
              .innerJoin(students, eq(students.id, payments.studentId))
              .leftJoin(users, eq(users.id, payments.receivedByUserId))
              .where(
                query.date
                  ? and(
                      eq(payments.yearMonth, resolvedYearMonth),
                      eq(payments.paymentDate, query.date),
                    )
                  : eq(payments.yearMonth, resolvedYearMonth),
              )
              .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
          : Promise.resolve([]),

        allowPayouts
          ? this.db
              .select({
                id: teacherPayouts.id,
                referenceNumber: teacherPayouts.referenceNumber,
                yearMonth: teacherPayouts.yearMonth,
                amount: teacherPayouts.amount,
                payoutDate: teacherPayouts.payoutDate,
                paymentMethod: teacherPayouts.paymentMethod,
                notes: teacherPayouts.notes,
                createdAt: teacherPayouts.createdAt,
                teacherName: teachers.fullName,
                teacherCode: teachers.teacherCode,
                paidByName: users.fullName,
              })
              .from(teacherPayouts)
              .innerJoin(teachers, eq(teachers.id, teacherPayouts.teacherId))
              .leftJoin(users, eq(users.id, teacherPayouts.paidByUserId))
              .where(
                query.date
                  ? and(
                      eq(teacherPayouts.yearMonth, resolvedYearMonth),
                      eq(teacherPayouts.payoutDate, query.date),
                    )
                  : eq(teacherPayouts.yearMonth, resolvedYearMonth),
              )
              .orderBy(desc(teacherPayouts.payoutDate), desc(teacherPayouts.createdAt))
          : Promise.resolve([]),

        allowPayouts
          ? this.db
              .select({
                id: assistantPayouts.id,
                referenceNumber: assistantPayouts.referenceNumber,
                yearMonth: assistantPayouts.yearMonth,
                amount: assistantPayouts.amount,
                payoutDate: assistantPayouts.payoutDate,
                paymentMethod: assistantPayouts.paymentMethod,
                notes: assistantPayouts.notes,
                createdAt: assistantPayouts.createdAt,
                assistantName: assistants.fullName,
                assistantCode: assistants.assistantCode,
                paidByName: users.fullName,
              })
              .from(assistantPayouts)
              .innerJoin(assistants, eq(assistants.id, assistantPayouts.assistantId))
              .leftJoin(users, eq(users.id, assistantPayouts.paidByUserId))
              .where(
                query.date
                  ? and(
                      eq(assistantPayouts.yearMonth, resolvedYearMonth),
                      eq(assistantPayouts.payoutDate, query.date),
                    )
                  : eq(assistantPayouts.yearMonth, resolvedYearMonth),
              )
              .orderBy(desc(assistantPayouts.payoutDate), desc(assistantPayouts.createdAt))
          : Promise.resolve([]),

        allowExpenses
          ? this.db
              .select({
                id: expenses.id,
                category: expenses.category,
                title: expenses.title,
                yearMonth: expenses.yearMonth,
                amount: expenses.amount,
                expenseDate: expenses.expenseDate,
                paymentMethod: expenses.paymentMethod,
                notes: expenses.notes,
                createdAt: expenses.createdAt,
                recordedByName: users.fullName,
              })
              .from(expenses)
              .leftJoin(users, eq(users.id, expenses.recordedByUserId))
              .where(
                query.date
                  ? and(
                      eq(expenses.yearMonth, resolvedYearMonth),
                      eq(expenses.expenseDate, query.date),
                    )
                  : eq(expenses.yearMonth, resolvedYearMonth),
              )
              .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
          : Promise.resolve([]),

        allowOtherRevenues
          ? this.db
              .select({
                id: centerRevenues.id,
                category: centerRevenues.category,
                title: centerRevenues.title,
                yearMonth: centerRevenues.yearMonth,
                amount: centerRevenues.amount,
                revenueDate: centerRevenues.revenueDate,
                paymentMethod: centerRevenues.paymentMethod,
                notes: centerRevenues.notes,
                createdAt: centerRevenues.createdAt,
                recordedByName: users.fullName,
              })
              .from(centerRevenues)
              .leftJoin(users, eq(users.id, centerRevenues.recordedByUserId))
              .where(
                query.date
                  ? and(
                      eq(centerRevenues.yearMonth, resolvedYearMonth),
                      eq(centerRevenues.revenueDate, query.date),
                    )
                  : eq(centerRevenues.yearMonth, resolvedYearMonth),
              )
              .orderBy(desc(centerRevenues.revenueDate), desc(centerRevenues.createdAt))
          : Promise.resolve([]),
      ]);

    const allEntries: DailyLedgerEntry[] = [
      ...paymentRows.map(
        (r): DailyLedgerEntry => ({
          id: r.id,
          type: 'PAYMENT',
          direction: Number(r.amount) < 0 ? 'OUTFLOW' : 'INFLOW',
          date: r.paymentDate,
          yearMonth: r.yearMonth,
          referenceNumber: r.receiptNumber,
          partyName: r.studentName,
          partyCode: r.studentCode,
          categoryLabel:
            Number(r.amount) < 0 ? 'عكس تحصيل طالب' : r.yearMonth !== r.paymentDate.slice(0, 7)
              ? `تحصيل متأخرات طالب (عن شهر ${r.yearMonth})`
              : `تحصيل اشتراك طالب (${r.yearMonth})`,
          amount: parseMoney(r.amount),
          paymentMethod: r.paymentMethod,
          recordedByName: r.receivedByName,
          notes: r.notes,
          createdAt: r.createdAt,
        }),
      ),
      ...teacherPayoutRows.map(
        (r): DailyLedgerEntry => ({
          id: r.id,
          type: 'TEACHER_PAYOUT',
          direction: Number(r.amount) < 0 ? 'INFLOW' : 'OUTFLOW',
          date: r.payoutDate,
          yearMonth: r.yearMonth,
          referenceNumber: r.referenceNumber,
          partyName: r.teacherName,
          partyCode: r.teacherCode,
          categoryLabel:
            Number(r.amount) < 0 ? 'عكس صرف مدرس' : r.yearMonth !== r.payoutDate.slice(0, 7)
              ? `صرف متأخرات مدرس (عن شهر ${r.yearMonth})`
              : `صرف مستحقات مدرس (${r.yearMonth})`,
          amount: parseMoney(r.amount),
          paymentMethod: r.paymentMethod,
          recordedByName: r.paidByName,
          notes: r.notes,
          createdAt: r.createdAt,
        }),
      ),
      ...assistantPayoutRows.map(
        (r): DailyLedgerEntry => ({
          id: r.id,
          type: 'ASSISTANT_PAYOUT',
          direction: Number(r.amount) < 0 ? 'INFLOW' : 'OUTFLOW',
          date: r.payoutDate,
          yearMonth: r.yearMonth,
          referenceNumber: r.referenceNumber,
          partyName: r.assistantName,
          partyCode: r.assistantCode,
          categoryLabel:
            Number(r.amount) < 0 ? 'عكس صرف مساعد' : r.yearMonth !== r.payoutDate.slice(0, 7)
              ? `صرف متأخرات مساعد (عن شهر ${r.yearMonth})`
              : `صرف مستحقات مساعد (${r.yearMonth})`,
          amount: parseMoney(r.amount),
          paymentMethod: r.paymentMethod,
          recordedByName: r.paidByName,
          notes: r.notes,
          createdAt: r.createdAt,
        }),
      ),
      ...expenseRows.map(
        (r): DailyLedgerEntry => ({
          id: r.id,
          type: 'EXPENSE',
          direction: 'OUTFLOW',
          date: r.expenseDate,
          yearMonth: r.yearMonth,
          referenceNumber: `EXP-${r.id.slice(0, 6).toUpperCase()}`,
          partyName: r.title,
          partyCode: null,
          categoryLabel: EXPENSE_CATEGORY_LABELS_AR[r.category] ?? `مصروفات: ${r.category}`,
          amount: parseMoney(r.amount),
          paymentMethod: r.paymentMethod,
          recordedByName: r.recordedByName,
          notes: r.notes,
          createdAt: r.createdAt,
        }),
      ),
      ...otherRevenueRows.map(
        (r): DailyLedgerEntry => ({
          id: r.id,
          type: 'OTHER_REVENUE',
          direction: 'INFLOW',
          date: r.revenueDate,
          yearMonth: r.yearMonth,
          referenceNumber: `REV-${r.id.slice(0, 6).toUpperCase()}`,
          partyName: r.title,
          partyCode: null,
          categoryLabel:
            OTHER_REVENUE_CATEGORY_LABELS_AR[r.category] ?? `إيراد إضافي: ${r.category}`,
          amount: parseMoney(r.amount),
          paymentMethod: r.paymentMethod,
          recordedByName: r.recordedByName,
          notes: r.notes,
          createdAt: r.createdAt,
        }),
      ),
    ];

    allEntries.sort((a, b) => {
      if (a.date !== b.date) {
        return b.date.localeCompare(a.date);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const daysMap = new Map<string, DailyLedgerDaySummary>();
    const ensureDay = (dateKey: string): DailyLedgerDaySummary => {
      let existing = daysMap.get(dateKey);
      if (!existing) {
        existing = {
          date: dateKey,
          paymentsCount: 0,
          paymentsTotal: 0,
          otherRevenuesCount: 0,
          otherRevenuesTotal: 0,
          teacherPayoutsCount: 0,
          teacherPayoutsTotal: 0,
          assistantPayoutsCount: 0,
          assistantPayoutsTotal: 0,
          expensesCount: 0,
          expensesTotal: 0,
          totalInflow: 0,
          totalOutflow: 0,
          netCashFlow: 0,
          totalTransactionsCount: 0,
        };
        daysMap.set(dateKey, existing);
      }
      return existing;
    };

    if (query.date) {
      ensureDay(query.date);
    }

    for (const entry of allEntries) {
      const day = ensureDay(entry.date);
      const isPositiveMovement = entry.amount > 0;
      if (isPositiveMovement) {
        day.totalTransactionsCount += 1;
      }
      if (entry.type === 'PAYMENT') {
        if (isPositiveMovement) day.paymentsCount += 1;
        day.paymentsTotal = roundMoney(day.paymentsTotal + entry.amount);
      } else if (entry.type === 'OTHER_REVENUE') {
        if (isPositiveMovement) day.otherRevenuesCount += 1;
        day.otherRevenuesTotal = roundMoney(day.otherRevenuesTotal + entry.amount);
      } else if (entry.type === 'TEACHER_PAYOUT') {
        if (isPositiveMovement) day.teacherPayoutsCount += 1;
        day.teacherPayoutsTotal = roundMoney(day.teacherPayoutsTotal + entry.amount);
      } else if (entry.type === 'ASSISTANT_PAYOUT') {
        if (isPositiveMovement) day.assistantPayoutsCount += 1;
        day.assistantPayoutsTotal = roundMoney(day.assistantPayoutsTotal + entry.amount);
      } else if (entry.type === 'EXPENSE') {
        if (isPositiveMovement) day.expensesCount += 1;
        day.expensesTotal = roundMoney(day.expensesTotal + entry.amount);
      }
      if (entry.type === 'PAYMENT' || entry.type === 'OTHER_REVENUE') {
        day.totalInflow = roundMoney(day.totalInflow + entry.amount);
      } else {
        day.totalOutflow = roundMoney(day.totalOutflow + entry.amount);
      }
      day.netCashFlow = roundMoney(day.totalInflow - day.totalOutflow);
    }

    const daysSummary = Array.from(daysMap.values())
      .map((day) =>
        canViewFullFinance
          ? day
          : {
              ...day,
              netCashFlow: 0,
            },
      )
      .sort((a, b) => b.date.localeCompare(a.date));

    const dateFilteredEntries = query.date
      ? allEntries.filter((e) => e.date === query.date)
      : allEntries;

    const rawSummary = this.computeSummary(dateFilteredEntries);
    const summary = canViewFullFinance
      ? rawSummary
      : {
          ...rawSummary,
          netCashFlow: 0,
        };

    let filteredEntries = dateFilteredEntries;
    if (query.type && query.type !== 'ALL') {
      filteredEntries = filteredEntries.filter((e) => e.type === query.type);
    }
    if (query.paymentMethod) {
      filteredEntries = filteredEntries.filter(
        (e) => e.paymentMethod === query.paymentMethod,
      );
    }
    if (query.search && query.search.trim()) {
      const q = query.search.trim().toLowerCase();
      filteredEntries = filteredEntries.filter(
        (e) =>
          e.referenceNumber.toLowerCase().includes(q) ||
          e.partyName.toLowerCase().includes(q) ||
          (e.partyCode && e.partyCode.toLowerCase().includes(q)) ||
          e.categoryLabel.toLowerCase().includes(q) ||
          (e.notes && e.notes.toLowerCase().includes(q)),
      );
    }

    return {
      yearMonth: resolvedYearMonth,
      selectedDate: query.date ?? null,
      daysSummary,
      summary,
      entries: filteredEntries,
    };
  }

  private computeSummary(entries: DailyLedgerEntry[]): DailyLedgerSummary {
    const s: DailyLedgerSummary = {
      paymentsCount: 0,
      paymentsTotal: 0,
      otherRevenuesCount: 0,
      otherRevenuesTotal: 0,
      teacherPayoutsCount: 0,
      teacherPayoutsTotal: 0,
      assistantPayoutsCount: 0,
      assistantPayoutsTotal: 0,
      expensesCount: 0,
      expensesTotal: 0,
      totalInflow: 0,
      totalOutflow: 0,
      netCashFlow: 0,
    };

    for (const entry of entries) {
      const isPositiveMovement = entry.amount > 0;
      if (entry.type === 'PAYMENT') {
        if (isPositiveMovement) s.paymentsCount += 1;
        s.paymentsTotal = roundMoney(s.paymentsTotal + entry.amount);
      } else if (entry.type === 'OTHER_REVENUE') {
        if (isPositiveMovement) s.otherRevenuesCount += 1;
        s.otherRevenuesTotal = roundMoney(s.otherRevenuesTotal + entry.amount);
      } else if (entry.type === 'TEACHER_PAYOUT') {
        if (isPositiveMovement) s.teacherPayoutsCount += 1;
        s.teacherPayoutsTotal = roundMoney(s.teacherPayoutsTotal + entry.amount);
      } else if (entry.type === 'ASSISTANT_PAYOUT') {
        if (isPositiveMovement) s.assistantPayoutsCount += 1;
        s.assistantPayoutsTotal = roundMoney(s.assistantPayoutsTotal + entry.amount);
      } else if (entry.type === 'EXPENSE') {
        if (isPositiveMovement) s.expensesCount += 1;
        s.expensesTotal = roundMoney(s.expensesTotal + entry.amount);
      }
      if (entry.type === 'PAYMENT' || entry.type === 'OTHER_REVENUE') {
        s.totalInflow = roundMoney(s.totalInflow + entry.amount);
      } else {
        s.totalOutflow = roundMoney(s.totalOutflow + entry.amount);
      }
    }

    s.netCashFlow = roundMoney(s.totalInflow - s.totalOutflow);
    return s;
  }
}
