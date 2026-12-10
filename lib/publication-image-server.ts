import sharp from 'sharp';
import { isAnimatedPublicationImage, publicationCompressionPlan, publicationImageFormat, publicationImageLimits as limits } from './publication-media';

const inputOptions = { failOn: 'warning', limitInputPixels: limits.pixels } as const;

export async function validatePublicationImage(content: Uint8Array, optimized = false) {
  if (!content.length || content.length > (optimized ? limits.optimized : limits.original)) {
    throw new Error(optimized ? 'A imagem otimizada deve ter até 500 KB.' : 'A imagem original deve ter até 20 MB.');
  }
  const format = publicationImageFormat(content);
  if (!format || (optimized && format !== 'webp')) throw new Error('Escolha uma imagem PNG, JPG ou WebP válida.');
  if (isAnimatedPublicationImage(content, format)) throw new Error('Envie uma imagem estática em PNG, JPG ou WebP.');
  if (format === 'webp' && new DataView(content.buffer, content.byteOffset, content.byteLength).getUint32(4, true) + 8 !== content.byteLength) {
    throw new Error('O arquivo WebP está corrompido.');
  }
  const metadata = await sharp(content, inputOptions).metadata().catch(() => null);
  const maxSide = optimized ? limits.uploadSide : limits.dimension;
  if (!metadata || metadata.format !== format || !metadata.width || !metadata.height
    || Math.max(metadata.width, metadata.height) > maxSide || (metadata.pages ?? 1) > 1) {
    throw new Error('A imagem está corrompida, é animada ou excede as dimensões aceitas.');
  }
  return metadata;
}

export async function verifyOptimizedPublicationImage(content: Uint8Array) {
  const metadata = await validatePublicationImage(content, true);
  // Decode the full image to validate the payload. Strip any ancillary chunks
  // from direct callers without recompressing normal browser encodes.
  if (metadata.exif || metadata.icc || metadata.xmp || metadata.iptc || metadata.comments?.length) {
    return encodePublicationImage(content, false);
  }
  await sharp(content, inputOptions).raw().toBuffer().catch(() => {
    throw new Error('A imagem WebP está corrompida. Selecione o arquivo novamente.');
  });
  return { content, width: metadata.width!, height: metadata.height! };
}

export async function encodePublicationImage(content: Uint8Array, thumbnail = true) {
  const deadline = Date.now() + 18_000;
  const metadata = await validatePublicationImage(content);
  const side = Math.min(thumbnail ? limits.thumbnailSide : limits.uploadSide, Math.max(metadata.width!, metadata.height!));
  const plan = publicationCompressionPlan(side, Math.min(side, thumbnail ? 720 : 960), thumbnail ? 80 : 85);
  for (const step of plan) {
    if (Date.now() > deadline) throw new Error('A imagem levou muito tempo para ser preparada. Escolha um arquivo menor.');
    const { data, info } = await sharp(content, inputOptions).autoOrient()
      .resize({ width: step.side, height: step.side, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: step.quality, effort: 3, smartSubsample: true })
      .timeout({ seconds: 5 })
      .toBuffer({ resolveWithObject: true }).catch(() => {
        throw new Error('A imagem está corrompida ou não pôde ser processada.');
      });
    if (data.length > limits.optimized) continue;
    if (!thumbnail || data.length <= limits.thumbnailTarget || step.quality === 70) {
      return { content: data, width: info.width, height: info.height };
    }
  }
  throw new Error('Não foi possível chegar a 500 KB com qualidade adequada. Escolha outro criativo.');
}
