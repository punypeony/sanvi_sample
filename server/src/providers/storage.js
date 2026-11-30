import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const uploadsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');

export async function saveImage(buffer, mimeType) {
  let normalized;
  let kind;
  try {
    const image = sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000, sequentialRead: true });
    const metadata = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format)) return null;
    kind = metadata.format === 'jpeg' ? 'jpg' : metadata.format;
    const expectedMime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[kind];
    if (mimeType !== expectedMime) return null;
    normalized = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000, sequentialRead: true })
      .rotate()
      .toFormat(metadata.format)
      .toBuffer();
  } catch {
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
