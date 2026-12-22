'use client';

import { useEffect, useState } from 'react';
import TemporaryPassword from '@/components/admin/TemporaryPassword';

/** Platform super admins reset an organization superadmin's forgotten password. */
export default function SuperadminPasswordPanel({ institutionId }) {
  const [people, setPeople] = useState([]);
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const url = `/api/platform/institutions/${institutionId}/superadmin-password`;

  useEffect(() => {
    let active = true;
    fetch(url, { cache: 'no-store' }).then((response) => response.json()).then((json) => {
      if (!active) return;
      if (!json.success) throw new Error(json.error);
      setPeople(json.data);
      if (json.data.length === 1) setUserId(json.data[0].id);
    }).catch((err) => { if (active) setError(err.message || 'Could not load the superadmins'); });
    return () => { active = false; };
  }, [url]);

  async function reset(event) {
    event.preventDefault();
    setBusy(true); setError(''); setResult(null);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId, reason, confirmed }) });
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.error || 'The password could not be reset');
      setResult({ password: json.data.temporaryPassword, person: people.find((person) => person.id === userId)?.email });
      setReason(''); setConfirmed(false);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const field = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <h2 className="font-semibold">Superadmin forgot their password</h2>
      <p className="mt-1 text-xs text-slate-400">Other users are reset by their own superadmin. The institution sees this reset and your reason in its audit log.</p>
      <form onSubmit={reset} className="mt-3 max-w-xl space-y-3">
        <label className="block text-sm">Superadmin
          <select required value={userId} onChange={(event) => setUserId(event.target.value)} className={field}>
            <option value="">Select</option>
            {people.map((person) => <option key={person.id} value={person.id}>{person.name} ({person.email})</option>)}
          </select>
        </label>
        <label className="block text-sm">Reason
          <input required minLength={5} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className={field} />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
          I called this person on a number I already know, and they asked for this.
        </label>
        <button type="submit" disabled={busy || !userId || !confirmed} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">{busy ? 'Resetting…' : 'Reset password'}</button>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
      {result && <div className="mt-3"><TemporaryPassword {...result} /></div>}
    </section>
  );
}
