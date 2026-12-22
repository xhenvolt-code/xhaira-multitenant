import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) {
  return s.endsWith('fetch-client.js') ? { url: 'data:text/javascript,export const fetchWithAuth = null', shortCircuit: true } : n(s, c);
}`));
const { groupsCanHaveMembers, loadIndividualMembers } = await import('../src/lib/group-members.js');

test('every kind of group can have members unless groups are turned off', () => {
  for (const nature of ['member_type', 'sub_organization', 'both', undefined]) {
    assert.equal(groupsCanHaveMembers({ 'groups.nature': nature, 'groups.requirement': 'optional' }), true);
  }
  assert.equal(groupsCanHaveMembers({}), true);
  assert.equal(groupsCanHaveMembers({ 'groups.nature': 'both', 'groups.requirement': 'disabled' }), false);
});

test('the member list for a group is not cut off at one page', async () => {
  const urls = [];
  const members = await loadIndividualMembers(async (url) => {
    urls.push(url);
    return { success: true, data: [{ id: urls.length }], pagination: { totalPages: 3 } };
  });
  assert.deepEqual(members.map((member) => member.id), [1, 2, 3]);
  assert.ok(urls.every((url) => url.includes('kind=individual')));
  await assert.rejects(loadIndividualMembers(async () => ({ success: false, error: 'No access' })), /No access/);
});
