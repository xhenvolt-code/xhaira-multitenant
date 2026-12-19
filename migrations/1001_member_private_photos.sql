-- Store private member profile photos in the organization's Cloudinary account.
-- The original member photo_url column remains available for legacy URLs.
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS photo_public_id TEXT,
  ADD COLUMN IF NOT EXISTS photo_cloudinary_account VARCHAR(160),
  ADD COLUMN IF NOT EXISTS photo_format VARCHAR(8),
  ADD COLUMN IF NOT EXISTS photo_uploaded_at TIMESTAMPTZ;

ALTER TABLE public.members
  DROP CONSTRAINT IF EXISTS members_private_photo_metadata_check;

ALTER TABLE public.members
  ADD CONSTRAINT members_private_photo_metadata_check
  CHECK (
    (photo_public_id IS NULL AND photo_cloudinary_account IS NULL AND photo_format IS NULL AND photo_uploaded_at IS NULL)
    OR
    (photo_public_id IS NOT NULL AND photo_cloudinary_account IS NOT NULL AND photo_format IS NOT NULL AND photo_format IN ('jpg', 'png', 'webp') AND photo_uploaded_at IS NOT NULL)
  );

