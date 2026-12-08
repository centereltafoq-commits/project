import { Client } from 'pg';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaymentMethod, SystemRole } from '@edu-center/shared';
import { migrateDatabaseSchema } from '../../database/db-auto-bootstrap';
import * as schema from '../../database/schemas';
import { SettingsRepository } from '../settings/settings.repository';
import { EnrollmentsRepository } from '../groups/enrollments.repository';
import { CashflowReportsRepository } from '../reports/repositories/cashflow-reports.repository';
import { FinancialSummaryRepository } from '../reports/repositories/financial-summary.repository';
import { MonthlySettlementService } from './monthly-settlement.service';
import { PaymentsService } from './payments.service';
import { AssistantPayoutsRepository } from './repositories/assistant-payouts.repository';
import { DailyLedgerRepository } from './repositories/daily-ledger.repository';
import { lockFinanceMonths } from './repositories/finance-month-lock.util';
import { FinanceOverviewRepository } from './repositories/finance-overview.repository';
import { MonthlySettlementReadRepository } from './repositories/monthly-settlement-read.repository';
import { MonthlySettlementWriteRepository } from './repositories/monthly-settlement-write.repository';
import { PaymentsQueryRepository } from './repositories/payments-query.repository';
import { PaymentsRepository } from './repositories/payments.repository';
import { StaffRecordsRepository } from './repositories/staff-records.repository';
import { StudentRecordsRepository } from './repositories/student-records.repository';
import { TeacherPayoutsRepository } from './repositories/teacher-payouts.repository';
import { getAccountingDate } from './utils/money.util';

const connectionString = process.env.ACCOUNTING_TEST_DATABASE_URL;
const accountingSuite = connectionString ? describe : describe.skip;

accountingSuite('Accounting movements on PostgreSQL', () => {
  let client: Client;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let settlement: MonthlySettlementService;
  let snapshots: MonthlySettlementReadRepository;
  let service: PaymentsService;
  let teacherA: string;
  let teacherB: string;
  let groupA: string;
  let groupB: string;
  let studentId: string;
  let secondStudent: string;
  const actor = {
    id: '', email: 'fixture@localhost', fullName: 'Accounting fixture',
    roleCode: SystemRole.OWNER, permissions: [],
  };
  const month = '2025-10';

  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!/^\/edu_center_accounting_test_[a-z0-9_]+$/.test(url.pathname)) {
      throw new Error('An isolated edu_center_accounting_test_* database is required');
    }
    client = new Client({ connectionString });
    await client.connect();
    const existing = await client.query("SELECT count(*)::int AS count FROM pg_tables WHERE schemaname = 'public'");
    if (existing.rows[0]?.count !== 0) throw new Error('This test database must be empty');

    await migrateDatabaseSchema(connectionString!);
    db = drizzle(client, { schema });
    const [role] = await db.insert(schema.roles).values({ code: 'ACCOUNTING_FIXTURE', nameAr: 'اختبار' }).returning();
    const [user] = await db.insert(schema.users).values({
      fullName: actor.fullName, email: actor.email, passwordHash: 'fixture', roleId: role!.id,
    }).returning();
    actor.id = user!.id;
    [teacherA, teacherB] = (await db.insert(schema.teachers).values(['A', 'B'].map((name) => ({
      teacherCode: 'T-' + name, fullName: name, specialization: 'Fixture', phone: name, contractDate: '2025-01-01',
    }))).returning()).map((teacher) => teacher.id) as [string, string];
    [groupA, groupB] = (await db.insert(schema.groups).values([teacherA, teacherB].map((teacher, index) => ({
      primaryTeacherId: teacher, groupCode: 'G-' + index, name: 'Group ' + index, subject: 'Fixture',
      gradeLevel: 'Fixture', monthlyPrice: '200.00', monthlySessionsCount: 4, calculatedSessionPrice: '50.00',
    }))).returning()).map((group) => group.id) as [string, string];
    await db.insert(schema.financialPolicies).values([groupA, groupB].map((groupId) => ({
      groupId, revenueSplitMethod: 'FIXED_PER_STUDENT', teacherSharePerStudent: '120.00', centerSharePerStudent: '80.00',
    })));
    await db.insert(schema.systemSettings).values({ partialPaymentSplitPriority: 'TEACHER_FIRST' });
    [studentId, secondStudent] = (await db.insert(schema.students).values(['S1', 'S2'].map((name) => ({
      studentCode: name, fullName: name, registrationDate: '2025-10-01', gradeLevel: 'Fixture',
    }))).returning()).map((student) => student.id) as [string, string];
    await db.insert(schema.enrollments).values([
      [studentId, groupA, '150.00'], [studentId, groupB, '200.00'], [secondStudent, groupA, '200.00'],
    ].map(([student, group, price]) => ({
      studentId: student!, groupId: group!, startDate: month + '-01', agreedMonthlyPrice: price!,
      agreedSessionsCount: 4, agreedSessionPrice: '50.00', hasCustomPricing: price === '150.00',
    })));
    snapshots = new MonthlySettlementReadRepository(db);
    const cache = { get: async () => false, set: async () => {}, invalidatePrefix: async () => {} } as any;
    const audit = { record: async () => {} } as any;
    settlement = new MonthlySettlementService(
      new FinanceOverviewRepository(db), snapshots, new StudentRecordsRepository(db),
      new StaffRecordsRepository(db), new MonthlySettlementWriteRepository(db), audit, cache,
    );
    service = new PaymentsService(new PaymentsQueryRepository(db), new PaymentsRepository(db), settlement, audit, cache);
  });

  afterAll(async () => { await client?.end(); });

  it('keeps the agreed fee and rolls back a receipt if the post-payment calculation fails', async () => {
    const fetchSnapshot = snapshots.fetchMonthSettlementSnapshot.bind(snapshots);
    const spy = vi.spyOn(snapshots, 'fetchMonthSettlementSnapshot')
      .mockImplementationOnce(fetchSnapshot)
      .mockRejectedValueOnce(new Error('settlement failure fixture'));
    try {
      await expect(service.collectPayment({
        studentId, yearMonth: month, amount: 25, receiptNumber: 'FAILED-25',
        allocations: [{ groupId: groupA, amount: 25 }],
      }, actor)).rejects.toThrow('settlement failure fixture');
    } finally {
      spy.mockRestore();
    }
    expect(await db.select().from(schema.payments).where(eq(schema.payments.receiptNumber, 'FAILED-25'))).toEqual([]);

    await expect(service.collectPayment({
      studentId, yearMonth: '2025-09', amount: 25, allocations: [{ groupId: groupA, amount: 25 }],
    }, actor)).rejects.toMatchObject({ status: 400 });
    await expect(service.collectPayment({
      studentId, yearMonth: month, amount: 50, allocations: [{ groupId: groupA, amount: 49.99 }],
    }, actor)).rejects.toMatchObject({ status: 400 });
    expect(await db.select().from(schema.payments)).toEqual([]);
  });

  it('reconciles split receipts, instructor changes, and late collections on a closed month', async () => {
    await service.collectPayment({
      studentId, yearMonth: month, amount: 120, paymentDate: '2025-11-04',
      allocations: [{ groupId: groupA, amount: 50 }, { groupId: groupB, amount: 70 }],
    }, actor);
    const ledger = new DailyLedgerRepository(db);
    expect((await ledger.getDailyLedger({ yearMonth: month })).summary.netCashFlow).toBe(0);
    expect((await ledger.getDailyLedger({ yearMonth: '2025-11' })).summary.netCashFlow).toBe(120);
    const financialSummary = await new FinancialSummaryRepository(db).getFinancialSummaryReport('2025-11');
    expect(financialSummary.data.find((row) => row.id === 'net-cash')?.amount).toBe(120);
    const cashflow = new CashflowReportsRepository(db);
    const report = await cashflow.getCollectionsReport({ groupId: groupA, teacherId: teacherA }, month, {
      page: 1, limit: 20, offset: 0,
    });
    expect(report.data.map((row) => row.amount)).toEqual([50]);

    const [studentRecord] = await db.select().from(schema.studentMonthlyRecords).where(and(
      eq(schema.studentMonthlyRecords.studentId, studentId),
      eq(schema.studentMonthlyRecords.groupId, groupA),
      eq(schema.studentMonthlyRecords.yearMonth, month),
    ));
    expect(studentRecord).toMatchObject({ totalDue: '150.00', totalPaid: '50.00', remainingBalance: '100.00' });
    await db.update(schema.groups).set({ primaryTeacherId: teacherB }).where(eq(schema.groups.id, groupA));
    await db.update(schema.systemSettings).set({ partialPaymentSplitPriority: 'CENTER_FIRST' });
    await service.collectPayment({
      studentId, yearMonth: month, amount: 50, paymentDate: '2025-11-05',
      allocations: [{ groupId: groupA, amount: 50 }],
    }, actor);
    const groupDues = () => db.select().from(schema.teacherDues).where(and(
      eq(schema.teacherDues.groupId, groupA), eq(schema.teacherDues.yearMonth, month),
    ));
    expect(await groupDues()).toEqual(expect.arrayContaining([
      expect.objectContaining({ teacherId: teacherA, teacherAmount: '50.00', centerAmount: '0.00' }),
      expect.objectContaining({ teacherId: teacherB, teacherAmount: '0.00', centerAmount: '50.00' }),
    ]));
    await settlement.closeMonth(month, actor);
    await db.update(schema.systemSettings).set({ partialPaymentSplitPriority: 'TEACHER_FIRST' });
    const lateReceipt = await service.collectPayment({
      studentId, yearMonth: month, amount: 50, paymentDate: '2025-11-06',
      allocations: [{ groupId: groupA, amount: 50 }],
    }, actor);
    expect((await groupDues()).find((due) => due.teacherId === teacherB)).toMatchObject({
      teacherAmount: '20.00', centerAmount: '80.00', isLocked: true,
    });

    await service.reversePayment(lateReceipt.id, 'Returned to student', actor);
    expect((await groupDues()).find((due) => due.teacherId === teacherB)).toMatchObject({
      teacherAmount: '0.00', centerAmount: '50.00', isLocked: true,
    });
    const originalDay = await ledger.getDailyLedger({ date: '2025-11-06' });
    const reversalDay = await ledger.getDailyLedger({ date: getAccountingDate() });
    expect(originalDay.summary.totalInflow).toBe(50);
    expect(reversalDay.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ direction: 'OUTFLOW', amount: -50 }),
    ]));
    await expect(service.reversePayment(lateReceipt.id, undefined, actor)).rejects.toMatchObject({ status: 409 });
  });

  it('retains the source balance when the transfer starts next month and reverses payouts by entry', async () => {
    const billingMonth = '2025-12';
    const enrollment = await db.query.enrollments.findFirst({ where: and(
      eq(schema.enrollments.studentId, secondStudent), eq(schema.enrollments.groupId, groupA),
    ) });
    await service.collectPayment({
      studentId: secondStudent, yearMonth: billingMonth, amount: 70, paymentDate: '2025-12-05',
      allocations: [{ groupId: groupA, amount: 70 }],
    }, actor);
    await new EnrollmentsRepository(db).transferEnrollmentTx({
      enrollmentId: enrollment!.id, sourceGroupId: groupA, targetGroupId: groupB,
      effectiveYearMonth: '2026-01', billingMode: 'NEXT_MONTH', actorUserId: actor.id,
    });
    await settlement.recalculateMonth(billingMonth);
    const balance = await db.query.studentMonthlyRecords.findFirst({ where: and(
      eq(schema.studentMonthlyRecords.studentId, secondStudent),
      eq(schema.studentMonthlyRecords.groupId, groupA),
      eq(schema.studentMonthlyRecords.yearMonth, billingMonth),
    ) });
    expect(balance).toMatchObject({ remainingBalance: '130.00' });

    const payouts = new TeacherPayoutsRepository(db);
    const original = await payouts.createTx({
      teacherId: teacherB, groupId: groupA, yearMonth: billingMonth, amount: 40,
      paymentMethod: PaymentMethod.CASH, referenceNumber: 'PAYOUT-40', payoutDate: '2025-12-05',
      paidByUserId: actor.id,
    });
    const reversal = await payouts.reverseTx(original.id, { actorId: actor.id });
    expect(await db.query.teacherPayouts.findFirst({ where: eq(schema.teacherPayouts.id, original.id) }))
      .toMatchObject({ amount: '40.00' });
    expect(await db.query.teacherPayouts.findFirst({ where: eq(schema.teacherPayouts.id, reversal.reversalId) }))
      .toMatchObject({ amount: '-40.00', reversesPayoutId: original.id });
  });

  it('adjusts locked per-paid assistant dues on the first late payment and its final reversal', async () => {
    const yearMonth = '2026-02';
    const [linked, global, fixed] = await db.insert(schema.assistants).values([
      { assistantCode: 'LATE-LINKED', fullName: 'Linked', phone: '10', calculationMethod: 'PER_PAID_STUDENT', rateValue: '99.00' },
      { assistantCode: 'LATE-GLOBAL', fullName: 'Global', phone: '11', calculationMethod: 'PER_PAID_STUDENT', rateValue: '5.00' },
      { assistantCode: 'LATE-FIXED', fullName: 'Fixed', phone: '12', calculationMethod: 'FIXED_MONTHLY', rateValue: '40.00' },
    ]).returning();
    await db.insert(schema.groupAssistants).values({
      groupId: groupA, assistantId: linked!.id, overrideRateValue: '20.00',
    });

    await settlement.closeMonth(yearMonth, actor);
    await db.update(schema.groupAssistants).set({ overrideRateValue: '30.00' })
      .where(eq(schema.groupAssistants.assistantId, linked!.id));
    await db.update(schema.assistants).set({ rateValue: '9.00' })
      .where(eq(schema.assistants.id, global!.id));

    const balances = async () => {
      const records = await db.select().from(schema.assistantMonthlyRecords)
        .where(eq(schema.assistantMonthlyRecords.yearMonth, yearMonth));
      return [linked, global, fixed].map((assistant) => {
        const record = records.find((item) => item.assistantId === assistant!.id);
        return [record?.totalDues, record?.remainingBalance, record?.isClosed];
      });
    };
    const collect = (amount: number) => service.collectPayment({
      studentId, yearMonth, amount, paymentDate: '2026-03-05',
      allocations: [{ groupId: groupA, amount }],
    }, actor);

    const first = await collect(30);
    expect(await balances()).toEqual([
      ['20.00', '20.00', true], ['5.00', '5.00', true], ['40.00', '40.00', true],
    ]);
    const second = await collect(10);
    await service.reversePayment(first.id, undefined, actor);
    expect(await balances()).toEqual([
      ['20.00', '20.00', true], ['5.00', '5.00', true], ['40.00', '40.00', true],
    ]);

    await service.reversePayment(second.id, undefined, actor);
    expect(await balances()).toEqual([
      ['0.00', '0.00', true], ['0.00', '0.00', true], ['40.00', '40.00', true],
    ]);

    const batch = await service.collectGroupBatch({
      groupId: groupA, yearMonth, paymentDate: '2026-03-05', items: [{ studentId, amount: 15 }],
    }, actor);
    const [receipt] = batch.receipts;
    expect(await balances()).toEqual([
      ['20.00', '20.00', true], ['5.00', '5.00', true], ['40.00', '40.00', true],
    ]);
    const [due] = await db.select().from(schema.assistantDues).where(and(
      eq(schema.assistantDues.assistantId, linked!.id),
      eq(schema.assistantDues.yearMonth, yearMonth),
    ));
    expect(due).toMatchObject({ studentsCount: 1, amount: '20.00', isLocked: true });

    const payouts = new AssistantPayoutsRepository(db);
    const payout = await payouts.createTx({
      assistantId: linked!.id, yearMonth, amount: 20, paymentMethod: PaymentMethod.CASH,
      referenceNumber: 'LATE-ASSISTANT-PAYOUT', payoutDate: '2026-03-05', paidByUserId: actor.id,
    });
    await service.reversePayment(receipt!.id, undefined, actor);
    expect(await balances()).toEqual([
      ['0.00', '0.00', true], ['0.00', '0.00', true], ['40.00', '40.00', true],
    ]);
    expect(await db.query.assistantPayouts.findFirst({ where: eq(schema.assistantPayouts.id, payout.id) }))
      .toMatchObject({ amount: '20.00' });
    expect(await db.query.assistantMonthlyRecords.findFirst({ where: and(
      eq(schema.assistantMonthlyRecords.assistantId, linked!.id),
      eq(schema.assistantMonthlyRecords.yearMonth, yearMonth),
    ) })).toMatchObject({ totalDues: '0.00', totalPaidOut: '20.00', remainingBalance: '0.00' });
  });

  it('clears receipts and resets paid balances while retaining closed bills, enrollments, expenses and staff payouts', async () => {
    await db.insert(schema.expenses).values({
      category: 'RENT', title: 'Existing expense', amount: '10.00', expenseDate: '2025-12-01', yearMonth: '2025-12',
    });
    await db.insert(schema.studentMonthBillings).values({
      studentId, groupId: groupA, yearMonth: '2025-12', amount: '150.00',
    });
    const enrollmentsBefore = await db.select().from(schema.enrollments);
    const payoutIds = (await db.select({ id: schema.teacherPayouts.id }).from(schema.teacherPayouts)).map(r => r.id).sort();
    const before = await db.select().from(schema.studentMonthlyRecords);
    expect(before.some(row => Number(row.totalPaid) > 0 && row.isClosed)).toBe(true);

    const pendingClient = new Client({ connectionString });
    await pendingClient.connect();
    const pendingDb = drizzle(pendingClient, { schema });
    let notifyLocked!: () => void;
    let releaseLock!: () => void;
    const locked = new Promise<void>((resolve) => { notifyLocked = resolve; });
    const release = new Promise<void>((resolve) => { releaseLock = resolve; });
    const pending = pendingDb.transaction(async (tx) => {
      await lockFinanceMonths(tx, ['2099-01']);
      notifyLocked();
      await release;
    });
    try {
      await locked;
      await client.query('SET lock_timeout = 200');
      await expect(new SettingsRepository(db).clearOperationalData(false)).rejects.toThrow(/lock timeout/);
    } finally {
      releaseLock();
      await pending;
      await pendingClient.end();
      await client.query('RESET lock_timeout');
    }

    await new SettingsRepository(db).clearOperationalData(false);

    expect(await db.select().from(schema.payments)).toHaveLength(0);
    expect(await db.select().from(schema.paymentAllocations)).toHaveLength(0);
    expect(await db.select().from(schema.enrollments)).toEqual(enrollmentsBefore);
    expect(await db.select().from(schema.studentMonthBillings)).toHaveLength(1);
    expect(await db.select().from(schema.expenses)).toHaveLength(1);
    expect((await db.select({ id: schema.teacherPayouts.id }).from(schema.teacherPayouts)).map(r => r.id).sort()).toEqual(payoutIds);
    const after = await db.select().from(schema.studentMonthlyRecords);
    expect(after).toHaveLength(before.length);
    const beforeById = new Map(before.map(row => [row.id, row]));
    for (const row of after) {
      const original = beforeById.get(row.id)!;
      expect(row).toMatchObject({
        yearMonth: original.yearMonth, totalDue: original.totalDue, isClosed: original.isClosed,
        totalPaid: '0.00', remainingBalance: original.totalDue,
      });
    }
  });
});
