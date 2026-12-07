export function getAccountLedgerDelta(entryType, amount, transactionType) {
  if (!['DEBIT', 'CREDIT'].includes(entryType)) {
    throw new TypeError(`Invalid account ledger entry type: ${entryType}`);
  }

  const type = String(transactionType || '').trim().toLowerCase();
  const value = Math.abs(Number(amount));
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`Invalid account ledger amount: ${amount}`);
  }

  // Company account balances are stored as signed cash movements. A debit to
  // the funding account for a withdrawal/expense reduces its balance, while a
  // credit to the destination account for a transfer increases that balance.
  if (['deposit', 'collection', 'transfer_in', 'loan_repayment'].includes(type)) return value;
  if (['withdrawal', 'withdraw', 'salary', 'payroll', 'expense', 'transfer_out', 'loan_disbursement'].includes(type)) return -value;
  if (type === 'transfer') return entryType === 'DEBIT' ? -value : value;

  if (entryType === 'DEBIT') return value;
  if (entryType === 'CREDIT') return -value;
  throw new TypeError(`Invalid account ledger entry type: ${entryType}`);
}
