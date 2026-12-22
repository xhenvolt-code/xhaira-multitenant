/**
 * Known issues and troubleshooting shown to organizations.
 * Remove an entry in the same commit that fixes it, then run `npm run docs:build`.
 */
export const knownIssues = [
  { id: 'change-password', title: 'Changing your password', route: '/app/settings', problem: 'The Change Password button in Settings does nothing, and there is no "forgot password" link.', workaround: 'Your password has not changed, even if you filled in the form. If someone may know it, ask an administrator to suspend the user, and revoke other devices in Active Sessions.' },
  { id: 'save-profile', title: 'Saving your own profile', route: '/app/settings', problem: 'Save Profile says "Saved!" but does not save your name or email.', workaround: 'Ask an administrator to correct your details. Saving organization information on the same page does work.' },
  { id: 'messages', title: 'Messages', route: '/app/communication', problem: 'Conversations cannot be started or loaded.', workaround: 'Use phone, email or WhatsApp.' },
  { id: 'approvals', title: 'Admin approvals', route: '/app/admin/approvals', problem: 'Approval requests cannot be loaded or decided.', workaround: 'Loans and assistance are approved on their own pages, and those work.' },
  { id: 'backups', title: 'Backups', route: '/app/admin/backups', problem: 'Backups cannot be created, checked or restored from this page.', workaround: 'Do not rely on this page. Ask Xhaira support about backups, and export important registers yourself.' },
  { id: 'documents', title: 'Document center', route: '/app/documents', problem: 'Documents cannot be loaded or added.', workaround: 'Use the member or beneficiary profile for private files, and Media for general files.' },
  { id: 'knowledge', title: 'Knowledge Base', route: '/app/knowledge', problem: 'Articles cannot be loaded or created.', workaround: 'Use this guide.' },
  { id: 'org-hierarchy', title: 'Org Hierarchy', route: '/app/org-hierarchy', problem: 'The hierarchy cannot be loaded or changed.', workaround: 'Use the Hierarchy view on the Staff page.' },
  { id: 'department-details', title: 'Department details', route: '/app/admin/departments', problem: 'The list works, but opening one department’s details fails.', workaround: 'See who belongs to it on the Staff page.' },
  { id: 'staff-roles', title: 'Staff roles and logins after creation', route: '/app/staff', problem: 'Loading or changing roles of an existing staff member can fail. Adding a login later fails if they have no main role.', workaround: 'Choose the role and tick "Create a login account now" when you add the person. Change an existing user’s role in Admin > Users.' },
  { id: 'dashboard-transactions', title: 'Dashboard recent transactions', route: '/app/dashboard', problem: 'The box is always empty.', workaround: 'Open Accounts > Transactions.' },
  { id: 'overdue', title: 'Overdue loans', route: '/app/loans', problem: 'Late instalments are not marked overdue, so overdue totals can show zero when loans are late.', workaround: 'Compare the due dates in each loan’s Repayment Schedule with today’s date.' },
  { id: 'delete-transaction', title: 'Deleting a transaction', route: '/app/transactions', problem: 'The Delete button shows an error about a migration.', workaround: 'Financial history is protected. Record an opposite entry with a clear reason.' },
  { id: 'identity-fix', title: 'Identity Debug fixes', route: '/app/admin/debug', problem: 'The automatic Fix action does not work.', workaround: 'Correct the staff member or user directly.' },
];

export const troubleshooting = [
  { problem: '"Access denied. Required permission: ..."', answer: 'Give the exact permission name in the message to your superadmin, who can switch it on in Permission Manager.' },
  { problem: 'I was sent back to the sign-in page', answer: 'A session lasts at most 7 days, or someone revoked it. Sign in again. If the page says the service is temporarily unavailable, you are still signed in: wait and retry.' },
  { problem: 'A MarzPay payment is still pending', answer: 'Do not repeat it. Ask the payer to check their phone, or the recipient to check their balance, then refresh. If it does not settle, contact support with the reference.' },
  { problem: 'The payer did not get a phone prompt', answer: 'Check the number is an MTN or Airtel Uganda number written as 07XXXXXXXX, that the phone is on and that it has enough balance. Start again only after the first attempt shows as failed.' },
  { problem: '"Configure an active UGX MarzPay settlement account"', answer: 'Choose one in Settings > SACCO Configuration.' },
  { problem: 'The balance is lower than the amount I sent', answer: 'The MarzPay charge, and your own fee if you charge one, are separate lines. Open Transactions to see both.' },
  { problem: 'I recorded the wrong amount', answer: 'Record an opposite entry for the difference and explain it in the reason. Keep both receipts.' },
  { problem: 'A photo will not upload', answer: 'Use a JPEG, PNG or WebP. Beneficiary photos may be up to 5 MB. Allow camera access in the browser when asked.' },
  { problem: 'PDF or print does nothing', answer: 'Allow pop-ups for your Xhaira address and try again.' },
  { problem: 'A page shows an error', answer: 'Check "Known issues" first. Otherwise send support the page address, the time, what you clicked and the exact message. Never send your password.' },
];
