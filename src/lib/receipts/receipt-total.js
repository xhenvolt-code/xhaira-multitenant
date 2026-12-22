/**
 * The amount a receipt adds up to.
 *
 * Member transactions are double entry: debits equal credits, so one side is the
 * total. An organization deposit has a single CREDIT line and no DEBIT, so the
 * side that exists must be used; summing only debits printed a total of 0.
 */
const sum = (lines) => lines.reduce((total, line) => total + Math.abs(Number(line.amount || 0)), 0);

export function receiptTotal(lines, { isTransfer = false } = {}) {
  const side = (type) => lines.filter((line) => line.entry_type === type);
  let counted = lines;
  if (side('DEBIT').length) counted = side('DEBIT');
  else if (side('CREDIT').length) counted = side('CREDIT');
  else if (isTransfer && side('OUT').length) counted = side('OUT');
  return { total: sum(counted), currency: counted[0]?.currency || lines[0]?.currency || 'UGX' };
}
