'use client';

/**
 * Organization deposit and withdrawal fees (Settings → SACCO Configurations).
 * Each direction has its own rule: a percentage or flat amounts by tier,
 * with optional minimum and maximum. Fees go to one chosen fee income account.
 * Order on every movement: MarzPay fee → organization fee → platform fee.
 */
import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { useToast } from '@/components/ui/Toast';
import {
  calculateLayeredFees, describeFeeRule, normalizeFeeRule, ORGANIZATION_FEE_KEYS,
} from '@/lib/fees/organization-fees.js';

const DIRECTIONS = [
  {
    key: 'deposit',
    title: 'Deposit fee',
    help: 'Deducted from the amount credited to the member. For mobile money, it is worked out after the MarzPay fee, on the amount the member actually receives.',
    example: 100000,
  },
  {
    key: 'withdrawal',
    title: 'Withdrawal fee',
    help: 'Charged to the member account on top of the amount paid out. The member needs enough balance for both.',
    example: 200000,
  },
];

const inputClass = 'rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-50';
const money = (value) => `UGX ${Number(value || 0).toLocaleString('en-US')}`;

function toForm(stored) {
  const rule = stored && stored.version === 1 ? stored : null;
  return {
    enabled: rule?.enabled === true,
    type: rule?.type === 'tiered' ? 'tiered' : 'percentage',
    percent: rule?.type === 'percentage' && Number.isInteger(rule.basis_points) ? (rule.basis_points / 100).toString() : '',
    tiers: rule?.type === 'tiered' && Array.isArray(rule.tiers) && rule.tiers.length
      ? rule.tiers.map((tier) => ({ up_to: tier.up_to_minor ?? '', fee: tier.fee_minor ?? '' }))
      : [{ up_to: '50000', fee: '' }, { up_to: '', fee: '' }],
    min: rule?.min_minor ?? '',
    max: rule?.max_minor ?? '',
  };
}

function toRule(form) {
  const whole = (value) => (value === '' || value === null ? null : Number(value));
  const rule = {
    enabled: form.enabled,
    type: form.type,
    min_minor: whole(form.min),
    max_minor: whole(form.max),
  };
  if (form.type === 'percentage') {
    const percent = Number(form.percent);
    rule.basis_points = form.percent === '' || !Number.isFinite(percent) ? NaN : Math.round(percent * 100);
  } else {
    rule.tiers = form.tiers.map((tier) => ({ up_to_minor: whole(tier.up_to), fee_minor: whole(tier.fee) }));
  }
  return normalizeFeeRule(rule); // throws a readable TypeError
}

export function DirectionEditor({ direction, stored, canManage, onSaved }) {
  const toast = useToast();
  // alwaysOn editors (MarzPay payout charge) are always charged and start from a default rule.
  const initial = () => { const value = toForm(stored ?? direction.defaultRule ?? null); return direction.alwaysOn ? { ...value, enabled: true } : value; };
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [example, setExample] = useState(String(direction.example));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setForm(initial()); }, [stored]);

  const { rule, error } = useMemo(() => {
    try { return { rule: toRule(form), error: null }; } catch (err) { return { rule: null, error: err.message }; }
  }, [form]);
  const preview = useMemo(() => {
    const amount = Number(example);
    if (!rule || !Number.isSafeInteger(amount) || amount <= 0) return null;
    return calculateLayeredFees({ direction: direction.key, amountMinor: amount, organizationRule: { ...rule, enabled: true } });
  }, [rule, example, direction.key]);

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));
  const updateTier = (index, patch) => update({ tiers: form.tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)) });

  const save = async () => {
    if (error) { toast.error(error); return; }
    setSaving(true);
    try {
      const res = await fetchWithAuth('/api/sacco-configurations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config_key: direction.configKey || ORGANIZATION_FEE_KEYS[direction.key],
          config_value: rule,
          label: direction.configLabel || `Organization ${direction.key} fee`,
          description: describeFeeRule(rule),
          config_type: 'json',
          category: 'fees',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to save fee');
      toast.success(`${direction.title} ${rule.enabled ? `saved: ${describeFeeRule(rule)}` : 'switched off'}`);
      onSaved();
    } catch (err) {
      toast.error(err.message || 'Failed to save fee');
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canManage || saving;
  return (
    <div className="rounded-lg border border-border p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-medium text-foreground">{direction.title}</h3>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">{direction.help}</p>
        </div>
        {!direction.alwaysOn && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={form.enabled} disabled={disabled} onChange={(e) => update({ enabled: e.target.checked })} />
          Charge this fee
        </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" name={`${direction.key}-type`} checked={form.type === 'percentage'} disabled={disabled} onChange={() => update({ type: 'percentage' })} />
          Percentage
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name={`${direction.key}-type`} checked={form.type === 'tiered'} disabled={disabled} onChange={() => update({ type: 'tiered' })} />
          Flat amount by tier
        </label>
      </div>

      {form.type === 'percentage' ? (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="number" min="0" max="100" step="0.01" value={form.percent} disabled={disabled}
            onChange={(e) => update({ percent: e.target.value })} className={`${inputClass} w-28`} />
          % of the amount
        </label>
      ) : (
        <div className="space-y-2">
          {form.tiers.map((tier, index) => {
            const last = index === form.tiers.length - 1;
            // A tier starts right after the previous tier's upper limit.
            const previousLimit = index === 0 ? 0 : Number(form.tiers[index - 1].up_to);
            const previousMissing = index > 0 && (form.tiers[index - 1].up_to === '' || !(previousLimit > 0));
            return (
              <div key={index} className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                {previousMissing
                  ? <span className="w-36 text-amber-600">Set the limit above first</span>
                  : <span className="w-36 text-muted-foreground">From {money(previousLimit + 1)}</span>}
                <span>up to</span>
                <input type="number" min="1" step="1" placeholder={last ? 'no limit' : 'amount'} value={tier.up_to} disabled={disabled}
                  onChange={(e) => updateTier(index, { up_to: e.target.value })} className={`${inputClass} w-36`} />
                <span>fee UGX</span>
                <input type="number" min="0" step="1" value={tier.fee} disabled={disabled}
                  onChange={(e) => updateTier(index, { fee: e.target.value })} className={`${inputClass} w-28`} />
                {form.tiers.length > 1 && (
                  <button type="button" disabled={disabled} onClick={() => update({ tiers: form.tiers.filter((_, i) => i !== index) })}
                    className="rounded p-1 text-muted-foreground hover:text-red-500" aria-label="Remove tier">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            );
          })}
          <button type="button" disabled={disabled}
            onClick={() => update({ tiers: [...form.tiers.slice(0, -1), { up_to: '', fee: '' }, form.tiers[form.tiers.length - 1]] })}
            className="flex items-center gap-1 text-xs text-blue-600 hover:underline disabled:opacity-50">
            <Plus size={12} /> Add tier
          </button>
          <p className="text-xs text-muted-foreground">Leave the last tier&apos;s upper limit empty to cover any larger amount.</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 text-sm text-foreground">
        <label className="flex items-center gap-2">
          Minimum fee UGX
          <input type="number" min="0" step="1" placeholder="none" value={form.min} disabled={disabled}
            onChange={(e) => update({ min: e.target.value })} className={`${inputClass} w-28`} />
        </label>
        <label className="flex items-center gap-2">
          Maximum fee UGX
          <input type="number" min="0" step="1" placeholder="none" value={form.max} disabled={disabled}
            onChange={(e) => update({ max: e.target.value })} className={`${inputClass} w-28`} />
        </label>
      </div>

      <div className="rounded-lg bg-muted/40 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Example: a {direction.key} of UGX</span>
          <input type="number" min="1" step="1" value={example} onChange={(e) => setExample(e.target.value)} className={`${inputClass} w-32`} />
        </div>
        {error ? (
          <p className="mt-2 text-xs text-red-500">{error}</p>
        ) : preview && (
          <p className="mt-2 text-foreground">
            {direction.alwaysOn ? (
              <>{direction.feeName} <strong>{money(preview.organization_fee_minor)}</strong> · {direction.totalName} <strong>{money(preview.member_total_debit_minor)}</strong></>
            ) : (<>
            Organization fee <strong>{money(preview.organization_fee_minor)}</strong>
            {direction.key === 'deposit'
              ? <> · member is credited <strong>{money(preview.member_net_minor)}</strong></>
              : <> · member account is debited <strong>{money(preview.member_total_debit_minor)}</strong></>}
            {!form.enabled && <span className="text-muted-foreground"> (not charged until switched on)</span>}
            </>)}
          </p>
        )}
      </div>

      {canManage && (
        <button type="button" onClick={save} disabled={saving || Boolean(error)}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
          {saving ? 'Saving…' : (direction.saveLabel || `Save ${direction.key} fee`)}
        </button>
      )}
    </div>
  );
}

export default function OrganizationFeesSection({ configurations, feeIncomeAccounts, canManage, onSaved }) {
  const toast = useToast();
  const find = (key) => configurations.find((config) => config.config_key === key)?.config_value;
  const storedIncome = find(ORGANIZATION_FEE_KEYS.incomeAccount);
  const [incomeAccountId, setIncomeAccountId] = useState(typeof storedIncome === 'string' ? storedIncome : '');
  const [savingIncome, setSavingIncome] = useState(false);
  useEffect(() => { setIncomeAccountId(typeof storedIncome === 'string' ? storedIncome : ''); }, [storedIncome]);

  const saveIncomeAccount = async () => {
    setSavingIncome(true);
    try {
      const res = await fetchWithAuth('/api/sacco-configurations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config_key: ORGANIZATION_FEE_KEYS.incomeAccount,
          config_value: incomeAccountId,
          label: 'Organization fee income account',
          description: 'Account credited with organization deposit and withdrawal fees',
          config_type: 'string',
          category: 'fees',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to save fee income account');
      toast.success('Fee income account saved');
      onSaved();
    } catch (err) {
      toast.error(err.message || 'Failed to save fee income account');
    } finally {
      setSavingIncome(false);
    }
  };

  return (
    <section id="organization-fees" className="scroll-mt-6 rounded-xl border border-border bg-card p-5 space-y-4">
      <div>
        <h2 className="font-semibold text-foreground">Organization deposit and withdrawal fees</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Your organization&apos;s own charges, set separately for deposits and withdrawals. They apply to cash and mobile-money
          deposits and withdrawals, after the MarzPay fee, and are posted to the fee income account as a separate fee entry
          on the member&apos;s statement.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select value={incomeAccountId} onChange={(e) => setIncomeAccountId(e.target.value)} disabled={!canManage || savingIncome}
          className={`${inputClass} min-w-64`}>
          <option value="">Select the account that receives fees</option>
          {incomeAccountId && !feeIncomeAccounts.some((account) => account.id === incomeAccountId) && (
            <option value={incomeAccountId}>Current account (inactive or unavailable)</option>
          )}
          {feeIncomeAccounts.map((account) => (
            <option key={account.id} value={account.id}>{account.name} · {account.type} · {account.currency}</option>
          ))}
        </select>
        {canManage && (
          <button type="button" onClick={saveIncomeAccount} disabled={savingIncome}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {savingIncome ? 'Saving…' : 'Save fee income account'}
          </button>
        )}
      </div>
      {!feeIncomeAccounts.length && (
        <p className="text-xs text-amber-600">No active UGX system or internal account is available. Create one under Accounts before switching fees on.</p>
      )}

      {DIRECTIONS.map((direction) => (
        <DirectionEditor key={direction.key} direction={direction} stored={find(ORGANIZATION_FEE_KEYS[direction.key])}
          canManage={canManage} onSaved={onSaved} />
      ))}
      {!canManage && <p className="text-xs text-muted-foreground">You can view these fees but not change them.</p>}
    </section>
  );
}
