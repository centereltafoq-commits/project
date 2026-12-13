import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { ExpenseCategory } from '@edu-center/shared';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import { fetchCalendarCashFlow } from '../../finance/repositories/calendar-cash-flow.util';
import {
  assistantDues,
  assistantMonthlyRecords,
  assistantPayouts,
  expenses,
  payments,
  studentMonthlyRecords,
  teacherDues,
  teacherMonthlyRecords,
  teacherPayouts,
} from '../../../database/schemas';
import { createPaginatedResult } from '../../../common/utils/pagination.util';
import { ReportSummaryKpi } from '../reports.types';
import { EXPENSE_CATEGORY_AR } from '../utils/report-labels.util';

@Injectable()
export class FinancialSummaryRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async getFinancialSummaryReport(yearMonth: string, date?: string) {
    if (date) {
      return this.getDailyFinancialSummaryReport(date);
    }

    const [
      [stuRow],
      [payRow],
      calendarCashFlow,
      [teacherShareRow],
      [teacherPaidRow],
      [assistantDueRow],
      [assistantPaidRow],
      expCategoriesRows,
    ] = await Promise.all([
      this.db
        .select({
          totalRevenue: sql<string>`COALESCE(SUM(${studentMonthlyRecords.totalDue}), 0)::text`,
          totalReceivables: sql<string>`COALESCE(SUM(CASE WHEN ${studentMonthlyRecords.remainingBalance} > 0 THEN ${studentMonthlyRecords.remainingBalance} ELSE 0 END), 0)::text`,
        })
        .from(studentMonthlyRecords)
        .where(eq(studentMonthlyRecords.yearMonth, yearMonth)),
      this.db
        .select({ collected: sql<string>`COALESCE(SUM(${payments.amount}), 0)::text` })
        .from(payments)
        .where(eq(payments.yearMonth, yearMonth)),
      fetchCalendarCashFlow(this.db, yearMonth),
      this.db.execute<{ teacher_share: string; center_share: string }>(sql`
        SELECT
          COALESCE(
            NULLIF((SELECT SUM(${teacherMonthlyRecords.totalDues}) FROM ${teacherMonthlyRecords} WHERE ${teacherMonthlyRecords.yearMonth} = ${yearMonth}), 0),
            (SELECT SUM(${teacherDues.teacherAmount}) FROM ${teacherDues} WHERE ${teacherDues.yearMonth} = ${yearMonth}),
            0
          )::text AS teacher_share,
          COALESCE((SELECT SUM(${teacherDues.centerAmount}) FROM ${teacherDues} WHERE ${teacherDues.yearMonth} = ${yearMonth}), 0)::text AS center_share
      `).then((r) => r.rows),
      this.db
        .select({ paid: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)::text` })
        .from(teacherPayouts)
        .where(eq(teacherPayouts.yearMonth, yearMonth)),
      this.db.execute<{ assistant_dues: string }>(sql`
        SELECT COALESCE(
          NULLIF((SELECT SUM(${assistantMonthlyRecords.totalDues}) FROM ${assistantMonthlyRecords} WHERE ${assistantMonthlyRecords.yearMonth} = ${yearMonth}), 0),
          (SELECT SUM(${assistantDues.amount}) FROM ${assistantDues} WHERE ${assistantDues.yearMonth} = ${yearMonth}),
          0
        )::text AS assistant_dues
      `).then((r) => r.rows),
      this.db
        .select({ paid: sql<string>`COALESCE(SUM(${assistantPayouts.amount}), 0)::text` })
        .from(assistantPayouts)
        .where(eq(assistantPayouts.yearMonth, yearMonth)),
      this.db
        .select({
          category: expenses.category,
          amount: sql<string>`COALESCE(SUM(${expenses.amount}), 0)::text`,
        })
        .from(expenses)
        .where(eq(expenses.yearMonth, yearMonth))
        .groupBy(expenses.category),
    ]);

    const totalRevenue = Number(stuRow?.totalRevenue ?? 0);
    const totalReceivables = Number(stuRow?.totalReceivables ?? 0);
    const totalCollected = Number(payRow?.collected ?? 0);
    const actualMonthCashCollected = calendarCashFlow.collected;
    const teacherShare = Number(teacherShareRow?.teacher_share ?? 0);
    const centerShare = Number(Number(teacherShareRow?.center_share ?? 0).toFixed(2));
    const teacherPaid = Number(teacherPaidRow?.paid ?? 0);
    const assistantDuesSum = Number(assistantDueRow?.assistant_dues ?? 0);
    const assistantPaid = Number(assistantPaidRow?.paid ?? 0);

    const expByCat = new Map(expCategoriesRows.map((e) => [e.category, Number(e.amount)]));
    const totalExpenses = Array.from(expByCat.values()).reduce((a, b) => a + b, 0);
    // تُخصم صرفيات المساعدين الفعلية فقط (عند الصرف) من نصيب السنتر
    const netCenterResult = Number((centerShare - assistantPaid - totalExpenses).toFixed(2));
    const netCashFlow = calendarCashFlow.netCashFlow;

    const expenseRows = Object.values(ExpenseCategory).map((cat) => ({
      id: `exp-${cat}`,
      sectionAr: 'تفصيل المصروفات التشغيلية',
      lineItemAr: EXPENSE_CATEGORY_AR[cat] || cat,
      amount: expByCat.get(cat) ?? 0,
      rowKind: 'DEDUCTION',
      notes: 'مصروف تشغيلي شهري',
    }));

    const statementRows = [
      { id: 'rev-gross', sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'إجمالي المستحقات المطلوبة من الطلاب (الفواتير)', amount: totalRevenue, rowKind: 'INFLOW', notes: 'إجمالي قيمة الاشتراكات المسجلة على الطلاب عن هذا الشهر (قبل التحصيل)' },
      { id: 'rev-coll', sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'المحصّل فعليًا عن اشتراكات هذا الشهر', amount: totalCollected, rowKind: 'INFLOW', notes: 'الأساس المعتمد لاحتساب نصيب المدرسين والسنتر (المبالغ التي دخلت الخزينة فعلياً)' },
      { id: 'rev-cash-window', sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'المحصّل خلال أيام الشهر', amount: actualMonthCashCollected, rowKind: 'INFLOW', notes: 'إجمالي الحركات بتاريخ التحصيل خلال الشهر، بما فيها المتأخرات' },
      { id: 'rev-rec', sectionAr: 'الإيرادات والتحصيل', lineItemAr: 'متأخرات ومديونيات الطلاب المتبقية', amount: totalReceivables, rowKind: 'SUBTOTAL', notes: 'مستحقات لم تُحصّل بعد (لا تدخل في نصيب المدرس أو السنتر حتى يتم تحصيلها)' },
      { id: 'split-tch', sectionAr: 'توزيع أنصبة المجموعات (على المحصّل الفعلي)', lineItemAr: 'نصيب المدرسين المستحق (من المحصّل الفعلي)', amount: teacherShare, rowKind: 'DEDUCTION', notes: `محسوب على المبالغ التي دخلت الخزينة فعلياً — المنصرف الفعلي للمدرسين: ${teacherPaid} ج.م` },
      { id: 'split-ctr', sectionAr: 'توزيع أنصبة المجموعات (على المحصّل الفعلي)', lineItemAr: 'مستحقات السنتر (من المحصّل الفعلي)', amount: centerShare, rowKind: 'SUBTOTAL', notes: 'نصيب السنتر من المبالغ المحصّلة فعلياً بالمجموعات' },
      { id: 'ast-dues', sectionAr: 'صرفيات ومستحقات المساعدين', lineItemAr: 'المنصرف الفعلي للمساعدين', amount: assistantPaid, rowKind: 'DEDUCTION', notes: `يُخصم من مستحقات السنتر عند الصرف الفعلي فقط — إجمالي المستحق المحسوب: ${assistantDuesSum} ج.م` },
      ...expenseRows,
      { id: 'exp-total', sectionAr: 'إجمالي المصروفات', lineItemAr: 'مجموع المصروفات التشغيلية للشهر', amount: totalExpenses, rowKind: 'SUBTOTAL', notes: 'تُخصم من مستحقات السنتر لحساب صافي الربح' },
      { id: 'net-acc', sectionAr: 'صافي النتيجة', lineItemAr: 'صافي ربح السنتر', amount: netCenterResult, rowKind: 'NET', notes: 'مستحقات السنتر (من المحصّل الفعلي) - المصروفات التشغيلية - المنصرف الفعلي للمساعدين' },
      { id: 'net-cash', sectionAr: 'صافي النتيجة', lineItemAr: 'صافي التدفق النقدي الفعلي بالخزينة', amount: netCashFlow, rowKind: 'NET', notes: 'التحصيل والمنصرف خلال أيام الشهر حسب تاريخ الحركة' },
    ];

    const summary: ReportSummaryKpi[] = [
      { key: 'rev', label: 'إجمالي إيرادات المجموعات', value: totalRevenue, format: 'currency', tone: 'primary' },
      { key: 'coll', label: 'التحصيل الفعلي', value: totalCollected, format: 'currency', tone: 'success' },
      { key: 'ctrShare', label: 'مستحقات السنتر', value: centerShare, format: 'currency', tone: 'purple' },
      { key: 'net', label: 'صافي ربح السنتر', value: netCenterResult, format: 'currency', tone: netCenterResult >= 0 ? 'success' : 'danger' },
      { key: 'cashFlow', label: 'صافي التدفق النقدي', value: netCashFlow, format: 'currency', tone: netCashFlow >= 0 ? 'success' : 'danger' },
    ];

    return {
      ...createPaginatedResult(statementRows, statementRows.length, 1, statementRows.length),
      summary,
    };
  }

  private async getDailyFinancialSummaryReport(date: string) {
    const [
      [payRow],
      [teacherPaidRow],
      [assistantPaidRow],
      expCategoriesRows,
    ] = await Promise.all([
      this.db
        .select({
          collected: sql<string>`COALESCE(SUM(${payments.amount}), 0)::text`,
          count: sql<number>`COUNT(*) FILTER (WHERE ${payments.amount} > 0)::int`,
          reversalsCount: sql<number>`COUNT(*) FILTER (WHERE ${payments.amount} < 0)::int`,
        })
        .from(payments)
        .where(eq(payments.paymentDate, date)),
      this.db
        .select({
          paid: sql<string>`COALESCE(SUM(${teacherPayouts.amount}), 0)::text`,
          count: sql<number>`COUNT(*) FILTER (WHERE ${teacherPayouts.amount} > 0)::int`,
          reversalsCount: sql<number>`COUNT(*) FILTER (WHERE ${teacherPayouts.amount} < 0)::int`,
        })
        .from(teacherPayouts)
        .where(eq(teacherPayouts.payoutDate, date)),
      this.db
        .select({
          paid: sql<string>`COALESCE(SUM(${assistantPayouts.amount}), 0)::text`,
          count: sql<number>`COUNT(*) FILTER (WHERE ${assistantPayouts.amount} > 0)::int`,
          reversalsCount: sql<number>`COUNT(*) FILTER (WHERE ${assistantPayouts.amount} < 0)::int`,
        })
        .from(assistantPayouts)
        .where(eq(assistantPayouts.payoutDate, date)),
      this.db
        .select({
          category: expenses.category,
          amount: sql<string>`COALESCE(SUM(${expenses.amount}), 0)::text`,
        })
        .from(expenses)
        .where(eq(expenses.expenseDate, date))
        .groupBy(expenses.category),
    ]);

    const totalCollected = Number(payRow?.collected ?? 0);
    const paymentsCount = Number(payRow?.count ?? 0);
    const paymentReversalsCount = Number(payRow?.reversalsCount ?? 0);
    const teacherPaid = Number(teacherPaidRow?.paid ?? 0);
    const teacherPayoutsCount = Number(teacherPaidRow?.count ?? 0);
    const teacherReversalsCount = Number(teacherPaidRow?.reversalsCount ?? 0);
    const assistantPaid = Number(assistantPaidRow?.paid ?? 0);
    const assistantPayoutsCount = Number(assistantPaidRow?.count ?? 0);
    const assistantReversalsCount = Number(assistantPaidRow?.reversalsCount ?? 0);

    const expByCat = new Map(expCategoriesRows.map((e) => [e.category, Number(e.amount)]));
    const totalExpenses = Array.from(expByCat.values()).reduce((a, b) => a + b, 0);
    const totalOutflow = Number((teacherPaid + assistantPaid + totalExpenses).toFixed(2));
    const netCashFlow = Number((totalCollected - totalOutflow).toFixed(2));

    const expenseRows = Object.values(ExpenseCategory).map((cat) => ({
      id: `exp-${cat}`,
      sectionAr: 'تفصيل المصروفات التشغيلية لليوم',
      lineItemAr: EXPENSE_CATEGORY_AR[cat] || cat,
      amount: expByCat.get(cat) ?? 0,
      rowKind: 'DEDUCTION',
      notes: `مصروف مسجل بتاريخ ${date}`,
    }));

    const statementRows = [
      {
        id: 'rev-coll',
        sectionAr: 'الإيرادات والتحصيل لليوم',
        lineItemAr: 'إجمالي تحصيلات الطلاب خلال اليوم',
        amount: totalCollected,
        rowKind: 'INFLOW',
        notes: paymentReversalsCount > 0
          ? `عدد إيصالات التحصيل: ${paymentsCount} إيصال (ومرتجع/عكس: ${paymentReversalsCount}) (${date})`
          : `عدد إيصالات التحصيل: ${paymentsCount} إيصال (${date})`,
      },
      {
        id: 'split-tch',
        sectionAr: 'المنصرف للمدرسين والمساعدين',
        lineItemAr: 'إجمالي صرفيات المدرسين في اليوم',
        amount: teacherPaid,
        rowKind: 'DEDUCTION',
        notes: teacherReversalsCount > 0
          ? `عدد حركات الصرف للمدرسين: ${teacherPayoutsCount} (وعكس: ${teacherReversalsCount})`
          : `عدد حركات الصرف للمدرسين: ${teacherPayoutsCount}`,
      },
      {
        id: 'ast-dues',
        sectionAr: 'المنصرف للمدرسين والمساعدين',
        lineItemAr: 'إجمالي صرفيات المساعدين في اليوم',
        amount: assistantPaid,
        rowKind: 'DEDUCTION',
        notes: assistantReversalsCount > 0
          ? `عدد حركات الصرف للمساعدين: ${assistantPayoutsCount} (وعكس: ${assistantReversalsCount})`
          : `عدد حركات الصرف للمساعدين: ${assistantPayoutsCount}`,
      },
      ...expenseRows,
      {
        id: 'exp-total',
        sectionAr: 'إجمالي المصروفات',
        lineItemAr: 'مجموع المصروفات التشغيلية لليوم',
        amount: totalExpenses,
        rowKind: 'SUBTOTAL',
        notes: 'مجموع كافة بنود المصروفات المسجلة في هذا اليوم',
      },
      {
        id: 'outflow-total',
        sectionAr: 'صافي النتيجة اليومية',
        lineItemAr: 'إجمالي المنصرف النقدي (مدرسين + مساعدين + مصروفات)',
        amount: totalOutflow,
        rowKind: 'SUBTOTAL',
        notes: `إجمالي المبالغ الخارجة في يوم ${date}`,
      },
      {
        id: 'net-cash',
        sectionAr: 'صافي النتيجة اليومية',
        lineItemAr: 'صافي التدفق النقدي الفعلي لليوم',
        amount: netCashFlow,
        rowKind: 'NET',
        notes: 'التحصيل الفعلي لليوم - إجمالي المنصرف لليوم',
      },
    ];

    const summary: ReportSummaryKpi[] = [
      { key: 'coll', label: 'تحصيلات اليوم', value: totalCollected, format: 'currency', tone: 'success' },
      { key: 'staffOut', label: 'صرفيات المدرسين والمساعدين', value: Number((teacherPaid + assistantPaid).toFixed(2)), format: 'currency', tone: 'purple' },
      { key: 'exp', label: 'مصروفات اليوم التشغيلية', value: totalExpenses, format: 'currency', tone: 'warning' },
      { key: 'cashFlow', label: 'صافي حركة الخزينة لليوم', value: netCashFlow, format: 'currency', tone: netCashFlow >= 0 ? 'success' : 'danger' },
    ];

    return {
      ...createPaginatedResult(statementRows, statementRows.length, 1, statementRows.length),
      summary,
    };
  }
}
