/**
 * Xhaira user guide for organizations (/app/docs).
 * One source: `npm run docs:build` turns this into docs/USER_GUIDE.md.
 *
 * status: 'works' | 'partial' | 'broken'. Use the exact button and field names
 * from the screen. Never describe platform (developer) features here: those
 * belong in platform.js.
 */
export const GUIDE_CHECKED_ON = '22 December 2026';

export const organizationGuide = [
  {
    title: 'Getting started',
    articles: [
      {
        id: 'first-setup', title: 'Set up a new organization', route: '/app/settings', status: 'works',
        summary: 'Do these once, in this order. Later screens depend on the earlier ones.',
        steps: [
          'Settings > General: enter the organization name, telephone contacts, email, address and logo, then save. These appear on receipts, vouchers and printed forms.',
          'Finance > Accounts: create your cash, bank and mobile money accounts. The first account becomes the primary account for member deposits and withdrawals.',
          'Accounts > Account Types: create the books members can hold, such as savings, shares and fixed deposits.',
          'Settings > SACCO Configuration: set your group and membership policies, the MarzPay settlement account and your fees.',
          'Settings > Member Fields and Member Documents: choose what you collect from each member.',
          'Settings > Loan rules, then Products: set who may borrow and on what terms.',
          'Admin > Departments, Roles and Permission Manager: decide what each role may do.',
          'Company > Staff: add your team and give each person a login.',
          'Members: register your first member, open an account and record a small deposit to check everything.',
        ],
      },
      {
        id: 'sign-in', title: 'Sign in, sign out and devices', route: '/app/settings/sessions', status: 'works',
        summary: 'Accounts are created by your administrator. You are signed out after 60 minutes without activity, and after 7 days at most.',
        steps: [
          'Open your Xhaira address and sign in with the details your administrator gave you.',
          'The first time, you are asked to replace the temporary password. Use at least 8 characters with one uppercase letter and one number.',
          'To change your password, open Settings > General > Security and enter the current and new passwords. Your other devices are signed out.',
          'To correct your name, change it under Profile on the same page and click Save Profile.',
          'To see where you are signed in, open Settings > Active Sessions. Revoke a device you do not recognise, or choose "Sign out of all other devices".',
        ],
        notes: ['Forgot your password? Ask your superadmin to reset it in Admin > Users. If you are the superadmin, contact Xhaira support.'],
      },
      {
        id: 'menu', title: 'Why a menu or button is missing', status: 'works',
        summary: 'You only see what your role allows. A missing button usually means a missing permission, not a fault.',
        steps: [
          'Note the page and the button you need.',
          'Ask your superadmin to open Admin > Permission Manager, choose your role and switch that permission on.',
          'Refresh the page. If it still does not appear, sign out and sign in again.',
        ],
      },
      {
        id: 'dashboard', title: 'Dashboard', route: '/app/dashboard', status: 'partial',
        summary: 'Totals for members, savings, loans, shares and staff. It refreshes every 60 seconds and shows only what your role may see.',
        notes: [
          'The "Recent Transactions" box stays empty. Use Accounts > Transactions instead.',
          'The "Overdue" loan figure is not reliable, because late instalments are not marked automatically.',
        ],
      },
    ],
  },
  {
    title: 'Members and groups',
    articles: [
      {
        id: 'register-member', title: 'Register a member', route: '/app/members', status: 'works', permission: 'Create members',
        summary: 'Members are people who hold accounts with you. People you only support are beneficiaries, under Community.',
        steps: [
          'Open Members > All Members and start a new registration.',
          'Choose an individual or, if your policy allows it, a group.',
          'Take a photo with the camera or choose one, then crop it.',
          'Fill in the fields. Required ones are set in Settings > Member Fields.',
          'Save. The member gets a membership number.',
        ],
        notes: [
          '"A member with this National ID or email already exists": search for the person first, and look in Trash too.',
          '"Select a group for this member": your policy requires every individual to belong to a group.',
        ],
      },
      {
        id: 'member-profile', title: 'View and edit a member', route: '/app/members', status: 'works', permission: 'View members / update profiles',
        summary: 'The profile holds personal details, photo, accounts, transactions, private documents and an audit trail.',
        steps: [
          'Open Members > All Members, search, then open the person.',
          'Click the photo to see it full screen.',
          'Click Edit to change details. A notice lists anything still missing from the profile.',
          'Use Activate, Suspend, Block, Deactivate or Exit Member to change their status.',
        ],
        notes: ['Only active members can open accounts, borrow or guarantee a loan.'],
      },
      {
        id: 'member-documents', title: 'Member documents', route: '/app/settings/member-documents', status: 'works', permission: 'View / upload / download member documents',
        summary: 'Store IDs, letters and forms privately on a member profile.',
        steps: [
          'In Settings > Member Documents, enable the document types you accept, the file types and the maximum size.',
          'On the member profile, choose the document type and upload the file.',
          'Click Download to open one. Each link stops working after five minutes and every access is logged.',
        ],
      },
      {
        id: 'open-account', title: 'Open an account for a member', route: '/app/members', status: 'works', permission: 'Open member accounts',
        summary: 'A member needs an account before any deposit, transfer or loan.',
        steps: ['Open the member profile and go to Member Accounts.', 'Choose the account type and currency, then open the account.'],
        notes: ['"That account type is not configured": create it first under Accounts > Account Types.'],
      },
      {
        id: 'trash', title: 'Delete, restore or permanently remove a member', route: '/app/members/trash', status: 'works', permission: 'Trash, restore and purge members',
        summary: 'Deleting moves a member to Trash. Nothing is lost until someone purges them.',
        steps: [
          'In Members, click Delete on the person. They move to Trash with their accounts and history.',
          'Open Members > Trash to bring them back with Restore.',
          'Click Purge to remove them for ever, including photo, documents and loan applications.',
        ],
        notes: ['"Kept for the books" means the member has real money history. They can stay in Trash but can never be purged, because your accounts would stop adding up.'],
      },
      {
        id: 'groups', title: 'Groups', route: '/app/groups', status: 'works', permission: 'Update groups (to rename a group or add and remove its members)',
        summary: 'Shown only when your organization uses groups. A group either has its own accounts or simply gathers members, depending on your policy.',
        steps: [
          'Register a group from Members, on the Groups tab. Enter the group name and its contact and location details. Personal details such as National ID, gender and date of birth are not asked for a group.',
          'Select "Add members" next to the group, or inside it. Tick the people who belong to it, then select "Add selected". You can also choose the group while registering a new member.',
          'Open the group to rename it, see its members or remove them.',
          'See the group’s total balance in the groups list and inside the group. It adds the balances of all its members to the group’s own accounts. Each member’s balance is shown beside their name.',
          'If groups hold their own money, use "Open group finance" for balances, deposits and withdrawals.',
        ],
        notes: ['A member can belong to one group unless SACCO Configuration allows more. Adding someone who is already in another group moves them.', 'Totals count active accounts only, like the Members list. Members in Trash are not counted.', 'If the group is set up as a sub-organization, transactions are recorded on each member’s own account.'],
      },
    ],
  },
  {
    title: 'Member money',
    articles: [
      {
        id: 'account-types', title: 'Account types and rules', route: '/app/account-types', status: 'works', permission: 'Manage finance',
        summary: 'An account type is a kind of book, such as voluntary savings or shares.',
        steps: [
          'Accounts > Account Types > New Account Type.',
          'Enter the name, a short code, minimum balance and interest rate, and say whether withdrawals are allowed and whether it is mandatory.',
          'For finer control, open /app/settings/account-rules: maturity, blocking withdrawals while a loan is active, and loan or dividend eligibility.',
        ],
      },
      {
        id: 'member-deposit', title: 'Member deposit or withdrawal', route: '/app/members', status: 'works', permission: 'Manage finance',
        summary: 'Record cash you handled yourself, or use MarzPay to move real mobile money.',
        steps: [
          'Open the member profile and find the account.',
          'Click the Deposit or Withdraw icon and choose how the money moves.',
          'Enter the amount, and who paid or who is receiving the money.',
          'For a MarzPay deposit, the payer approves a prompt on their phone. For a MarzPay withdrawal, the money is sent to the phone number.',
          'Print or download the receipt.',
        ],
        notes: [
          'A manual entry only records money. It does not move any.',
          'If MarzPay is still waiting, do not submit again. See "MarzPay payments".',
          'If your organization charges a fee, it is shown before you confirm. A deposit credits the member with the amount less the fee; a withdrawal takes the amount plus the fee.',
        ],
      },
      {
        id: 'member-transfer', title: 'Transfer between members', route: '/app/member-transfers', status: 'works', permission: 'Manage finance',
        summary: 'Move money from one member account to another.',
        steps: ['Accounts > Member Transfers.', 'Choose the sender and account, then the receiver and account.', 'Enter the amount and a reason, then submit.'],
        notes: ['"Transfer validation failed" means a SACCO rule or the balance does not allow it.'],
      },
      {
        id: 'transactions', title: 'Transactions and receipts', route: '/app/transactions', status: 'partial', permission: 'View finance',
        summary: 'Every movement of money, with who recorded it, the accounts affected and a document to download.',
        steps: ['Accounts > Transactions.', 'Search by description or reference, or filter by type.', 'Click Download for the receipt or voucher.'],
        notes: [
          'Delete does not work, on purpose: the financial history cannot be erased. To correct a mistake, record an opposite entry and explain it in the reason.',
          'Each receipt has a QR code. Scanning it opens a page that confirms the receipt is genuine and names your organization.',
        ],
      },
    ],
  },
  {
    title: 'Loans and products',
    articles: [
      {
        id: 'loan-rules', title: 'Loan rules', route: '/app/settings/loan-rules', status: 'works', permission: 'Manage finance',
        summary: 'Decides who can borrow, how much, and how many guarantors are needed.',
        steps: [
          'Settings > Loan rules.',
          'Set the number of member and outside guarantors, and the details required from outside guarantors.',
          'Set the minimum fixed savings, the savings multiplier and the maximum loans per member.',
          'Set the default interest rate, duration and repayment cycle, used when a product leaves them blank.',
        ],
        notes: ['The highest loan is fixed savings times the multiplier. With UGX 100,000 fixed savings and a multiplier of 3, the most a member can borrow is UGX 300,000. No fixed savings means no loan.'],
      },
      {
        id: 'products', title: 'Loan and savings products', route: '/app/products', status: 'works', permission: 'Create / edit products',
        summary: 'A product is a ready-made set of terms, such as "School fees loan".',
        steps: ['Products > New Product and pick the type.', 'Enter interest, duration, repayment cycle and minimum and maximum amount.', 'Set it to Active so it appears in loan applications.'],
        notes: ['Deals, Licenses and Issues on this page come from an older version of the system and can be ignored.'],
      },
      {
        id: 'loan-apply', title: 'Apply for, approve and pay out a loan', route: '/app/loans', status: 'works', permission: 'View / manage loans',
        summary: 'A loan moves through Pending, Approved, Disbursed (part paid out), Active and Completed.',
        steps: [
          'Loans > All Loans > New Loan Application. You can also print a blank paper form.',
          'Choose the member, product, account to receive the money, and amount.',
          'Add the required member guarantors and outside guarantors with the amount each guarantees.',
          'Submit. An authorised person clicks Approve or Reject.',
          'Click Disburse. The money goes to the member’s account and the loan becomes Active.',
        ],
        notes: [
          'Approving does not give out money. Only Disburse does.',
          'Disbursing credits the member’s Xhaira account. To hand over cash or mobile money, record a withdrawal from that account.',
          '"Member is not eligible for this loan" is followed by the exact reason, such as low fixed savings or too many loans.',
          '"Loan has no member account for disbursement": the account was left blank on the application.',
        ],
      },
      {
        id: 'loan-repay', title: 'Repay a loan', route: '/app/loans', status: 'partial', permission: 'Manage loans',
        summary: 'Repayments come out of the member’s Xhaira account and pay the oldest instalment first.',
        steps: ['If needed, record the member’s deposit first.', 'Open the loan and enter the amount under Record Repayment.', 'The loan becomes Completed when everything is paid.'],
        notes: [
          'You cannot repay more than what remains, or repay a loan that is only partly disbursed.',
          'Late instalments are not marked overdue automatically. Check the due dates in the Repayment Schedule.',
        ],
      },
    ],
  },
  {
    title: 'Organization finance',
    articles: [
      {
        id: 'org-accounts', title: 'Organization accounts', route: '/app/finance/accounts', status: 'works', permission: 'View / create / update accounts',
        summary: 'Your own cash, bank, mobile money and system accounts. Balances come from the ledger and cannot be typed over.',
        steps: ['Finance > Accounts > Create Account.', 'Enter the name, type, currency and opening balance.', 'Edit an account to change its details or make it the primary account for deposits and withdrawals.'],
      },
      {
        id: 'org-transactions', title: 'Organization deposit or withdrawal', route: '/app/finance/organization-transactions', status: 'works', permission: 'Manage finance; create payments for MarzPay',
        summary: 'Money the organization itself receives or pays, such as a grant, rent or salaries.',
        steps: [
          'Finance > Organization transactions.',
          'Choose deposit or withdrawal, the account, amount and reason.',
          'Choose the payment method. "Mobile money (manual)" only records it; "MarzPay mobile money" really moves the money.',
          'Submit, then download the receipt or voucher from the list below.',
        ],
        notes: ['"Insufficient organization account balance": the account must cover the amount and any MarzPay charge.'],
      },
      {
        id: 'bulk-pay', title: 'Pay many people at once', route: '/app/finance/organization-transactions/bulk', status: 'works', permission: 'Manage finance and create payments',
        summary: 'Send mobile money to up to 200 people from your MarzPay account, with the same or different amounts.',
        steps: [
          'Finance > Organization transactions > Pay multiple people.',
          'Tick people from members, staff or beneficiaries, import a list, or add someone by hand.',
          'Enter one amount for everyone, or one per person.',
          'Fix any row marked with an error. Check the charge and the total taken from your account.',
          'Tick the confirmation and send. Keep the page open until it finishes.',
        ],
        notes: [
          'An Excel (.xlsx) or CSV file needs a heading row with Name and Phone. Amount is optional.',
          'Each payment must be a whole amount from UGX 500 to UGX 10,000,000.',
          'Everyone gets a separate payment and receipt, so one failure does not stop the others.',
          'If a payment is not confirmed, check the transactions list before paying that person again.',
        ],
      },
      {
        id: 'marzpay', title: 'MarzPay payments', route: '/app/settings/configurations', status: 'works', permission: 'Organization superadmin for settings',
        summary: 'MarzPay moves real mobile money for MTN and Airtel Uganda.',
        steps: [
          'Create an active UGX mobile money account under Finance > Accounts.',
          'In Settings > SACCO Configuration, choose it as the MarzPay settlement account and save.',
          'Test with a small amount before using it with members.',
        ],
        table: {
          head: ['Amount sent', 'MarzPay charge'],
          rows: [['Up to UGX 50,000', 'UGX 1,000'], ['Up to UGX 300,000', 'UGX 1,500'], ['Up to UGX 750,000', 'UGX 2,800'], ['Above UGX 750,000', 'UGX 5,000']],
        },
        notes: [
          'The charge on money you send is taken from your MarzPay account as well as the amount, and appears on the receipt. The table shows the standard charges; the amount on screen before you confirm is the one that applies.',
          'The smallest payout is UGX 500 and amounts must be whole shillings.',
          'Pending means MarzPay has not confirmed yet. Wait; do not submit again, or the person may be charged or paid twice.',
        ],
      },
      {
        id: 'fees', title: 'Your deposit and withdrawal fees', route: '/app/settings/configurations', status: 'works', permission: 'Manage finance',
        summary: 'Charge members your own fee on deposits, withdrawals or both. This is separate from MarzPay’s charge.',
        steps: [
          'Create an active UGX system or internal account to receive the fees.',
          'Settings > SACCO Configuration > Organization deposit and withdrawal fees.',
          'Choose that account, tick "Charge this fee", then use a percentage or tiers.',
          'For tiers, enter only the upper limit and fee. Each "From" follows the tier before it.',
          'Check the example shown, then save.',
        ],
      },
      {
        id: 'expenses', title: 'Expenses, budgets and transfers', route: '/app/finance/expenses', status: 'works', permission: 'Expenses, budgets and finance permissions',
        summary: 'Record spending, set limits and move money between your own accounts.',
        steps: [
          'Finance > Expenses > Record Expense: account, amount, category, vendor and description. Link a budget if you have one.',
          'Finance > Budgets: name, limit, category and the period it covers.',
          'Finance > Transfers: choose the two accounts and the amount.',
        ],
        notes: ['Staff wallets and internal accounts cannot be used in an ordinary transfer.'],
      },
      {
        id: 'ledger', title: 'Ledger and reports', route: '/app/finance/ledger', status: 'works', permission: 'View finance / reports',
        summary: 'The ledger is the final record of money in and out. Reports summarise it.',
        steps: ['Finance > Ledger: filter by account, type and date, and download documents.', 'Reports: view balances, income, and expenses by category.'],
        notes: ['The Deals tab in Reports comes from an older version of the system and can be ignored.'],
      },
    ],
  },
  {
    title: 'Community and development',
    articles: [
      {
        id: 'beneficiaries', title: 'Beneficiaries', route: '/app/community/beneficiaries', status: 'works', permission: 'Beneficiary permissions',
        summary: 'People your organization supports. They do not have to be members and do not hold accounts.',
        steps: [
          'Community & Development > Beneficiaries > Register beneficiary.',
          'Enter personal, schooling and location details, choose categories, and add a photo (JPEG, PNG or WebP up to 5 MB).',
          'If a possible match appears, check it before registering a second record.',
          'On the profile, add guardians with photo consent, documents and programmes. Assistance, cases and activities also show there.',
          'Export the register to PDF or Excel from the Beneficiaries list.',
        ],
        notes: ['Create your own categories first in Community & Development > Settings.', 'Archive keeps the history. Restricted notes are visible only to people with the sensitive-information permission.'],
      },
      {
        id: 'households', title: 'Households', route: '/app/community/households', status: 'works', permission: 'Household permissions',
        summary: 'Link beneficiaries who live together.',
        steps: ['Register the household with a contact and location.', 'Open it, find each beneficiary, enter the relationship and add them.', 'Use "Set as head" for the household head.'],
      },
      {
        id: 'programmes', title: 'Programmes and projects', route: '/app/community/programmes', status: 'works', permission: 'Programme and project permissions',
        summary: 'Plan work, budgets, target groups and who takes part. A project belongs to a programme.',
        steps: [
          'Programmes > New programme: name, manager, dates, budget, funding source and target categories.',
          'Open the programme to enrol beneficiaries and record approval, participation and exit.',
          'Projects: create one under a programme, add beneficiaries, then update status and outcomes.',
        ],
      },
      {
        id: 'activities', title: 'Activities and interventions', route: '/app/community/activities', status: 'works', permission: 'Activity permissions',
        summary: 'Visits, outreach, training and follow-ups.',
        steps: ['Schedule an activity with a title, type and date.', 'After saving, open it and add beneficiaries with their attendance.', 'Afterwards, set it to Completed and write the outcome and any follow-up date.'],
      },
      {
        id: 'assistance', title: 'Assistance and distribution', route: '/app/community/assistance', status: 'works', permission: 'Create / approve / disburse assistance',
        summary: 'Cash, goods or services requested, approved and delivered to a beneficiary.',
        steps: ['Create the request with the beneficiary, type and value.', 'An authorised person reviews it and approves an amount or rejects it.', 'Record each delivery until nothing is outstanding.'],
        notes: ['This does not move money or change any account. If you paid cash, also record it under Finance > Organization transactions.'],
      },
      {
        id: 'cases', title: 'Cases, officers and referrals', route: '/app/community/cases', status: 'works', permission: 'Case, officer and referral permissions',
        summary: 'Follow one person’s situation over time and connect them to other services.',
        steps: [
          'Case Management > Open case: beneficiary, title, priority, officer and next review date.',
          'Put sensitive details in Confidential case notes, not in the title.',
          'Community Officers: see each officer’s workload and assign beneficiaries.',
          'Referrals: record the receiving organization, reason and follow-up, then the outcome.',
        ],
      },
      {
        id: 'assessments', title: 'Assessments', route: '/app/community/assessments', status: 'works', permission: 'Assessment permissions',
        summary: 'Your own questionnaires, repeated over time for each beneficiary.',
        steps: [
          'New template: write one question per line as Label | type | required/optional | option1, option2',
          'New assessment: choose the beneficiary and template, answer, then complete it or save a draft.',
        ],
        notes: ['Changing a template does not change assessments already done.'],
      },
      {
        id: 'community-reports', title: 'Community reports', route: '/app/community/reports', status: 'works', permission: 'View community reports',
        summary: 'Totals for beneficiaries, programmes, cases, activities, assistance, referrals and assessments.',
        steps: ['Choose dates, or leave them blank for everything.', 'Export CSV, or use Print / PDF.'],
      },
    ],
  },
  {
    title: 'Staff, users and permissions',
    articles: [
      {
        id: 'staff', title: 'Add staff', route: '/app/staff', status: 'partial', permission: 'Create / update staff',
        summary: 'Keep staff details, department, role, manager and salary information.',
        steps: [
          'Create the department (Admin > Departments) and role (Admin > Roles) first.',
          'Company > Staff: add the person, their email, department and role.',
          'Tick "Create a login account now" and set a username and temporary password.',
          'Give them the temporary password privately. They must change it at first sign in.',
        ],
        notes: ['Choose the role and create the login while adding the person. Changing roles later, or adding a login later, can fail. See "Known issues".'],
      },
      {
        id: 'users', title: 'Users', route: '/app/admin/users', status: 'works', permission: 'View / create / update / delete users',
        summary: 'People who can sign in.',
        steps: ['Admin > Users > Create User.', 'Edit a user to change their role or status. Suspend someone who should not sign in for now.', 'If someone forgot their password, click the key icon beside their name and choose Reset password. Copy the temporary password and give it to them privately: it is shown only once, and they must replace it when they sign in.'],
        notes: ['Before resetting a password, make sure it is really that person asking. You can only reset users with a lower authority level than yours, and never a superadmin.', 'Deleting a user cannot be undone. Suspending is safer when someone leaves, because their name stays on past records.'],
      },
      {
        id: 'roles', title: 'Roles and permissions', route: '/app/admin/role-permissions', status: 'works', permission: 'Manage roles',
        summary: 'A role is a set of permissions. The superadmin decides who gets what; the system grants nothing on its own.',
        steps: [
          'Admin > Roles > New Role: name, department and level.',
          'Admin > Permission Manager: choose the role and switch permissions on or off.',
          'Set Data Scope to own records, department records or all records.',
          'Admin > Access Simulator: check what the role can reach before giving it to someone.',
        ],
        notes: [
          'Give only what the job needs. Keep "Manage finance", "Manage roles" and purging members to very few people.',
          'Where you can, let one person record money or loans and another approve them.',
          'Built-in system roles are read-only.',
        ],
      },
      {
        id: 'audit', title: 'Audit logs and activity', route: '/app/admin/audit-logs', status: 'works', permission: 'View audit logs',
        summary: 'Who did what, and when. Filter by action or record type.',
        notes: ['Use Audit Logs for investigations. The Activity page shows only some events.'],
      },
      {
        id: 'inspectors', title: 'Authority Inspector and Identity Debug', route: '/app/admin/authority-inspector', status: 'partial', permission: 'Manage roles / view users',
        summary: 'Checks for administrators: staff without logins, users without staff records and staff without roles.',
        notes: ['The automatic Fix action on Identity Debug does not work. Correct the records under Staff and Users.'],
      },
    ],
  },
  {
    title: 'Settings and files',
    articles: [
      {
        id: 'personal', title: 'Appearance, text and currency', route: '/app/settings/appearance', status: 'works',
        summary: 'Personal choices that do not affect other users.',
        steps: ['Appearance: light or dark, colours and effects.', 'Typography: font, size and spacing.', 'Financial: how currency is displayed. It does not convert or change any amount.'],
      },
      {
        id: 'member-fields', title: 'Member fields', route: '/app/settings/member-fields', status: 'works', permission: 'Manage member fields',
        summary: 'Choose which fields appear on registration and profile forms, which are required, and add your own.',
      },
      {
        id: 'media', title: 'Media library', route: '/app/media', status: 'works', permission: 'View / manage media',
        summary: 'General files and images: images up to 10 MB, videos up to 100 MB.',
        notes: ['Keep private member papers on the member profile instead.'],
      },
      {
        id: 'notifications', title: 'Notifications', route: '/app/notifications', status: 'partial',
        summary: 'Shows notices sent to you. Very few actions create one today, so do not rely on it for approvals or payments.',
      },
    ],
  },
];
