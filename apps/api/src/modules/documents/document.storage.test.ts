import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { LocalFileStorage } from './document.storage';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'doc-storage-'));
});

afterEach(async () => {
  // Clean up temp directory
  try {
    await fs.rm(tmpDir, { recursive: true });
  } catch {
    // ignore if already deleted
  }
});

test('put then get round-trips the exact bytes', async () => {
  const storage = new LocalFileStorage(tmpDir);
  const key = await storage.put(Buffer.from('hello world'));
  expect(await storage.get(key)).toEqual(Buffer.from('hello world'));
});

test('delete removes the file so a later get rejects', async () => {
  const storage = new LocalFileStorage(tmpDir);
  const key = await storage.put(Buffer.from('x'));
  await storage.delete(key);
  await expect(storage.get(key)).rejects.toThrow();
});

test('rejects a storage key containing path-traversal segments', async () => {
  const storage = new LocalFileStorage(tmpDir);
  await expect(storage.get('../../etc/passwd')).rejects.toThrow('invalid storage key');
});

test('wraps fs errors in a clear, consistent error on get', async () => {
  const storage = new LocalFileStorage(tmpDir);
  // Use a syntactically valid key (UUID format) that doesn't exist in storage
  const nonexistentKey = '00000000-0000-0000-0000-000000000000.bin';
  const error = await storage.get(nonexistentKey).catch((e) => e);
  expect(error.message).toBe('document not found');
  // Verify the error does NOT contain the filesystem path
  expect(error.message).not.toMatch(/\/tmp/);
  expect(error.message).not.toMatch(/ENOENT/);
});

test('wraps fs errors in a clear, consistent error on delete', async () => {
  const storage = new LocalFileStorage(tmpDir);
  // Use a syntactically valid key that doesn't exist in storage
  const nonexistentKey = '00000000-0000-0000-0000-000000000001.bin';
  const error = await storage.delete(nonexistentKey).catch((e) => e);
  expect(error.message).toBe('document not found');
  // Verify the error does NOT contain the filesystem path
  expect(error.message).not.toMatch(/\/tmp/);
  expect(error.message).not.toMatch(/ENOENT/);
});
