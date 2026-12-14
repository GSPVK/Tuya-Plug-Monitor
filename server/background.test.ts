import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  deleteUploadedBackground,
  detectImageMimeFromBuffer,
  isValidImageFilename,
  listAvailableBackgroundsSync,
  resolveBackgroundImageSync,
  sanitizeUploadFilename,
  saveUploadedBackground,
} from './background.ts';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

test('detectImageMimeFromBuffer recognizes PNG, JPEG, WebP and rejects non-images', () => {
  assert.equal(detectImageMimeFromBuffer(VALID_PNG), 'image/png');
  assert.equal(
    detectImageMimeFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    'image/jpeg'
  );
  assert.equal(
    detectImageMimeFromBuffer(Buffer.from('RIFF1234WEBP', 'ascii')),
    'image/webp'
  );
  assert.equal(detectImageMimeFromBuffer(Buffer.from('<script>alert(1)</script>')), null);
});

test('isValidImageFilename and sanitizeUploadFilename prevent traversal and normalize names', () => {
  assert.equal(isValidImageFilename('../secret.png'), false);
  assert.equal(isValidImageFilename('.hidden.png'), false);
  assert.equal(isValidImageFilename('script.js'), false);
  assert.equal(isValidImageFilename('wallpaper.jpg'), true);

  assert.equal(sanitizeUploadFilename('../../Мои обои (1).jpg', 'image/png'), '1.png');
  assert.equal(sanitizeUploadFilename('room-view.png', 'image/png'), 'room-view.png');
});

test('saveUploadedBackground, resolveBackgroundImageSync, and deleteUploadedBackground work safely in temp root', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tuya-bg-test-'));
  try {
    await fs.writeFile(path.join(tmpRoot, 'background.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]));

    const bad = await saveUploadedBackground('bad.png', Buffer.from('not-an-image'), tmpRoot);
    assert.equal(bad.ok, false);

    const saved = await saveUploadedBackground('custom wall.png', VALID_PNG, tmpRoot);
    assert.equal(saved.ok, true);
    if (!saved.ok) throw new Error('expected save ok');
    assert.equal(saved.filename, 'custom-wall.png');

    const lists = listAvailableBackgroundsSync(tmpRoot);
    assert.deepEqual(lists.uploaded, ['custom-wall.png']);
    assert.deepEqual(lists.root, ['background.jpg']);
    assert.deepEqual(lists.all, ['custom-wall.png', 'background.jpg']);

    assert.equal(resolveBackgroundImageSync('auto', tmpRoot), null);
    assert.equal(resolveBackgroundImageSync('none', tmpRoot), null);
    assert.equal(resolveBackgroundImageSync(undefined, tmpRoot), null);

    const resolvedUploaded = resolveBackgroundImageSync('custom-wall.png', tmpRoot);
    assert.equal(resolvedUploaded?.filename, 'custom-wall.png');
    assert.equal(resolvedUploaded?.source, 'uploaded');

    const resolvedRoot = resolveBackgroundImageSync('background.jpg', tmpRoot);
    assert.equal(resolvedRoot?.source, 'root');

    // Never allow deleting root files through uploaded delete
    assert.equal(await deleteUploadedBackground('background.jpg', tmpRoot), false);
    assert.equal(await deleteUploadedBackground('custom-wall.png', tmpRoot), true);

    assert.equal(resolveBackgroundImageSync('custom-wall.png', tmpRoot), null);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});
