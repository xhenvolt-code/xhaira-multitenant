import { createHash } from 'node:crypto';

export const PLATFORM_METHODS = new Set(['marzpay', 'cash', 'bank_transfer', 'cheque', 'other']);
const AMOUNT = /^\d{1,13}(?:\.\d{1,2})?$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/** Validates the request body. Returns { error } or the cleaned request. */
export function parsePlatformMoneyRequest(body, idempotencyKey) {
  if (!body || !['deposit', 'withdrawal'].includes(body.action)) return { error: 'Choose deposit or withdrawal' };
  if (!UUID.test(String(body.organization_id || ''))) return { error: 'Choose an organization' };
  if (!UUID.test(String(body.account_id || ''))) return { error: 'Choose an account' };
  if (!PLATFORM_METHODS.has(body.method)) return { error: 'Choose how the money moves' };
  const amount = String(body.amount ?? '').trim();
  if (!AMOUNT.test(amount) || Number(amount) <= 0) return { error: 'Amount must be positive with no more than two decimal places' };
  const reason = text(body.reason, 1000);
  if (!reason) return { error: 'Reason is required' };
  const person = text(body.person, 255);
  const phone = text(body.phone, 32);
  if (body.method === 'marzpay') {
    if (!Number.isSafeInteger(Number(amount))) return { error: 'MarzPay supports whole UGX amounts only' };
    if (!phone) return { error: 'A mobile money number is required' };
    if (body.action === 'withdrawal' && !person) return { error: 'Recipient name is required' };
  }
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(String(idempotencyKey || ''))) return { error: 'A valid Idempotency-Key header is required' };
  if (body.confirmed !== true) return { error: 'Confirm the transaction before sending it' };
  const value = {
    action: body.action, organizationId: body.organization_id, accountId: body.account_id, method: body.method,
    amount, reason, person, phone, reference: text(body.reference, 255),
  };
  return {
    value: { ...value, idempotencyKey, fingerprint: createHash('sha256').update(JSON.stringify(value)).digest('hex') },
  };
}
