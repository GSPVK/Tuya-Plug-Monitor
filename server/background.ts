import fs from 'node:fs';
import path from 'node:path';

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

const EXT_FOR_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
};

export interface ResolvedBackground {
  filename: string;
  filePath: string;
  mtimeMs: number;
  mimeType: string;
  source: 'uploaded' | 'root';
}

export interface BackgroundLists {
  uploaded: string[];
  root: string[];
  all: string[];
}

export function getUploadDir(rootDir = process.cwd()): string {
  return path.resolve(rootDir, 'data', 'backgrounds');
}

export function isValidImageFilename(filename: string): boolean {
  if (!filename || filename.startsWith('.')) return false;
  if (path.basename(filename) !== filename) return false;
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) return false;
  const ext = path.extname(filename).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

export function detectImageMimeFromBuffer(buf: Buffer): string | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a or GIF89a
  const header6 = buf.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // AVIF / ISO BMFF ftyp box
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }

  return null;
}

export function sanitizeUploadFilename(originalName: string, detectedMime: string): string {
  const baseRaw = path.basename(originalName || 'background');
  const parsed = path.parse(baseRaw);
  const safeStem = parsed.name
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 60);

  const rawExt = parsed.ext.toLowerCase();
  const preferredExt = EXT_FOR_MIME[detectedMime] || '.jpg';
  const finalExt =
    rawExt === '.jpeg' && detectedMime === 'image/jpeg'
      ? '.jpg'
      : IMAGE_EXTENSIONS.has(rawExt) && MIME_TYPES[rawExt] === detectedMime
        ? rawExt
        : preferredExt;

  const stem = safeStem || `bg-${Date.now()}`;
  return `${stem}${finalExt}`;
}

function listImagesInDirSync(dirPath: string): string[] {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && isValidImageFilename(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export function listAvailableBackgroundsSync(rootDir = process.cwd()): BackgroundLists {
  const uploaded = listImagesInDirSync(getUploadDir(rootDir));
  const root = listImagesInDirSync(rootDir);
  const seen = new Set<string>(uploaded);
  const all = [...uploaded];
  for (const file of root) {
    if (!seen.has(file)) {
      seen.add(file);
      all.push(file);
    }
  }
  return { uploaded, root, all };
}

export function listRootBackgroundImagesSync(rootDir = process.cwd()): string[] {
  return listAvailableBackgroundsSync(rootDir).all;
}

function tryResolveFile(
  dirPath: string,
  filename: string,
  source: 'uploaded' | 'root'
): ResolvedBackground | null {
  if (!isValidImageFilename(filename)) return null;
  const resolvedDir = path.resolve(dirPath);
  const filePath = path.resolve(resolvedDir, filename);
  if (!filePath.startsWith(resolvedDir + path.sep)) return null;

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const ext = path.extname(filename).toLowerCase();
    return {
      filename,
      filePath,
      mtimeMs: stat.mtimeMs,
      mimeType: MIME_TYPES[ext] || 'application/octet-stream',
      source,
    };
  } catch {
    return null;
  }
}

export function resolveBackgroundImageSync(
  setting: string | undefined,
  rootDir = process.cwd()
): ResolvedBackground | null {
  const mode = (setting || 'none').trim();
  if (!mode || mode === 'none' || mode === 'auto') return null;
  if (!isValidImageFilename(mode)) return null;

  const { uploaded, root } = listAvailableBackgroundsSync(rootDir);
  const uploadDir = getUploadDir(rootDir);

  if (uploaded.includes(mode)) {
    return tryResolveFile(uploadDir, mode, 'uploaded');
  }
  if (root.includes(mode)) {
    return tryResolveFile(rootDir, mode, 'root');
  }
  return null;
}

export async function saveUploadedBackground(
  rawFilename: string,
  data: Buffer,
  rootDir = process.cwd()
): Promise<{ ok: true; filename: string } | { ok: false; error: string }> {
  if (!Buffer.isBuffer(data) || data.length === 0) {
    return { ok: false, error: 'Empty image payload' };
  }
  if (data.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'Image exceeds 15 MB limit' };
  }

  const mime = detectImageMimeFromBuffer(data);
  if (!mime) {
    return { ok: false, error: 'Unsupported or corrupted image file' };
  }

  const filename = sanitizeUploadFilename(rawFilename, mime);
  const uploadDir = getUploadDir(rootDir);
  await fs.promises.mkdir(uploadDir, { recursive: true });

  const targetPath = path.resolve(uploadDir, filename);
  if (!targetPath.startsWith(uploadDir + path.sep)) {
    return { ok: false, error: 'Invalid target filename' };
  }

  await fs.promises.writeFile(targetPath, data);
  return { ok: true, filename };
}

export async function deleteUploadedBackground(
  filename: string,
  rootDir = process.cwd()
): Promise<boolean> {
  if (!isValidImageFilename(filename)) return false;
  const uploadDir = getUploadDir(rootDir);
  const targetPath = path.resolve(uploadDir, filename);
  if (!targetPath.startsWith(uploadDir + path.sep)) return false;

  try {
    const stat = await fs.promises.stat(targetPath);
    if (!stat.isFile()) return false;
    await fs.promises.unlink(targetPath);
    return true;
  } catch {
    return false;
  }
}
