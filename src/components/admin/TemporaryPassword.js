'use client';

import { useState } from 'react';

/** Shows a temporary password once, with a copy button. */
export default function TemporaryPassword({ password, person }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(password); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <div role="status" className="rounded-lg border border-current/20 p-4 text-sm">
      <p>Temporary password for <strong>{person}</strong>:</p>
      <div className="my-2 flex flex-wrap items-center gap-3">
        <code className="select-all text-lg font-semibold">{password}</code>
        <button type="button" onClick={copy} className="rounded-lg border border-current/20 px-3 py-1.5">{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <p className="opacity-80">This is shown only once. Give it to them privately. They were signed out everywhere and must choose a new password when they sign in.</p>
    </div>
  );
}
