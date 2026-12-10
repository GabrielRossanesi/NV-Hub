import { isAnimatedPublicationImage, publicationCompressionPlan, publicationImageFormat, publicationImageLimits as limits } from './publication-media';

export function inspectPublicationSource(bytes: Uint8Array) {
  const format = publicationImageFormat(bytes);
  if (!format) throw new Error('Escolha uma imagem PNG, JPG ou WebP válida.');
  if (isAnimatedPublicationImage(bytes, format)) throw new Error('Envie uma imagem estática em PNG, JPG ou WebP.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  if (format === 'png' && bytes.length >= 24 && view.getUint32(12) === 0x49484452) {
    width = view.getUint32(16);
    height = view.getUint32(20);
  }
  if (format === 'jpeg') {
    for (let offset = 2; offset + 9 <= bytes.length;) {
      if (bytes[offset] !== 255 || bytes[offset + 1] === 218) break;
      const marker = bytes[offset + 1];
      if (marker === 255) { offset += 1; continue; }
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        height = view.getUint16(offset + 5);
        width = view.getUint16(offset + 7);
        break;
      }
      const size = view.getUint16(offset + 2);
      if (size < 2) break;
      offset += size + 2;
    }
  }
  if (format === 'webp' && bytes.length >= 30) {
    const chunk = view.getUint32(12);
    if (chunk === 0x56503858) {
      width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    } else if (chunk === 0x5650384c && bytes[20] === 47) {
      const size = view.getUint32(21, true);
      width = 1 + (size & 0x3fff);
      height = 1 + ((size >>> 14) & 0x3fff);
    } else if (chunk === 0x56503820 && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    }
  }
  if (!width || !height) throw new Error('Escolha uma imagem PNG, JPG ou WebP válida.');
  if (width * height > limits.pixels || Math.max(width, height) > limits.dimension) {
    throw new Error('A imagem excede o limite de dimensões. Use um arquivo de até 40 megapixels.');
  }
}

export async function optimizePublicationInBrowser(file: File) {
  if (!file.size || file.size > limits.original) throw new Error('Selecione um arquivo de até 20 MB.');
  inspectPublicationSource(new Uint8Array(await file.arrayBuffer()));
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('A imagem está corrompida ou não pôde ser aberta.');
  });
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  try {
    const context = canvas.getContext('2d');
    if (!context || !('drawImage' in context)) throw new Error('Este navegador não conseguiu preparar a imagem.');
    const maxSide = Math.min(Math.max(image.width, image.height), limits.uploadSide);
    for (const { side, quality } of publicationCompressionPlan(maxSide, Math.min(maxSide, 960), 85)) {
      const scale = side / Math.max(image.width, image.height);
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.clearRect(0, 0, width, height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
      const blob = 'convertToBlob' in canvas
        ? await canvas.convertToBlob({ type: 'image/webp', quality: quality / 100 })
        : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality / 100));
      if (!blob || blob.type !== 'image/webp') throw new Error('Este navegador não oferece conversão para WebP.');
      if (blob.size <= limits.optimized) {
        const name = (file.name.replace(/\.[^.]+$/, '') || 'criativo') + '.webp';
        return { file: new File([blob], name, { type: 'image/webp' }), width, height };
      }
    }
    throw new Error('Não foi possível chegar a 500 KB com qualidade adequada. Escolha outro criativo.');
  } finally {
    image.close();
    canvas.width = 1;
    canvas.height = 1;
  }
}
