import sharp from 'sharp';
export async function normalizeProfilePhoto(value: string) {
  if (typeof value !== 'string' || value.length > 350000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Selecione JPG, PNG ou WebP de até 256 KB.');
  const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
  if (bytes.length > 262144) throw new Error('A foto deve ter até 256 KB.');
  try {
    // Decode fully, cap pixel count, discard metadata and save one normalized raster.
    const photo = await sharp(bytes, { limitInputPixels: 16000000, animated: false }).rotate().resize(256, 256, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    return `data:image/webp;base64,${photo.toString('base64')}`;
  } catch { throw new Error('O arquivo não contém uma foto válida.'); }
}
