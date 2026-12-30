export const publicationImageLimits = {
  original: 20 * 1024 * 1024,
  optimized: 500 * 1024,
  pixels: 40_000_000,
  dimension: 12_000,
  uploadSide: 1920,
  thumbnailSide: 1080,
  thumbnailTarget: 250 * 1024,
  count: 10,
} as const;

export const publicationChannels = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  google_business: 'Perfil da Empresa no Google',
  youtube_shorts: 'YouTube Shorts',
  x: 'X / Twitter',
  other: 'Outra rede',
} as const;

export type PublicationChannel = keyof typeof publicationChannels;

export function channelLabels(channels: unknown, platform?: string) {
  if (typeof channels === 'string') {
    try { channels = JSON.parse(channels); } catch { channels = null; }
  }
  const keys = Array.isArray(channels) && channels.length ? channels : [platform];
  return [...new Set(keys)].flatMap(key => typeof key === 'string' && Object.hasOwn(publicationChannels, key)
    ? [publicationChannels[key as PublicationChannel]] : []);
}

export type PublicationCreative = {
  url: string;
  originalUrl?: string;
  name?: string;
  originalBytes?: number;
  bytes?: number;
  width?: number;
  height?: number;
  source: 'upload' | 'external_url';
};

export type PreparedPublicationCreative = PublicationCreative & { draftId: string };
export type PublicationCreativeInput = { draftId: string } | { previousIndex: number } | { url: string };

type ReviewContent = {
  clientId?: string | null; companyName?: string | null; caption: string; scheduledDate: string;
  postType?: string; platform?: string; channels?: unknown; images?: unknown; imageUrl?: string | null;
};
type AssetRef = { position: number; assetHash: string };

// A referência estável de uma peça armazenada é o conteúdo, não o nome, rascunho ou URL de origem.
export function changedPublicationContent(before: ReviewContent, after: ReviewContent,
  previousAssets: AssetRef[] = [], nextAssets: AssetRef[] = []) {
  function submitted(row: ReviewContent, assets: AssetRef[]) {
    let channels = row.channels;
    if (typeof channels === 'string') {
      try { channels = JSON.parse(channels); } catch { channels = null; }
    }
    const platform = row.platform || 'instagram';
    return JSON.stringify([
      row.clientId, row.companyName || '', row.caption, row.scheduledDate, row.postType || 'single_image',
      platform, Array.isArray(channels) && channels.length ? channels : [platform],
      publicationSources({ images: row.images, imageUrl: row.imageUrl || null }).map((url, position) => {
        const asset = assets.find(item => item.position === position);
        return asset ? ['asset', asset.assetHash] : ['url', url];
      }),
    ]);
  }
  return submitted(before, previousAssets) !== submitted(after, nextAssets);
}

export const imageDataPattern = /^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i;

export function isPublicationVideo(value: string) {
  return /^https:\/\/[^?#]+\.(mp4|webm)(?:[?#]|$)/i.test(value);
}

export function browserPublicationUrl(value: unknown) {
  if (typeof value !== 'string') return '';
  if (imageDataPattern.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed legacy media. */ }
  return '';
}

export function publicationOriginalUrl(value: string) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed legacy media. */ }
  return '';
}

export function publicationSources(row: { imageUrl: string | null; images: unknown }): string[] {
  let images: unknown = row.images;
  if (typeof images === 'string') {
    try { images = JSON.parse(images); } catch { images = null; }
  }
  return Array.isArray(images) && images.length
    ? images.map(value => typeof value === 'string' ? value : '')
    : row.imageUrl ? [row.imageUrl] : [];
}

export function publicationImageFormat(bytes: Uint8Array) {
  if (bytes.length < 12) return null;
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if ([82, 73, 70, 70].every((byte, i) => bytes[i] === byte)
    && [87, 69, 66, 80].every((byte, i) => bytes[i + 8] === byte)) return 'webp';
  return null;
}

export function isAnimatedPublicationImage(bytes: Uint8Array, format: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (format === 'webp') return bytes.length >= 21 && view.getUint32(12) === 0x56503858 && (bytes[20] & 2) !== 0;
  if (format !== 'png') return false;
  for (let offset = 8; offset + 12 <= bytes.length; offset += view.getUint32(offset) + 12) {
    if (view.getUint32(offset + 4) === 0x6163544c) return true;
  }
  return false;
}

export function publicationCompressionPlan(maxSide: number, minimumSide: number, initialQuality: number) {
  const plan: { side: number; quality: number }[] = [];
  for (let side = maxSide; ; side = Math.max(minimumSide, Math.floor(side * 0.84))) {
    for (let quality = initialQuality; quality >= 70; quality -= 5) plan.push({ side, quality });
    if (side <= minimumSide) return plan;
  }
}
