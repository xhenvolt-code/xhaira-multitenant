import { v2 as cloudinary } from 'cloudinary';
import { query } from '@/lib/db.js';

export const COMMUNITY_PHOTO_LIMIT = 5 * 1024 * 1024;
const PHOTO_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export function getPhotoFormat(mimeType, bytes) {
  if (mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (mimeType === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (mimeType === 'image/webp' && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

export async function getCommunityPhotoAccount(organizationId, accountName = null) {
  const accounts = await query(
    `SELECT account_name, cloud_name, api_key, api_secret
       FROM public.cloud_accounts
      WHERE organization_id = $1 AND is_active = TRUE
      ORDER BY is_primary DESC`,
    [organizationId]
  ).catch(() => ({ rows: [] }));
  const account = accountName
    ? accounts.rows.find((row) => row.account_name === accountName || row.cloud_name === accountName)
    : accounts.rows[0];
  if (account) return account;
  if (accountName && accountName !== 'primary') throw new Error('Private photo storage account is unavailable');
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error('Private photo storage is not configured');
  }
  return {
    account_name: 'primary',
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  };
}

export async function uploadCommunityPrivatePhoto({ file, organizationId, folder, context = {} }) {
  if (!file || !PHOTO_TYPES.has(file.type) || !file.size || file.size > COMMUNITY_PHOTO_LIMIT) {
    throw new TypeError('Choose a JPEG, PNG, or WebP photo up to 5 MB');
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const format = getPhotoFormat(file.type, bytes);
  if (!format) throw new TypeError('Photo content does not match its declared image type');

  const accountResult = await query(
    `SELECT account_name, cloud_name, api_key, api_secret
       FROM public.cloud_accounts WHERE organization_id = $1 AND is_active = TRUE
      ORDER BY is_primary DESC`,
    [organizationId]
  ).catch(() => ({ rows: [] }));
  const accounts = accountResult.rows.length ? accountResult.rows : [await getCommunityPhotoAccount(organizationId)];
  let lastError;
  for (const account of accounts) {
    try {
      cloudinary.config({ cloud_name: account.cloud_name, api_key: account.api_key, api_secret: account.api_secret });
      const uploaded = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
          resource_type: 'image',
          type: 'authenticated',
          overwrite: false,
          folder,
          context: { organization_id: organizationId, ...context },
        }, (error, result) => error ? reject(error) : resolve(result));
        stream.end(bytes);
      });
      return { publicId: uploaded.public_id, accountName: account.account_name || account.cloud_name, format };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(lastError?.message || 'Private photo upload failed');
}

export async function deleteCommunityPrivatePhoto({ publicId, organizationId, accountName }) {
  if (!publicId) return;
  const account = await getCommunityPhotoAccount(organizationId, accountName);
  cloudinary.config({ cloud_name: account.cloud_name, api_key: account.api_key, api_secret: account.api_secret });
  await cloudinary.uploader.destroy(publicId, { resource_type: 'image', type: 'authenticated', invalidate: true });
}

export async function downloadCommunityPrivatePhoto({ publicId, organizationId, accountName, format }) {
  const account = await getCommunityPhotoAccount(organizationId, accountName);
  cloudinary.config({ cloud_name: account.cloud_name, api_key: account.api_key, api_secret: account.api_secret });
  const signedUrl = cloudinary.utils.private_download_url(publicId, format, {
    cloud_name: account.cloud_name,
    api_key: account.api_key,
    api_secret: account.api_secret,
    resource_type: 'image',
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  return fetch(signedUrl);
}
