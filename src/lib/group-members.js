import { fetchWithAuth } from './fetch-client.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/** Any group can have members unless the organization has turned groups off. */
export function groupsCanHaveMembers(policy) {
  return (policy?.['groups.requirement'] ?? 'optional') !== 'disabled';
}

/** Every individual member, so large organizations can add anyone to a group. */
export async function loadIndividualMembers(fetchPage = fetchWithAuth) {
  const members = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await fetchPage(`/api/members?kind=individual&limit=${PAGE_SIZE}&page=${page}`);
    if (!result.success) throw new Error(result.error || 'Could not load members.');
    members.push(...(result.data || []));
    if (page >= (result.pagination?.totalPages || 1)) break;
  }
  return members;
}
