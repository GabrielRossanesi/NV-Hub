import { createHash } from 'node:crypto';

export const clientPortalDays = 30;
export const sharedPublicationStatuses = ['pending_approval', 'approved', 'changes_requested', 'published', 'posted'];
export const portalMonthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function portalHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function portalImage(value: unknown) {
  if (typeof value !== 'string' || !value) return null;
  if (/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.toString();
  } catch { /* The portal skips unusable image URLs. */ }
  return null;
}

export function publicationPortalImage(row: { imageUrl: string | null; images: unknown }) {
  return (Array.isArray(row.images) ? row.images.map(portalImage).find(Boolean) : null) || portalImage(row.imageUrl);
}
