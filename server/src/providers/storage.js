import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const uploadsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');
const MAX_IMAGE_PIXELS = 25_000_000;
const IMAGE_PROCESSING_TIMEOUT_SECONDS = 5;

export class ImageDimensionsError extends Error {
  constructor() {
    super('Image dimensions exceed the 25 megapixel limit.');
    this.name = 'ImageDimensionsError';
  }
}

export async function saveImage(buffer, mimeType) {
  let normalized;
  let kind;
  try {
    const image = sharp(buffer, { failOn: 'error', limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true })
      .timeout({ seconds: IMAGE_PROCESSING_TIMEOUT_SECONDS });
    const metadata = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format)) return null;
    if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
      throw new ImageDimensionsError();
    }
    kind = metadata.format === 'jpeg' ? 'jpg' : metadata.format;
    const expectedMime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[kind];
    if (mimeType !== expectedMime) return null;
    normalized = await sharp(buffer, { failOn: 'error', limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true })
      .timeout({ seconds: IMAGE_PROCESSING_TIMEOUT_SECONDS })
      .rotate()
      .toFormat(metadata.format)
      .toBuffer();
  } catch (error) {
    if (error instanceof ImageDimensionsError) throw error;
    if (/exceeds pixel limit/i.test(error?.message ?? '')) throw new ImageDimensionsError();
    return null;
  }
  await fs.mkdir(uploadsDir, { recursive: true });
  const filename = `${randomBytes(16).toString('hex')}.${kind}`;
  await fs.writeFile(path.join(uploadsDir, filename), normalized);
  return { filename, src: `/api/uploads/${filename}` };
}

export async function removeImage(src) {
  if (!src?.startsWith('/api/uploads/')) return;
  const filename = path.basename(src);
  if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(filename)) return;
  await fs.unlink(path.join(uploadsDir, filename)).catch(() => {});
}

export { uploadsDir };
