import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export interface FileStorage {
  put(buffer: Buffer): Promise<string>;
  get(storageKey: string): Promise<Buffer>;
  delete(storageKey: string): Promise<void>;
}

export class LocalFileStorage implements FileStorage {
  private baseDir: string;
  private initialized: boolean = false;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }

  /**
   * Validates that a storage key doesn't contain path-traversal segments.
   * Throws if the key contains `/`, `\`, or `..`.
   */
  private validateStorageKey(storageKey: string): void {
    if (storageKey.includes('/') || storageKey.includes('\\') || storageKey.includes('..')) {
      throw new Error('invalid storage key');
    }
  }

  /**
   * Ensures the base directory exists before first use.
   */
  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await fs.mkdir(this.baseDir, { recursive: true });
      this.initialized = true;
    }
  }

  async put(buffer: Buffer): Promise<string> {
    await this.ensureInitialized();
    const storageKey = `${randomUUID()}.bin`;
    const filePath = path.join(this.baseDir, storageKey);
    await fs.writeFile(filePath, buffer);
    return storageKey;
  }

  async get(storageKey: string): Promise<Buffer> {
    this.validateStorageKey(storageKey);
    await this.ensureInitialized();
    const filePath = path.join(this.baseDir, storageKey);
    try {
      return await fs.readFile(filePath);
    } catch (error) {
      throw new Error('document not found', { cause: error });
    }
  }

  async delete(storageKey: string): Promise<void> {
    this.validateStorageKey(storageKey);
    await this.ensureInitialized();
    const filePath = path.join(this.baseDir, storageKey);
    try {
      await fs.unlink(filePath);
    } catch (error) {
      throw new Error('document not found', { cause: error });
    }
  }
}
