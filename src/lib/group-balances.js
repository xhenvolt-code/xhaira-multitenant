import { query } from './db.js';

// Same rule as the Members list: money in active accounts only. $1 is the organization.
const ACTIVE_BALANCES = `SELECT b.member_id, SUM(b.balance) AS balance
    FROM v_member_account_balances b
    JOIN member_accounts ma ON ma.id = b.member_account_id
   WHERE ma.organization_id = $1 AND ma.status = 'active'
   GROUP BY b.member_id`;

// Who holds each group's money: the group itself, and its members not in Trash.
const HOLDERS = `SELECT g.id AS group_id, g.group_member_id AS holder_id, TRUE AS is_group
    FROM member_groups g JOIN members m ON m.id = g.group_member_id
   WHERE g.organization_id = $1 AND m.organization_id = $1 AND m.trashed_at IS NULL
  UNION
  SELECT link.group_id, link.member_id, FALSE
    FROM member_group_links link
    JOIN members m ON m.id = link.member_id
    JOIN member_groups g ON g.id = link.group_id
    LEFT JOIN members gm ON gm.id = g.group_member_id
   WHERE link.organization_id = $1 AND m.organization_id = $1 AND m.trashed_at IS NULL AND gm.trashed_at IS NULL`;

/** Money per group: { [groupId]: { members_balance, own_balance, total_balance } }. */
export async function getGroupBalances(organizationId) {
  const result = await query(
    `WITH balances AS (${ACTIVE_BALANCES}), holders AS (${HOLDERS})
     SELECT h.group_id,
            COALESCE(SUM(b.balance) FILTER (WHERE NOT h.is_group), 0) AS members_balance,
            COALESCE(SUM(b.balance) FILTER (WHERE h.is_group), 0) AS own_balance,
            COALESCE(SUM(b.balance), 0) AS total_balance
       FROM holders h LEFT JOIN balances b ON b.member_id = h.holder_id
      GROUP BY h.group_id`,
    [organizationId]
  );
  return Object.fromEntries(result.rows.map(({ group_id: groupId, ...balances }) => [groupId, balances]));
}

/** Money across all groups, counting a member who is in several groups once. */
export async function getAllGroupsBalance(organizationId) {
  const result = await query(
    `WITH balances AS (${ACTIVE_BALANCES}), holders AS (${HOLDERS})
     SELECT COALESCE(SUM(b.balance), 0) AS total_balance
       FROM balances b WHERE b.member_id IN (SELECT holder_id FROM holders)`,
    [organizationId]
  );
  return result.rows[0].total_balance;
}

export const EMPTY_GROUP_BALANCES = Object.freeze({ members_balance: 0, own_balance: 0, total_balance: 0 });
