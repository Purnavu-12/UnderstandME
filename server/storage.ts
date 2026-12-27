import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type StorageSubdir = 'uploads' | 'assets';

const VALID_SUBDIRS = new Set<string>(['uploads', 'assets']);
const SAFE_STORAGE_KEY_RE =
  /^(uploads|assets)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(txt|md|pdf|epub|png|jpg|jpeg|webp)$/i;
const SAFE_FILENAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(txt|md|pdf|epub|png|jpg|jpeg|webp)$/i;

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageError';
  }
}

export interface StorageService {
  readonly dataDir: string;
  ensureStorageReady(): void;
  isStorageReady(): boolean;
  resolveSafePath(relativePath: string): string;
  writeFileAtomic(subdir: StorageSubdir, filename: string, buffer: Buffer): string;
  readFileStream(relativePath: string): fs.ReadStream;
  deleteFileIfExists(relativePath: string): boolean;
  exists(relativePath: string): boolean;
}

export function createStorage(dataDir: string): StorageService {
  const rootDir = path.resolve(dataDir);
  const uploadsDir = path.join(rootDir, 'uploads');
  const assetsDir = path.join(rootDir, 'assets');

  function ensureStorageReady(): void {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.accessSync(uploadsDir, fs.constants.R_OK | fs.constants.W_OK);
    fs.accessSync(assetsDir, fs.constants.R_OK | fs.constants.W_OK);
  }

  function isStorageReady(): boolean {
    try {
      fs.accessSync(uploadsDir, fs.constants.R_OK | fs.constants.W_OK);
      fs.accessSync(assetsDir, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  function resolveSafePath(relativePath: string): string {
    if (
      typeof relativePath !== 'string' ||
      relativePath.includes('\0') ||
      relativePath.includes('\\') ||
      !SAFE_STORAGE_KEY_RE.test(relativePath)
    ) {
      throw new StorageError('Invalid storage key.');
    }

    const resolved = path.resolve(rootDir, relativePath);
    const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new StorageError('Storage path escapes data directory.');
    }
    return resolved;
  }

  function writeFileAtomic(subdir: StorageSubdir, filename: string, buffer: Buffer): string {
    if (!VALID_SUBDIRS.has(subdir)) {
      throw new StorageError('Invalid storage subdirectory.');
    }
    if (!SAFE_FILENAME_RE.test(filename)) {
      throw new StorageError('Storage filename must be a UUID with an allowed extension.');
    }

    ensureStorageReady();
    const relativePath = `${subdir}/${filename.toLowerCase()}`;
    const targetPath = resolveSafePath(relativePath);
    const dir = path.dirname(targetPath);
    const tempPath = path.join(dir, `.tmp-${crypto.randomUUID()}`);

    let fd: number | null = null;
    try {
      fd = fs.openSync(tempPath, 'wx');
      fs.writeFileSync(fd, buffer);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tempPath, targetPath);
      return relativePath;
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close failure during cleanup
        }
      }
      try {
        if (fs.existsSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch {
        // ignore temp cleanup failure
      }
      throw err;
    }
  }

  function readFileStream(relativePath: string): fs.ReadStream {
    const absPath = resolveSafePath(relativePath);
    if (!fs.existsSync(absPath)) {
      throw new StorageError('Stored file not found.');
    }
    return fs.createReadStream(absPath);
  }

  function deleteFileIfExists(relativePath: string): boolean {
    const absPath = resolveSafePath(relativePath);
    try {
      fs.unlinkSync(absPath);
      return true;
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        return false;
      }
      throw err;
    }
  }

  function exists(relativePath: string): boolean {
    const absPath = resolveSafePath(relativePath);
    return fs.existsSync(absPath);
  }

  return {
    dataDir: rootDir,
    ensureStorageReady,
    isStorageReady,
    resolveSafePath,
    writeFileAtomic,
    readFileStream,
    deleteFileIfExists,
    exists,
  };
}
