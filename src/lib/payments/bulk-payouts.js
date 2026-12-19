/**
 * Organization bulk payouts: rules shared by the browser and the server.
 * Each recipient becomes one ordinary MarzPay payout from the organization's
 * MarzPay account, with its own receipt and MarzPay payout charge.
 */
import { DEFAULT_MARZPAY_PAYOUT_FEE_RULE, marzpayPayoutFeeFor } from './marzpay-payout-fee.js';

export const MAX_BULK_RECIPIENTS = 200;
export const MARZPAY_MIN_PAYOUT = 500;
export const MARZPAY_MAX_PAYOUT = 10000000;

/** Uganda mobile money number as 2567XXXXXXXX / 2563XXXXXXXX, or null. */
export function normalizeUgandaMobile(value) {
  let digits = String(value ?? '').replace(/[\s()+.-]/g, '');
  if (/^\d+\.0+$/.test(String(value ?? '').trim())) digits = String(value).trim().replace(/\.0+$/, '');
  if (/^0[37]\d{8}$/.test(digits)) digits = `256${digits.slice(1)}`;
  else if (/^[37]\d{8}$/.test(digits)) digits = `256${digits}`;
  return /^256[37]\d{8}$/.test(digits) ? digits : null;
}

export function maskPhone(phone) {
  return phone ? `${phone.slice(0, 6)}***${phone.slice(-3)}` : '';
}

function wholeAmount(value) {
  if (value === '' || value == null) return null;
  const text = String(value).replace(/[,\s]/g, '').replace(/^UGX/i, '');
  if (!/^\d+(\.0+)?$/.test(text)) return NaN;
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : NaN;
}

/**
 * Checks every recipient and works out the MarzPay charge per payout and the
 * batch totals. `defaultAmount` applies to rows with no amount of their own.
 */
export function prepareBulkPayout(recipients, { defaultAmount = null, feeRule = DEFAULT_MARZPAY_PAYOUT_FEE_RULE } = {}) {
  const list = Array.isArray(recipients) ? recipients : [];
  const fallback = wholeAmount(defaultAmount);
  const seenPhones = new Map();
  const rows = list.slice(0, MAX_BULK_RECIPIENTS).map((recipient, index) => {
    const name = String(recipient?.name ?? '').trim().slice(0, 255);
    const phone = normalizeUgandaMobile(recipient?.phone);
    const own = wholeAmount(recipient?.amount);
    const amount = own == null ? fallback : own;
    const errors = [];
    if (!name) errors.push('Name is missing');
    if (!phone) errors.push('Not a valid Uganda mobile money number');
    if (amount == null) errors.push('Amount is missing');
    else if (!Number.isSafeInteger(amount)) errors.push('Amount must be a whole number of UGX');
    else if (amount < MARZPAY_MIN_PAYOUT) errors.push(`Minimum payout is UGX ${MARZPAY_MIN_PAYOUT.toLocaleString('en-US')}`);
    else if (amount > MARZPAY_MAX_PAYOUT) errors.push(`Maximum payout is UGX ${MARZPAY_MAX_PAYOUT.toLocaleString('en-US')}`);
    if (phone) {
      if (seenPhones.has(phone)) errors.push(`Same number as row ${seenPhones.get(phone) + 1}`);
      else seenPhones.set(phone, index);
    }
    const valid = errors.length === 0;
    const charge = valid ? marzpayPayoutFeeFor(amount, feeRule) : 0;
    return {
      index,
      name,
      phone,
      phoneMasked: maskPhone(phone),
      amount: Number.isSafeInteger(amount) ? amount : null,
      charge,
      total: valid ? amount + charge : 0,
      source: recipient?.source || null,
      sourceId: recipient?.sourceId || null,
      errors,
      valid,
    };
  });
  const valid = rows.filter((row) => row.valid);
  return {
    rows,
    truncated: list.length > MAX_BULK_RECIPIENTS,
    validCount: valid.length,
    invalidCount: rows.length - valid.length,
    amountTotal: valid.reduce((sum, row) => sum + row.amount, 0),
    chargeTotal: valid.reduce((sum, row) => sum + row.charge, 0),
    grandTotal: valid.reduce((sum, row) => sum + row.total, 0),
  };
}

/** Spreadsheet rows (first row headers) → recipients. Finds name, phone and amount columns by header. */
export function recipientsFromSheet(table) {
  const rows = (Array.isArray(table) ? table : []).filter((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim()));
  if (!rows.length) return { recipients: [], error: 'The file is empty' };
  const headers = rows[0].map((cell) => String(cell ?? '').trim().toLowerCase());
  const find = (...patterns) => headers.findIndex((header) => patterns.some((pattern) => pattern.test(header)));
  const nameCol = find(/^name$/, /full.?name/, /recipient/, /receiver/, /payee/, /beneficiary/, /member/, /staff/, /name/);
  const phoneCol = find(/phone/, /mobile/, /msisdn/, /number/, /contact/, /tel/);
  const amountCol = find(/amount/, /ugx/, /pay/, /value/, /sum/);
  if (nameCol < 0 || phoneCol < 0) {
    return { recipients: [], error: 'The first row must have column headings including Name and Phone (Amount is optional)' };
  }
  return {
    recipients: rows.slice(1).map((row) => ({
      name: String(row[nameCol] ?? '').trim(),
      phone: String(row[phoneCol] ?? '').trim(),
      amount: amountCol >= 0 ? String(row[amountCol] ?? '').trim() : '',
      source: 'import',
    })),
    error: null,
    hasAmountColumn: amountCol >= 0,
  };
}
