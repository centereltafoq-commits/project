import { getAccountingDate, parseMoney, toMoneyString } from '../utils/money.util';

export interface MovementReversalInput {
  actorId?: string;
  reason?: string | null;
}

export function getReversalValues(
  original: { id: string; amount: string; reference: string },
  input: MovementReversalInput,
) {
  const reason = input.reason?.trim();
  return {
    reference: 'REV-' + original.id,
    amount: toMoneyString(-parseMoney(original.amount)),
    date: getAccountingDate(),
    notes: ['قيد عكسي للحركة ' + original.reference, reason].filter(Boolean).join(' — '),
  };
}
