import { getReversalValues, MovementReversalInput } from './movement-reversal.util';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import { DRIZZLE_DB, DrizzleDatabase } from '../../../database/database.module';
import {
  assistantMonthlyRecords,
  assistantPayouts,
  assistants,
  auditLogs,
  users,
} from '../../../database/schemas';
import { normalizePagination } from '../../../common/utils/pagination.util';
import { AssistantPayoutsQueryDto } from '../dto/payments-payouts.dto';
import {
  assertPayoutWithinRemainingBalance,
  parseMoney,
  roundMoney,
  toMoneyString,
} from '../utils/money.util';
import {
  assertCalendarDateMonthOpen,
  type FinanceTransaction,
  getFinanceMonthClosedAt,
  lockFinanceMonths,
} from './finance-month-lock.util';

export interface CreateAssistantPayoutTxInput {
  referenceNumber: string;
  assistantId: string;
  yearMonth: string;
  amount: number;
  payoutDate: string;
  paymentMethod: string;
  paidByUserId: string;
  notes?: string;
}

@Injectable()
export class AssistantPayoutsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDatabase) {}

  async findPaginated(query: AssistantPayoutsQueryDto) {
    const { page, limit, offset } = normalizePagination(query.page, query.limit);
    const conditions: SQL[] = [];

    const isExactCalendarDayDrawer =
      Boolean(query.date) && (!query.yearMonth || query.date!.slice(0, 7) === query.yearMonth);
    if (query.yearMonth && !isExactCalendarDayDrawer) {
      conditions.push(eq(assistantPayouts.yearMonth, query.yearMonth));
    }
    if (query.date) conditions.push(eq(assistantPayouts.payoutDate, query.date));
    if (query.assistantId) {
      conditions.push(eq(assistantPayouts.assistantId, query.assistantId));
    }
    if (query.paymentMethod) {
      conditions.push(eq(assistantPayouts.paymentMethod, query.paymentMethod));
    }
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(
          ilike(assistantPayouts.referenceNumber, pattern),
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
          id: assistantPayouts.id,
          referenceNumber: assistantPayouts.referenceNumber,
          assistantId: assistantPayouts.assistantId,
          assistantCode: assistants.assistantCode,
          assistantName: assistants.fullName,
          yearMonth: assistantPayouts.yearMonth,
          amount: assistantPayouts.amount,
          payoutDate: assistantPayouts.payoutDate,
          paymentMethod: assistantPayouts.paymentMethod,
          paidByUserId: assistantPayouts.paidByUserId,
          paidByName: users.fullName,
          notes: assistantPayouts.notes,
          createdAt: assistantPayouts.createdAt,
          isReversed: sql<boolean>`EXISTS (SELECT 1 FROM assistant_payouts AS reversal WHERE reversal.reverses_payout_id = ${assistantPayouts.id})`,
        })
        .from(assistantPayouts)
        .innerJoin(assistants, eq(assistants.id, assistantPayouts.assistantId))
        .leftJoin(users, eq(users.id, assistantPayouts.paidByUserId))
        .where(whereClause)
        .orderBy(desc(assistantPayouts.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(assistantPayouts)
        .innerJoin(assistants, eq(assistants.id, assistantPayouts.assistantId))
        .where(whereClause),
    ]);

    return {
      rows: rows.map((r) => ({ ...r, amount: parseMoney(r.amount) })),
      total: Number(total),
      page,
      limit,
    };
  }

  async createTx(input: CreateAssistantPayoutTxInput) {
    const now = new Date();

    return this.db.transaction(async (tx) => {
      const calendarYm = input.payoutDate?.slice(0, 7);
      await lockFinanceMonths(
        tx,
        calendarYm ? [input.yearMonth, calendarYm] : [input.yearMonth],
      );
      await assertCalendarDateMonthOpen(tx, input.payoutDate, input.yearMonth);

      const [assistant] = await tx
        .select()
        .from(assistants)
        .where(eq(assistants.id, input.assistantId))
        .limit(1);
      if (!assistant) throw new NotFoundException('المساعد غير موجود');

      const [dup] = await tx
        .select({ id: assistantPayouts.id })
        .from(assistantPayouts)
        .where(eq(assistantPayouts.referenceNumber, input.referenceNumber))
        .limit(1);
      if (dup) throw new ConflictException('رقم مرجع الصرف مستخدم مسبقاً');

      const [monthly] = await tx
        .select()
        .from(assistantMonthlyRecords)
        .where(
          and(
            eq(assistantMonthlyRecords.assistantId, input.assistantId),
            eq(assistantMonthlyRecords.yearMonth, input.yearMonth),
          ),
        )
        .for('update');

      assertPayoutWithinRemainingBalance(monthly, input.amount);

      const [created] = await tx
        .insert(assistantPayouts)
        .values({
          referenceNumber: input.referenceNumber,
          assistantId: input.assistantId,
          yearMonth: input.yearMonth,
          amount: toMoneyString(input.amount),
          payoutDate: input.payoutDate,
          paymentMethod: input.paymentMethod,
          paidByUserId: input.paidByUserId,
          notes: input.notes ?? null,
        })
        .returning();

      if (monthly) {
        const newPaidOut = roundMoney(parseMoney(monthly.totalPaidOut) + input.amount);
        const newRemaining = roundMoney(
          Math.max(0, parseMoney(monthly.totalDues) - newPaidOut),
        );
        await tx
          .update(assistantMonthlyRecords)
          .set({
            totalPaidOut: toMoneyString(newPaidOut),
            remainingBalance: toMoneyString(newRemaining),
            updatedAt: now,
          })
          .where(eq(assistantMonthlyRecords.id, monthly.id));
      } else {
        await tx.insert(assistantMonthlyRecords).values({
          assistantId: input.assistantId,
          yearMonth: input.yearMonth,
          calculationMethodSnapshot: assistant.calculationMethod,
          totalDues: '0.00',
          totalPaidOut: toMoneyString(input.amount),
          remainingBalance: '0.00',
          isClosed: false,
        });
      }

      return {
        ...created!,
        amount: parseMoney(created!.amount),
        assistantName: assistant.fullName,
        assistantCode: assistant.assistantCode,
      };
    });
  }

  async reverseTx(payoutId: string, input: MovementReversalInput = {}, existingTx?: FinanceTransaction) {
    const now = new Date();
    const post = async (tx: FinanceTransaction) => {
      const [payout] = await tx
        .select({
          id: assistantPayouts.id,
          referenceNumber: assistantPayouts.referenceNumber,
          assistantId: assistantPayouts.assistantId,
          assistantName: assistants.fullName,
          assistantCode: assistants.assistantCode,
          yearMonth: assistantPayouts.yearMonth,
          amount: assistantPayouts.amount,
          payoutDate: assistantPayouts.payoutDate,
          paymentMethod: assistantPayouts.paymentMethod,
          notes: assistantPayouts.notes,
          reversesPayoutId: assistantPayouts.reversesPayoutId,
          createdAt: assistantPayouts.createdAt,
        })
        .from(assistantPayouts)
        .innerJoin(assistants, eq(assistants.id, assistantPayouts.assistantId))
        .where(eq(assistantPayouts.id, payoutId))
        .limit(1);

      if (!payout || parseMoney(payout.amount) <= 0 || payout.reversesPayoutId) {
        throw new NotFoundException('سجل صرف المساعد غير موجود أو تم التراجع عنه بالفعل');
      }

      await lockFinanceMonths(tx, [payout.yearMonth]);
      const [existingReversal] = await tx.select({ id: assistantPayouts.id }).from(assistantPayouts)
        .where(eq(assistantPayouts.reversesPayoutId, payoutId)).limit(1);
      if (existingReversal) throw new ConflictException('تم عكس هذه الصرفية بالفعل');

      const [monthly] = await tx
        .select()
        .from(assistantMonthlyRecords)
        .where(
          and(
            eq(assistantMonthlyRecords.assistantId, payout.assistantId),
            eq(assistantMonthlyRecords.yearMonth, payout.yearMonth),
          ),
        )
        .for('update');

      if (monthly?.isClosed) {
        const monthClosedAt = await getFinanceMonthClosedAt(tx, payout.yearMonth);
        const isPostCloseLatePayout = Boolean(
          monthClosedAt &&
            payout.createdAt &&
            new Date(payout.createdAt).getTime() > monthClosedAt.getTime(),
        );
        if (!isPostCloseLatePayout) {
          throw new ConflictException(
            `الشهر المالي (${payout.yearMonth}) مغلق نهائياً ولا يمكن التراجع عن الصرف فيه`,
          );
        }
      }

      const reversal = getReversalValues({
        id: payout.id, amount: payout.amount,
        reference: payout.referenceNumber,
      }, input);
      const [entry] = await tx.insert(assistantPayouts).values({
        referenceNumber: reversal.reference,
        assistantId: payout.assistantId,
        yearMonth: payout.yearMonth,
        amount: reversal.amount,
        payoutDate: reversal.date,
        paymentMethod: payout.paymentMethod,
        paidByUserId: input.actorId,
        reversesPayoutId: payout.id,
        notes: reversal.notes,
      }).returning({ id: assistantPayouts.id });

      const [remainingPaidAgg] = await tx
        .select({
          paidSum: sql<string>`COALESCE(SUM(${assistantPayouts.amount}), 0)`,
        })
        .from(assistantPayouts)
        .where(
          and(
            eq(assistantPayouts.assistantId, payout.assistantId),
            eq(assistantPayouts.yearMonth, payout.yearMonth),
          ),
        );

      if (monthly) {
        const exactPaidOut = roundMoney(parseMoney(remainingPaidAgg?.paidSum));
        const newRemaining = roundMoney(
          Math.max(0, parseMoney(monthly.totalDues) - exactPaidOut),
        );
        await tx
          .update(assistantMonthlyRecords)
          .set({
            totalPaidOut: toMoneyString(exactPaidOut),
            remainingBalance: toMoneyString(newRemaining),
            updatedAt: now,
          })
          .where(eq(assistantMonthlyRecords.id, monthly.id));
      }

      const [originalAudit] = await tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, 'FINANCE_ASSISTANT_PAYOUT'),
            eq(auditLogs.entityId, payoutId),
          ),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);

      return {
        payout: {
          ...payout,
          amount: parseMoney(payout.amount),
        },
        reversalId: entry!.id,
        reversalDate: reversal.date,
        originalAuditLogId: originalAudit?.id ?? null,
      };
    };
    return existingTx ? post(existingTx) : this.db.transaction(post);
  }
}
