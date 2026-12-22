# Xhaira Platform Guide

Checked against the code and live database on 22 December 2026. Generated from `src/content/guide` by `npm run docs:build`; do not edit by hand.

## Running the platform

### Platform access

Platform administrators are separate from organization users and have their own sign-in at /app/platform/login.

- Status: Works
- Page: `/app/platform/administrators`

1. Viewer and Analyst can only read. Super admin can move money, suspend institutions and use the SQL console.
2. Add an administrator under Platform administrators. Keep super admins to very few people.

### Institutions

Search institutions and see their members, accounts and activity.

- Status: Works
- Page: `/app/platform/institutions`

1. Open an institution to see balances for each account.
2. To suspend or reactivate it, enter the required reason. Suspending signs everyone out and keeps all data.
3. If the superadmin forgot their password, use "Superadmin forgot their password" on the same page. Call them on a number you already know first.

Good to know:

- A reset and its reason appear in the institution’s own audit log and in the platform audit trail.

### Transaction monitoring

Deposits and withdrawals across all institutions. Filter by date, institution, type, method and status, or export CSV.

- Status: Works
- Page: `/app/platform/transactions`

Good to know:

- Volume is money moved, not income.

### Audit trail

Append-only record of platform sign-ins, institution changes and money moves.

- Status: Works
- Page: `/app/platform/audit`

## Wallet and money

### MarzPay wallet

All organizations share one real MarzPay wallet. Xhaira’s books say how much belongs to each.

- Status: Works
- Page: `/app/platform/finance`

1. Compare the real balance with Xhaira books. The difference is real minus books.
2. A negative difference means the books promise more than the wallet holds: do not pay out until you know why.
3. Read "Needs attention" for unsettled or unmatched payments.

Good to know:

- If the real balance cannot be read, the server’s IP address must be allowed in the MarzPay dashboard.

### Deposit or withdraw on an organization account

Super admins can record a movement by hand or move real money through MarzPay on any organization’s account.

- Status: Works
- Page: `/app/platform/finance`

1. Choose the organization and account, and check the available balance.
2. Choose how the money moves. A manual method only records it.
3. Enter the amount and reason, tick the confirmation and submit.
4. For MarzPay, wait for "Completed". Never submit again while it is waiting.

Good to know:

- This is the organization’s own money, so the entry, reason and recorder appear in its books. It is also in the platform audit trail.
- Not yet tested with a real payment on 22 December 2026: start with a small amount.

### Your own money in the wallet

Keeping, depositing and withdrawing platform money that belongs to no organization is not built yet.

- Status: Not working yet

Good to know:

- Do not use an organization’s account for it: that mixes your money with theirs.

### Transaction fees

Create and preview versions of gateway and platform fees.

- Status: Works in part
- Page: `/app/platform/fees`

Good to know:

- Saving a version here does not charge anyone yet. Organization fees and the MarzPay payout charge are applied separately, in the organization’s settings.

### Funding and settlements

Submitting fails because a database column is missing. Approval also needs a second super admin.

- Status: Not working yet
- Page: `/app/platform/funding`

Good to know:

- Use "Deposit or withdraw" on the finance page.

## Technical work

### Database changes

Changes are SQL files in migrations/ and are run by a person, never automatically.

- Status: Works
- Page: `/app/platform/database-console`

1. Run npm run xhaira:migrations:check to list files not yet applied.
2. Read the file and make sure there is a recent Neon backup or branch.
3. Run it in one transaction, starting with RESET ROLE to avoid a false "must be owner" error.
4. Record it in xhaira_schema_migrations.

Good to know:

- The SQL console can change or destroy live data for every organization. Prefer reading, and never paste SQL you do not understand.
- Do not run migration 978. It would allow transactions to be deleted from the financial history.

### Deploying

Pushing to main on origin deploys through Vercel.

- Status: Works

1. Run npm test and npm run build.
2. Push to origin main, never master.
3. Check the deployment in Vercel, then open the changed page.

Good to know:

- MarzPay keys live only in Vercel’s environment settings. Never put them in code, chat or the database console.

### Updating this documentation

The guides are written in src/content/guide.

- Status: Works

1. Edit organization.js, issues.js or platform.js.
2. Run npm run docs:build to refresh the Markdown copies in docs/.
3. npm test fails if a menu page has no guide entry or the copies are out of date.

## Known issues

### Older features without database tables

Problem: Messages, Knowledge, Documents, Backups, Org Hierarchy, Admin Approvals, invoices and the deals pages use tables or columns production does not have. On 22 December 2026, 277 of 1,089 checked queries failed for this reason.

What to do: Decide for each feature: add its tables with a migration, or remove it from the menu.

### Real wallet balance unavailable

Problem: MarzPay refuses balance requests from server addresses it does not know.

What to do: Add the server’s IP address in the MarzPay dashboard.

### Two-person approval

Problem: Funding approval needs a second super admin, and there is only one.

What to do: Add a trusted second super admin once the funding page is repaired.

### Old payouts without a recorded charge

Problem: BUGADDE has 7 older payouts whose MarzPay charge was never recorded, and 14 items to review.

What to do: Check them against the MarzPay statement before correcting the books.

### Overdue loans are never marked

Problem: The function that marks late instalments exists, but nothing calls it.

What to do: Schedule it daily.
