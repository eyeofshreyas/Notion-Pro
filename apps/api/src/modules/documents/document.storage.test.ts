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
