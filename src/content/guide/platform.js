/**
 * Platform (developer) guide. Import this ONLY under /app/platform: it must
 * never reach an organization's browser. Never put secrets here.
 */
export const platformGuide = [
  {
    title: 'Running the platform',
    articles: [
      { id: 'access', title: 'Platform access', route: '/app/platform/administrators', status: 'works', summary: 'Platform administrators are separate from organization users and have their own sign-in at /app/platform/login.', steps: ['Viewer and Analyst can only read. Super admin can move money, suspend institutions and use the SQL console.', 'Add an administrator under Platform administrators. Keep super admins to very few people.'] },
      { id: 'institutions', title: 'Institutions', route: '/app/platform/institutions', status: 'works', summary: 'Search institutions and see their members, accounts and activity.', steps: ['Open an institution to see balances for each account.', 'To suspend or reactivate it, enter the required reason. Suspending signs everyone out and keeps all data.', 'If the superadmin forgot their password, use "Superadmin forgot their password" on the same page. Call them on a number you already know first.'], notes: ['A reset and its reason appear in the institution’s own audit log and in the platform audit trail.'] },
      { id: 'monitoring', title: 'Transaction monitoring', route: '/app/platform/transactions', status: 'works', summary: 'Deposits and withdrawals across all institutions. Filter by date, institution, type, method and status, or export CSV.', notes: ['Volume is money moved, not income.'] },
      { id: 'audit', title: 'Audit trail', route: '/app/platform/audit', status: 'works', summary: 'Append-only record of platform sign-ins, institution changes and money moves.' },
    ],
  },
  {
    title: 'Wallet and money',
    articles: [
      { id: 'wallet', title: 'MarzPay wallet', route: '/app/platform/finance', status: 'works', summary: 'All organizations share one real MarzPay wallet. Xhaira’s books say how much belongs to each.', steps: ['Compare the real balance with Xhaira books. The difference is real minus books.', 'A negative difference means the books promise more than the wallet holds: do not pay out until you know why.', 'Read "Needs attention" for unsettled or unmatched payments.'], notes: ['If the real balance cannot be read, the server’s IP address must be allowed in the MarzPay dashboard.'] },
      { id: 'platform-money', title: 'Deposit or withdraw on an organization account', route: '/app/platform/finance', status: 'works', summary: 'Super admins can record a movement by hand or move real money through MarzPay on any organization’s account.', steps: ['Choose the organization and account, and check the available balance.', 'Choose how the money moves. A manual method only records it.', 'Enter the amount and reason, tick the confirmation and submit.', 'For MarzPay, wait for "Completed". Never submit again while it is waiting.'], notes: ['This is the organization’s own money, so the entry, reason and recorder appear in its books. It is also in the platform audit trail.', 'Not yet tested with a real payment on 22 December 2026: start with a small amount.'] },
      { id: 'own-money', title: 'Your own money in the wallet', status: 'broken', summary: 'Keeping, depositing and withdrawing platform money that belongs to no organization is not built yet.', notes: ['Do not use an organization’s account for it: that mixes your money with theirs.'] },
      { id: 'fees', title: 'Transaction fees', route: '/app/platform/fees', status: 'partial', summary: 'Create and preview versions of gateway and platform fees.', notes: ['Saving a version here does not charge anyone yet. Organization fees and the MarzPay payout charge are applied separately, in the organization’s settings.'] },
      { id: 'funding', title: 'Funding and settlements', route: '/app/platform/funding', status: 'broken', summary: 'Submitting fails because a database column is missing. Approval also needs a second super admin.', notes: ['Use "Deposit or withdraw" on the finance page.'] },
    ],
  },
  {
    title: 'Technical work',
    articles: [
      { id: 'migrations', title: 'Database changes', route: '/app/platform/database-console', status: 'works', summary: 'Changes are SQL files in migrations/ and are run by a person, never automatically.', steps: ['Run npm run xhaira:migrations:check to list files not yet applied.', 'Read the file and make sure there is a recent Neon backup or branch.', 'Run it in one transaction, starting with RESET ROLE to avoid a false "must be owner" error.', 'Record it in xhaira_schema_migrations.'], notes: ['The SQL console can change or destroy live data for every organization. Prefer reading, and never paste SQL you do not understand.', 'Do not run migration 978. It would allow transactions to be deleted from the financial history.'] },
      { id: 'deploy', title: 'Deploying', status: 'works', summary: 'Pushing to main on origin deploys through Vercel.', steps: ['Run npm test and npm run build.', 'Push to origin main, never master.', 'Check the deployment in Vercel, then open the changed page.'], notes: ['MarzPay keys live only in Vercel’s environment settings. Never put them in code, chat or the database console.'] },
      { id: 'docs', title: 'Updating this documentation', status: 'works', summary: 'The guides are written in src/content/guide.', steps: ['Edit organization.js, issues.js or platform.js.', 'Run npm run docs:build to refresh the Markdown copies in docs/.', 'npm test fails if a menu page has no guide entry or the copies are out of date.'] },
    ],
  },
];

export const platformIssues = [
  { id: 'missing-tables', title: 'Older features without database tables', problem: 'Messages, Knowledge, Documents, Backups, Org Hierarchy, Admin Approvals, invoices and the deals pages use tables or columns production does not have. On 22 December 2026, 277 of 1,089 checked queries failed for this reason.', workaround: 'Decide for each feature: add its tables with a migration, or remove it from the menu.' },
  { id: 'ip', title: 'Real wallet balance unavailable', route: '/app/platform/finance', problem: 'MarzPay refuses balance requests from server addresses it does not know.', workaround: 'Add the server’s IP address in the MarzPay dashboard.' },
  { id: 'approver', title: 'Two-person approval', route: '/app/platform/funding', problem: 'Funding approval needs a second super admin, and there is only one.', workaround: 'Add a trusted second super admin once the funding page is repaired.' },
  { id: 'old-charges', title: 'Old payouts without a recorded charge', problem: 'BUGADDE has 7 older payouts whose MarzPay charge was never recorded, and 14 items to review.', workaround: 'Check them against the MarzPay statement before correcting the books.' },
  { id: 'loan-overdue', title: 'Overdue loans are never marked', problem: 'The function that marks late instalments exists, but nothing calls it.', workaround: 'Schedule it daily.' },
];
