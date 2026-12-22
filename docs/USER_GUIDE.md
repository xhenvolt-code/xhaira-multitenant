# Xhaira User Guide

Checked against the code and live database on 22 December 2026. Generated from `src/content/guide` by `npm run docs:build`; do not edit by hand.

## Getting started

### Set up a new organization

Do these once, in this order. Later screens depend on the earlier ones.

- Status: Works
- Page: `/app/settings`

1. Settings > General: enter the organization name, telephone contacts, email, address and logo, then save. These appear on receipts, vouchers and printed forms.
2. Finance > Accounts: create your cash, bank and mobile money accounts. The first account becomes the primary account for member deposits and withdrawals.
3. Accounts > Account Types: create the books members can hold, such as savings, shares and fixed deposits.
4. Settings > SACCO Configuration: set your group and membership policies, the MarzPay settlement account and your fees.
5. Settings > Member Fields and Member Documents: choose what you collect from each member.
6. Settings > Loan rules, then Products: set who may borrow and on what terms.
7. Admin > Departments, Roles and Permission Manager: decide what each role may do.
8. Company > Staff: add your team and give each person a login.
9. Members: register your first member, open an account and record a small deposit to check everything.

### Sign in, sign out and devices

Accounts are created by your administrator. You are signed out after 60 minutes without activity, and after 7 days at most.

- Status: Works
- Page: `/app/settings/sessions`

1. Open your Xhaira address and sign in with the details your administrator gave you.
2. The first time, you are asked to replace the temporary password. Use at least 8 characters with one uppercase letter and one number.
3. To change your password, open Settings > General > Security and enter the current and new passwords. Your other devices are signed out.
4. To correct your name, change it under Profile on the same page and click Save Profile.
5. To see where you are signed in, open Settings > Active Sessions. Revoke a device you do not recognise, or choose "Sign out of all other devices".

Good to know:

- Forgot your password? Ask your superadmin to reset it in Admin > Users. If you are the superadmin, contact Xhaira support.

### Why a menu or button is missing

You only see what your role allows. A missing button usually means a missing permission, not a fault.

- Status: Works

1. Note the page and the button you need.
2. Ask your superadmin to open Admin > Permission Manager, choose your role and switch that permission on.
3. Refresh the page. If it still does not appear, sign out and sign in again.

### Dashboard

Totals for members, savings, loans, shares and staff. It refreshes every 60 seconds and shows only what your role may see.

- Status: Works in part
- Page: `/app/dashboard`

Good to know:

- The "Recent Transactions" box stays empty. Use Accounts > Transactions instead.
- The "Overdue" loan figure is not reliable, because late instalments are not marked automatically.

## Members and groups

### Register a member

Members are people who hold accounts with you. People you only support are beneficiaries, under Community.

- Status: Works
- Page: `/app/members`
- Permission needed: Create members

1. Open Members > All Members and start a new registration.
2. Choose an individual or, if your policy allows it, a group.
3. Take a photo with the camera or choose one, then crop it.
4. Fill in the fields. Required ones are set in Settings > Member Fields.
5. Save. The member gets a membership number.

Good to know:

- "A member with this National ID or email already exists": search for the person first, and look in Trash too.
- "Select a group for this member": your policy requires every individual to belong to a group.

### View and edit a member

The profile holds personal details, photo, accounts, transactions, private documents and an audit trail.

- Status: Works
- Page: `/app/members`
- Permission needed: View members / update profiles

1. Open Members > All Members, search, then open the person.
2. Click the photo to see it full screen.
3. Click Edit to change details. A notice lists anything still missing from the profile.
4. Use Activate, Suspend, Block, Deactivate or Exit Member to change their status.

Good to know:

- Only active members can open accounts, borrow or guarantee a loan.

### Member documents

Store IDs, letters and forms privately on a member profile.

- Status: Works
- Page: `/app/settings/member-documents`
- Permission needed: View / upload / download member documents

1. In Settings > Member Documents, enable the document types you accept, the file types and the maximum size.
2. On the member profile, choose the document type and upload the file.
3. Click Download to open one. Each link stops working after five minutes and every access is logged.

### Open an account for a member

A member needs an account before any deposit, transfer or loan.

- Status: Works
- Page: `/app/members`
- Permission needed: Open member accounts

1. Open the member profile and go to Member Accounts.
2. Choose the account type and currency, then open the account.

Good to know:

- "That account type is not configured": create it first under Accounts > Account Types.

### Delete, restore or permanently remove a member

Deleting moves a member to Trash. Nothing is lost until someone purges them.

- Status: Works
- Page: `/app/members/trash`
- Permission needed: Trash, restore and purge members

1. In Members, click Delete on the person. They move to Trash with their accounts and history.
2. Open Members > Trash to bring them back with Restore.
3. Click Purge to remove them for ever, including photo, documents and loan applications.

Good to know:

- "Kept for the books" means the member has real money history. They can stay in Trash but can never be purged, because your accounts would stop adding up.

### Groups

Shown only when your organization uses groups. A group either has its own accounts or simply gathers members, depending on your policy.

- Status: Works
- Page: `/app/groups`
- Permission needed: Update groups (to rename a group or add and remove its members)

1. Register a group from Members, on the Groups tab. Enter the group name and its contact and location details. Personal details such as National ID, gender and date of birth are not asked for a group.
2. Select "Add members" next to the group, or inside it. Tick the people who belong to it, then select "Add selected". You can also choose the group while registering a new member.
3. Open the group to rename it, see its members or remove them.
4. See the group’s total balance in the groups list and inside the group. It adds the balances of all its members to the group’s own accounts. Each member’s balance is shown beside their name.
5. If groups hold their own money, use "Open group finance" for balances, deposits and withdrawals.

Good to know:

- A member can belong to one group unless SACCO Configuration allows more. Adding someone who is already in another group moves them.
- Totals count active accounts only, like the Members list. Members in Trash are not counted.
- If the group is set up as a sub-organization, transactions are recorded on each member’s own account.

## Member money

### Account types and rules

An account type is a kind of book, such as voluntary savings or shares.

- Status: Works
- Page: `/app/account-types`
- Permission needed: Manage finance

1. Accounts > Account Types > New Account Type.
2. Enter the name, a short code, minimum balance and interest rate, and say whether withdrawals are allowed and whether it is mandatory.
3. For finer control, open /app/settings/account-rules: maturity, blocking withdrawals while a loan is active, and loan or dividend eligibility.

### Member deposit or withdrawal

Record cash you handled yourself, or use MarzPay to move real mobile money.

- Status: Works
- Page: `/app/members`
- Permission needed: Manage finance

1. Open the member profile and find the account.
2. Click the Deposit or Withdraw icon and choose how the money moves.
3. Enter the amount, and who paid or who is receiving the money.
4. For a MarzPay deposit, the payer approves a prompt on their phone. For a MarzPay withdrawal, the money is sent to the phone number.
5. Print or download the receipt.

Good to know:

- A manual entry only records money. It does not move any.
- If MarzPay is still waiting, do not submit again. See "MarzPay payments".
- If your organization charges a fee, it is shown before you confirm. A deposit credits the member with the amount less the fee; a withdrawal takes the amount plus the fee.

### Transfer between members

Move money from one member account to another.

- Status: Works
- Page: `/app/member-transfers`
- Permission needed: Manage finance

1. Accounts > Member Transfers.
2. Choose the sender and account, then the receiver and account.
3. Enter the amount and a reason, then submit.

Good to know:

- "Transfer validation failed" means a SACCO rule or the balance does not allow it.

### Transactions and receipts

Every movement of money, with who recorded it, the accounts affected and a document to download.

- Status: Works in part
- Page: `/app/transactions`
- Permission needed: View finance

1. Accounts > Transactions.
2. Search by description or reference, or filter by type.
3. Click Download for the receipt or voucher.

Good to know:

- Delete does not work, on purpose: the financial history cannot be erased. To correct a mistake, record an opposite entry and explain it in the reason.
- Each receipt has a QR code. Scanning it opens a page that confirms the receipt is genuine and names your organization.

## Loans and products

### Loan rules

Decides who can borrow, how much, and how many guarantors are needed.

- Status: Works
- Page: `/app/settings/loan-rules`
- Permission needed: Manage finance

1. Settings > Loan rules.
2. Set the number of member and outside guarantors, and the details required from outside guarantors.
3. Set the minimum fixed savings, the savings multiplier and the maximum loans per member.
4. Set the default interest rate, duration and repayment cycle, used when a product leaves them blank.

Good to know:

- The highest loan is fixed savings times the multiplier. With UGX 100,000 fixed savings and a multiplier of 3, the most a member can borrow is UGX 300,000. No fixed savings means no loan.

### Loan and savings products

A product is a ready-made set of terms, such as "School fees loan".

- Status: Works
- Page: `/app/products`
- Permission needed: Create / edit products

1. Products > New Product and pick the type.
2. Enter interest, duration, repayment cycle and minimum and maximum amount.
3. Set it to Active so it appears in loan applications.

Good to know:

- Deals, Licenses and Issues on this page come from an older version of the system and can be ignored.

### Apply for, approve and pay out a loan

A loan moves through Pending, Approved, Disbursed (part paid out), Active and Completed.

- Status: Works
- Page: `/app/loans`
- Permission needed: View / manage loans

1. Loans > All Loans > New Loan Application. You can also print a blank paper form.
2. Choose the member, product, account to receive the money, and amount.
3. Add the required member guarantors and outside guarantors with the amount each guarantees.
4. Submit. An authorised person clicks Approve or Reject.
5. Click Disburse. The money goes to the member’s account and the loan becomes Active.

Good to know:

- Approving does not give out money. Only Disburse does.
- Disbursing credits the member’s Xhaira account. To hand over cash or mobile money, record a withdrawal from that account.
- "Member is not eligible for this loan" is followed by the exact reason, such as low fixed savings or too many loans.
- "Loan has no member account for disbursement": the account was left blank on the application.

### Repay a loan

Repayments come out of the member’s Xhaira account and pay the oldest instalment first.

- Status: Works in part
- Page: `/app/loans`
- Permission needed: Manage loans

1. If needed, record the member’s deposit first.
2. Open the loan and enter the amount under Record Repayment.
3. The loan becomes Completed when everything is paid.

Good to know:

- You cannot repay more than what remains, or repay a loan that is only partly disbursed.
- Late instalments are not marked overdue automatically. Check the due dates in the Repayment Schedule.

## Organization finance

### Organization accounts

Your own cash, bank, mobile money and system accounts. Balances come from the ledger and cannot be typed over.

- Status: Works
- Page: `/app/finance/accounts`
- Permission needed: View / create / update accounts

1. Finance > Accounts > Create Account.
2. Enter the name, type, currency and opening balance.
3. Edit an account to change its details or make it the primary account for deposits and withdrawals.

### Organization deposit or withdrawal

Money the organization itself receives or pays, such as a grant, rent or salaries.

- Status: Works
- Page: `/app/finance/organization-transactions`
- Permission needed: Manage finance; create payments for MarzPay

1. Finance > Organization transactions.
2. Choose deposit or withdrawal, the account, amount and reason.
3. Choose the payment method. "Mobile money (manual)" only records it; "MarzPay mobile money" really moves the money.
4. Submit, then download the receipt or voucher from the list below.

Good to know:

- "Insufficient organization account balance": the account must cover the amount and any MarzPay charge.

### Pay many people at once

Send mobile money to up to 200 people from your MarzPay account, with the same or different amounts.

- Status: Works
- Page: `/app/finance/organization-transactions/bulk`
- Permission needed: Manage finance and create payments

1. Finance > Organization transactions > Pay multiple people.
2. Tick people from members, staff or beneficiaries, import a list, or add someone by hand.
3. Enter one amount for everyone, or one per person.
4. Fix any row marked with an error. Check the charge and the total taken from your account.
5. Tick the confirmation and send. Keep the page open until it finishes.

Good to know:

- An Excel (.xlsx) or CSV file needs a heading row with Name and Phone. Amount is optional.
- Each payment must be a whole amount from UGX 500 to UGX 10,000,000.
- Everyone gets a separate payment and receipt, so one failure does not stop the others.
- If a payment is not confirmed, check the transactions list before paying that person again.

### MarzPay payments

MarzPay moves real mobile money for MTN and Airtel Uganda.

- Status: Works
- Page: `/app/settings/configurations`
- Permission needed: Organization superadmin for settings

1. Create an active UGX mobile money account under Finance > Accounts.
2. In Settings > SACCO Configuration, choose it as the MarzPay settlement account and save.
3. Test with a small amount before using it with members.

| Amount sent | MarzPay charge |
| --- | --- |
| Up to UGX 50,000 | UGX 1,000 |
| Up to UGX 300,000 | UGX 1,500 |
| Up to UGX 750,000 | UGX 2,800 |
| Above UGX 750,000 | UGX 5,000 |

Good to know:

- The charge on money you send is taken from your MarzPay account as well as the amount, and appears on the receipt. The table shows the standard charges; the amount on screen before you confirm is the one that applies.
- The smallest payout is UGX 500 and amounts must be whole shillings.
- Pending means MarzPay has not confirmed yet. Wait; do not submit again, or the person may be charged or paid twice.

### Your deposit and withdrawal fees

Charge members your own fee on deposits, withdrawals or both. This is separate from MarzPay’s charge.

- Status: Works
- Page: `/app/settings/configurations`
- Permission needed: Manage finance

1. Create an active UGX system or internal account to receive the fees.
2. Settings > SACCO Configuration > Organization deposit and withdrawal fees.
3. Choose that account, tick "Charge this fee", then use a percentage or tiers.
4. For tiers, enter only the upper limit and fee. Each "From" follows the tier before it.
5. Check the example shown, then save.

### Expenses, budgets and transfers

Record spending, set limits and move money between your own accounts.

- Status: Works
- Page: `/app/finance/expenses`
- Permission needed: Expenses, budgets and finance permissions

1. Finance > Expenses > Record Expense: account, amount, category, vendor and description. Link a budget if you have one.
2. Finance > Budgets: name, limit, category and the period it covers.
3. Finance > Transfers: choose the two accounts and the amount.

Good to know:

- Staff wallets and internal accounts cannot be used in an ordinary transfer.

### Ledger and reports

The ledger is the final record of money in and out. Reports summarise it.

- Status: Works
- Page: `/app/finance/ledger`
- Permission needed: View finance / reports

1. Finance > Ledger: filter by account, type and date, and download documents.
2. Reports: view balances, income, and expenses by category.

Good to know:

- The Deals tab in Reports comes from an older version of the system and can be ignored.

## Community and development

### Beneficiaries

People your organization supports. They do not have to be members and do not hold accounts.

- Status: Works
- Page: `/app/community/beneficiaries`
- Permission needed: Beneficiary permissions

1. Community & Development > Beneficiaries > Register beneficiary.
2. Enter personal, schooling and location details, choose categories, and add a photo (JPEG, PNG or WebP up to 5 MB).
3. If a possible match appears, check it before registering a second record.
4. On the profile, add guardians with photo consent, documents and programmes. Assistance, cases and activities also show there.
5. Export the register to PDF or Excel from the Beneficiaries list.

Good to know:

- Create your own categories first in Community & Development > Settings.
- Archive keeps the history. Restricted notes are visible only to people with the sensitive-information permission.

### Households

Link beneficiaries who live together.

- Status: Works
- Page: `/app/community/households`
- Permission needed: Household permissions

1. Register the household with a contact and location.
2. Open it, find each beneficiary, enter the relationship and add them.
3. Use "Set as head" for the household head.

### Programmes and projects

Plan work, budgets, target groups and who takes part. A project belongs to a programme.

- Status: Works
- Page: `/app/community/programmes`
- Permission needed: Programme and project permissions

1. Programmes > New programme: name, manager, dates, budget, funding source and target categories.
2. Open the programme to enrol beneficiaries and record approval, participation and exit.
3. Projects: create one under a programme, add beneficiaries, then update status and outcomes.

### Activities and interventions

Visits, outreach, training and follow-ups.

- Status: Works
- Page: `/app/community/activities`
- Permission needed: Activity permissions

1. Schedule an activity with a title, type and date.
2. After saving, open it and add beneficiaries with their attendance.
3. Afterwards, set it to Completed and write the outcome and any follow-up date.

### Assistance and distribution

Cash, goods or services requested, approved and delivered to a beneficiary.

- Status: Works
- Page: `/app/community/assistance`
- Permission needed: Create / approve / disburse assistance

1. Create the request with the beneficiary, type and value.
2. An authorised person reviews it and approves an amount or rejects it.
3. Record each delivery until nothing is outstanding.

Good to know:

- This does not move money or change any account. If you paid cash, also record it under Finance > Organization transactions.

### Cases, officers and referrals

Follow one person’s situation over time and connect them to other services.

- Status: Works
- Page: `/app/community/cases`
- Permission needed: Case, officer and referral permissions

1. Case Management > Open case: beneficiary, title, priority, officer and next review date.
2. Put sensitive details in Confidential case notes, not in the title.
3. Community Officers: see each officer’s workload and assign beneficiaries.
4. Referrals: record the receiving organization, reason and follow-up, then the outcome.

### Assessments

Your own questionnaires, repeated over time for each beneficiary.

- Status: Works
- Page: `/app/community/assessments`
- Permission needed: Assessment permissions

1. New template: write one question per line as Label | type | required/optional | option1, option2
2. New assessment: choose the beneficiary and template, answer, then complete it or save a draft.

Good to know:

- Changing a template does not change assessments already done.

### Community reports

Totals for beneficiaries, programmes, cases, activities, assistance, referrals and assessments.

- Status: Works
- Page: `/app/community/reports`
- Permission needed: View community reports

1. Choose dates, or leave them blank for everything.
2. Export CSV, or use Print / PDF.

## Staff, users and permissions

### Add staff

Keep staff details, department, role, manager and salary information.

- Status: Works in part
- Page: `/app/staff`
- Permission needed: Create / update staff

1. Create the department (Admin > Departments) and role (Admin > Roles) first.
2. Company > Staff: add the person, their email, department and role.
3. Tick "Create a login account now" and set a username and temporary password.
4. Give them the temporary password privately. They must change it at first sign in.

Good to know:

- Choose the role and create the login while adding the person. Changing roles later, or adding a login later, can fail. See "Known issues".

### Users

People who can sign in.

- Status: Works
- Page: `/app/admin/users`
- Permission needed: View / create / update / delete users

1. Admin > Users > Create User.
2. Edit a user to change their role or status. Suspend someone who should not sign in for now.
3. If someone forgot their password, click the key icon beside their name and choose Reset password. Copy the temporary password and give it to them privately: it is shown only once, and they must replace it when they sign in.

Good to know:

- Before resetting a password, make sure it is really that person asking. You can only reset users with a lower authority level than yours, and never a superadmin.
- Deleting a user cannot be undone. Suspending is safer when someone leaves, because their name stays on past records.

### Roles and permissions

A role is a set of permissions. The superadmin decides who gets what; the system grants nothing on its own.

- Status: Works
- Page: `/app/admin/role-permissions`
- Permission needed: Manage roles

1. Admin > Roles > New Role: name, department and level.
2. Admin > Permission Manager: choose the role and switch permissions on or off.
3. Set Data Scope to own records, department records or all records.
4. Admin > Access Simulator: check what the role can reach before giving it to someone.

Good to know:

- Give only what the job needs. Keep "Manage finance", "Manage roles" and purging members to very few people.
- Where you can, let one person record money or loans and another approve them.
- Built-in system roles are read-only.

### Audit logs and activity

Who did what, and when. Filter by action or record type.

- Status: Works
- Page: `/app/admin/audit-logs`
- Permission needed: View audit logs

Good to know:

- Use Audit Logs for investigations. The Activity page shows only some events.

### Authority Inspector and Identity Debug

Checks for administrators: staff without logins, users without staff records and staff without roles.

- Status: Works in part
- Page: `/app/admin/authority-inspector`
- Permission needed: Manage roles / view users

Good to know:

- The automatic Fix action on Identity Debug does not work. Correct the records under Staff and Users.

## Settings and files

### Appearance, text and currency

Personal choices that do not affect other users.

- Status: Works
- Page: `/app/settings/appearance`

1. Appearance: light or dark, colours and effects.
2. Typography: font, size and spacing.
3. Financial: how currency is displayed. It does not convert or change any amount.

### Member fields

Choose which fields appear on registration and profile forms, which are required, and add your own.

- Status: Works
- Page: `/app/settings/member-fields`
- Permission needed: Manage member fields

### Media library

General files and images: images up to 10 MB, videos up to 100 MB.

- Status: Works
- Page: `/app/media`
- Permission needed: View / manage media

Good to know:

- Keep private member papers on the member profile instead.

### Notifications

Shows notices sent to you. Very few actions create one today, so do not rely on it for approvals or payments.

- Status: Works in part
- Page: `/app/notifications`

## Troubleshooting

**"Access denied. Required permission: ..."**

Give the exact permission name in the message to your superadmin, who can switch it on in Permission Manager.

**I was sent back to the sign-in page**

You are signed out after 60 minutes without activity, after 7 days, or when your password is changed on another device. Sign in again. If the page says the service is temporarily unavailable, you are still signed in: wait and retry.

**A MarzPay payment is still pending**

Do not repeat it. Ask the payer to check their phone, or the recipient to check their balance, then refresh. If it does not settle, contact support with the reference.

**The payer did not get a phone prompt**

Check the number is an MTN or Airtel Uganda number written as 07XXXXXXXX, that the phone is on and that it has enough balance. Start again only after the first attempt shows as failed.

**"Configure an active UGX MarzPay settlement account"**

Choose one in Settings > SACCO Configuration.

**The balance is lower than the amount I sent**

The MarzPay charge, and your own fee if you charge one, are separate lines. Open Transactions to see both.

**I recorded the wrong amount**

Record an opposite entry for the difference and explain it in the reason. Keep both receipts.

**A photo will not upload**

Use a JPEG, PNG or WebP. Beneficiary photos may be up to 5 MB. Allow camera access in the browser when asked.

**PDF or print does nothing**

Allow pop-ups for your Xhaira address and try again.

**A page shows an error**

Check "Known issues" first. Otherwise send support the page address, the time, what you clicked and the exact message. Never send your password.

## Known issues

### Changing your email address

Problem: The email you sign in with cannot be changed in the app.

What to do: Ask an administrator to create a new user with the correct email, then suspend the old one.

### Messages

Problem: Conversations cannot be started or loaded.

What to do: Use phone, email or WhatsApp.

### Admin approvals

Problem: Approval requests cannot be loaded or decided.

What to do: Loans and assistance are approved on their own pages, and those work.

### Backups

Problem: Backups cannot be created, checked or restored from this page.

What to do: Do not rely on this page. Ask Xhaira support about backups, and export important registers yourself.

### Document center

Problem: Documents cannot be loaded or added.

What to do: Use the member or beneficiary profile for private files, and Media for general files.

### Knowledge Base

Problem: Articles cannot be loaded or created.

What to do: Use this guide.

### Org Hierarchy

Problem: The hierarchy cannot be loaded or changed.

What to do: Use the Hierarchy view on the Staff page.

### Department details

Problem: The list works, but opening one department’s details fails.

What to do: See who belongs to it on the Staff page.

### Staff roles and logins after creation

Problem: Loading or changing roles of an existing staff member can fail. Adding a login later fails if they have no main role.

What to do: Choose the role and tick "Create a login account now" when you add the person. Change an existing user’s role in Admin > Users.

### Dashboard recent transactions

Problem: The box is always empty.

What to do: Open Accounts > Transactions.

### Overdue loans

Problem: Late instalments are not marked overdue, so overdue totals can show zero when loans are late.

What to do: Compare the due dates in each loan’s Repayment Schedule with today’s date.

### Deleting a transaction

Problem: The Delete button shows an error about a migration.

What to do: Financial history is protected. Record an opposite entry with a clear reason.

### Identity Debug fixes

Problem: The automatic Fix action does not work.

What to do: Correct the staff member or user directly.
