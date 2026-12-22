import { NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { getPool } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { deleteCommunityPrivatePhoto, getCommunityPhotoAccount } from '@/lib/community-private-photos.js';
import { MEMBER_MONEY_HISTORY_SQL, describeMoneyHistory } from '@/lib/member-purge.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Permanently remove a trashed member who has no money history. Members with
// posted transactions, payments, disbursed loans, shares or dividends are kept
// in Trash: those records are immutable and belong to the books.
export async function DELETE(request, { params }) {
  const permission = await requirePermission(request, 'members.member.purge');
  if (permission instanceof NextResponse) return permission;

  const { id } = await params;
  if (!UUID_PATTERN.test(String(id || ''))) {
    return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404 });
  }

  const organizationId = permission.auth.organizationId;
  return runWithOrganizationContext(organizationId, async () => {
    const client = await getPool().connect();
    let member;
    let documents;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);

      const memberResult = await client.query(
        `SELECT id, full_name, membership_number, photo_public_id, photo_cloudinary_account
           FROM public.members
          WHERE id = $1 AND organization_id = $2 AND trashed_at IS NOT NULL
          FOR UPDATE`,
        [id, organizationId]
      );
      member = memberResult.rows[0];
      if (!member) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Member not found in Trash. Move it to Trash before permanently purging it.' }, { status: 404 });
      }

      // Lock the accounts so no payment or posting can start during the check.
      await client.query(
        'SELECT id FROM public.member_accounts WHERE member_id = $1 AND organization_id = $2 FOR UPDATE',
        [id, organizationId]
      );
      const historyRow = (await client.query(MEMBER_MONEY_HISTORY_SQL, [organizationId, [id]])).rows[0];
      if (!historyRow) throw new Error('Money history could not be checked');
      const history = describeMoneyHistory(historyRow);
      if (history) {
        await client.query('ROLLBACK');
        return NextResponse.json({
          success: false,
          error: `${member.full_name} cannot be permanently deleted because they have money history: ${history}. These records must be kept for the organization's books. The member stays hidden in Trash. No data was deleted.`,
        }, { status: 409 });
      }

      documents = (await client.query(
        `SELECT public_id, resource_type, cloudinary_account
           FROM public.member_documents
          WHERE member_id = $1 AND organization_id = $2`,
        [id, organizationId]
      )).rows;

      // Only failed or expired payment requests can remain at this point.
      await client.query(
        `DELETE FROM public.payment_intents
          WHERE organization_id = $1
            AND member_account_id IN (SELECT id FROM public.member_accounts WHERE member_id = $2 AND organization_id = $1)`,
        [organizationId, id]
      );
      await client.query(
        `DELETE FROM public.loan_guarantors
          WHERE guarantor_member_id = $1
             OR loan_id IN (SELECT id FROM public.loans WHERE member_id = $1 AND organization_id = $2)`,
        [id, organizationId]
      );
      await client.query('DELETE FROM public.loans WHERE member_id = $1 AND organization_id = $2', [id, organizationId]);
      await client.query('DELETE FROM public.member_accounts WHERE member_id = $1 AND organization_id = $2', [id, organizationId]);
      // Documents, group links and the member's own audit log cascade.
      await client.query('DELETE FROM public.members WHERE id = $1 AND organization_id = $2', [id, organizationId]);
      await client.query(
        `INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'MEMBER_PURGED', 'member', $3, $4::jsonb)`,
        [organizationId, permission.auth.userId || null, id, JSON.stringify({
          full_name: member.full_name,
          membership_number: member.membership_number,
          documents: documents.length,
        })]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('[Members] permanent delete error:', error.message);
      if (error.code === '23503') {
        return NextResponse.json({
          success: false,
          error: 'This member still has linked records that cannot be safely removed. No data was deleted.',
        }, { status: 409 });
      }
      return NextResponse.json({ success: false, error: 'Could not permanently delete member. No data was deleted.' }, { status: 500 });
    } finally {
      await client.release();
    }

    // The member is gone: remove their private files. A storage failure is
    // reported as a warning and never undoes or hides the deletion.
    const documentCleanupWarnings = [];
    for (const document of documents) {
      try {
        const account = await getCommunityPhotoAccount(organizationId, document.cloudinary_account);
        cloudinary.config({ cloud_name: account.cloud_name, api_key: account.api_key, api_secret: account.api_secret });
        const result = await cloudinary.uploader.destroy(document.public_id, {
          resource_type: document.resource_type,
          type: 'authenticated',
        });
        if (!['ok', 'not found'].includes(result.result)) documentCleanupWarnings.push(document.public_id);
      } catch (cleanupError) {
        console.error('[Members] private document cleanup failed:', cleanupError.message);
        documentCleanupWarnings.push(document.public_id);
      }
    }
    if (member.photo_public_id) {
      try {
        await deleteCommunityPrivatePhoto({
          publicId: member.photo_public_id, organizationId, accountName: member.photo_cloudinary_account,
        });
      } catch (cleanupError) {
        console.error('[Members] private photo cleanup failed:', cleanupError.message);
        documentCleanupWarnings.push(member.photo_public_id);
      }
    }
    return NextResponse.json({ success: true, data: { id, deleted: true, documentCleanupWarnings } });
  });
}
