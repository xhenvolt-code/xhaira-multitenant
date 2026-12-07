export function getFinancialDocumentLabel(transactionType, { description = '', metadata = {} } = {}) {
  const type = String(transactionType || '').trim().toLowerCase();
  const classification = String(metadata?.classification || '').trim().toLowerCase();
  const detail = `${description} ${metadata?.reason || ''}`;

  if (type === 'deposit') {
    if (classification === 'donation') return 'Donation receipt';
    if (classification === 'grant') return 'Grant receipt';
    if (classification === 'membership fee') return 'Membership fee receipt';
    return 'Deposit receipt';
  }
  if (type === 'loan_repayment') return 'Loan repayment receipt';
  if (type === 'withdrawal' || type === 'withdraw') {
    if (/\b(payroll|salary|salaries|wage|wages)\b/i.test(detail)) return 'Payroll payment voucher';
    if (classification === 'expense') return 'Expense payment voucher';
    if (metadata?.payment_method === 'bank_transfer') return 'Bank payment voucher';
    if (['mobile_money', 'marzpay'].includes(metadata?.payment_method)) return 'Mobile money payment voucher';
    return 'Payment voucher';
  }
  if (type === 'loan_disbursement') return 'Loan disbursement advice';
  if (['transfer', 'transfer_in', 'transfer_out'].includes(type)) return 'Transfer confirmation';
  if (type === 'interest') return 'Interest credit advice';
  if (type === 'fee') return 'Fee posting advice';
  if (type === 'adjustment') {
    if (/^\s*share purchase\b/i.test(description)) return 'Share purchase advice';
    if (/^\s*dividend\b/i.test(description)) return 'Dividend credit advice';
    return 'Journal voucher';
  }
  if (type === 'initial_balance') return 'Opening balance statement';
  if (type === 'payment') return 'Deal payment record';
  return 'Transaction record';
}
