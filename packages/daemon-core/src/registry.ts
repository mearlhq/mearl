import fs, {
  closeSync,
  existsSync,
  linkSync,
  openSync,
  statSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isAlive, isProcessOwnerAlive, processIdentity } from './process.js';

const LOCK_WAIT_MS = 10;
const LOCK_TIMEOUT_MS = 5_000;
const OWNER_WRITE_GRACE_MS = 1_000;
const lockWaitBuffer = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

/** Base shape every daemon record shares; subsystems extend it with their own fields. */
export interface DaemonRecord {
  pid: number;
  startedAt?: string;
  bootId?: string;
  processIdentity?: string;
  [key: string]: unknown;
}

function readLinuxBootFile(file: string): string | undefined {
  if (process.platform !== 'linux') return undefined;
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return undefined;
  }
}

const linuxBootId = readLinuxBootFile('/proc/sys/kernel/random/boot_id');
const linuxBootTime = Number(readLinuxBootFile('/proc/stat')?.match(/^btime (\d+)$/m)?.[1]) * 1000;

export function linuxDaemonOwner(pid: number): Pick<DaemonRecord, 'bootId' | 'processIdentity'> {
  if (process.platform !== 'linux') return {};
  const identity = processIdentity(pid);
  return {
    ...(linuxBootId ? { bootId: linuxBootId } : {}),
    ...(identity ? { processIdentity: identity } : {}),
  };
}

const currentLinuxOwner = linuxDaemonOwner(process.pid);

export function isDaemonRecordAlive(record: DaemonRecord): boolean {
  if (record.bootId && linuxBootId) {
    if (record.bootId !== linuxBootId) return false;
  } else if (record.startedAt && Date.parse(record.startedAt) < linuxBootTime) {
    // Records written by older versions have only a wall-clock start time.
    return false;
  }
  return isProcessOwnerAlive(record);
}

export function ensureDir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

interface RecordLockOwner extends DaemonRecord {
  token: string;
}

function pauseForLock(): void {
  Atomics.wait(lockWaitBuffer, 0, 0, LOCK_WAIT_MS);
}

function readRecordUnlocked<T extends DaemonRecord = DaemonRecord>(file: string): T | null {
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as T;
    return parsed && typeof parsed.pid === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function removeRecordUnlocked(file: string): void {
  rmSync(file, { force: true });
}

function writeRecordUnlocked(file: string, record: DaemonRecord): void {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    throw error;
  }
}

function removeStaleLock(lockDir: string): boolean {
  const ownerFile = join(lockDir, 'owner.json');
  const owner = readRecordUnlocked<RecordLockOwner>(ownerFile);
  try {
    const mtime = statSync(lockDir).mtimeMs;
    if (owner && isDaemonRecordAlive({ startedAt: new Date(mtime).toISOString(), ...owner })) {
      return false;
    }
    if (!owner && Date.now() - mtime < OWNER_WRITE_GRACE_MS) return false;
  } catch {
    return true;
  }

  try {
    rmSync(lockDir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Serialize record ownership changes across processes sharing the registry. */
export function withRecordLock<T>(file: string, operation: () => T): T {
  ensureDir(dirname(file));
  const lockDir = `${file}.registry.lock`;
  const ownerFile = join(lockDir, 'owner.json');
  const token = randomUUID();
  const deadline = Date.now() + LOCK_TIMEOUT_MS;

  while (true) {
    try {
      mkdirSync(lockDir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!removeStaleLock(lockDir)) {
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for registry lock: ${file}`, { cause: error });
        }
        pauseForLock();
      }
      continue;
    }

    let ownerFd: number | null = null;
    try {
      ownerFd = openSync(ownerFile, 'wx', 0o600);
      const owner: RecordLockOwner = { pid: process.pid, token, ...currentLinuxOwner };
      writeFileSync(ownerFd, JSON.stringify(owner));
    } catch (error) {
      if (ownerFd !== null) closeSync(ownerFd);
      ownerFd = null;
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        if (Date.now() >= deadline) {
          throw new Error(`Timed out acquiring registry lock: ${file}`, { cause: error });
        }
        pauseForLock();
        continue;
      }
      throw error;
    } finally {
      if (ownerFd !== null) closeSync(ownerFd);
    }

    try {
      return operation();
    } finally {
      const owner = readRecordUnlocked<RecordLockOwner>(ownerFile);
      if (owner?.token === token) rmSync(lockDir, { recursive: true, force: true });
    }
  }
}

interface UnixSocketIdentity {
  dev: number;
  ino: number;
}

export function readOwnedSocketIdentity(socketPath: string): UnixSocketIdentity | null {
  if (process.platform === 'win32') return null;
  try {
    const stat = fs.lstatSync(socketPath);
    if (!stat.isSocket() || (process.getuid && stat.uid !== process.getuid())) return null;
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

/** Unlink only the socket whose connection was refused, sharing the lock with other recoveries. */
export function removeStaleSocket(socketPath: string, identity: UnixSocketIdentity | null): void {
  if (!identity) return;
  try {
    withRecordLock(socketPath, () => {
      const current = readOwnedSocketIdentity(socketPath);
      if (current?.dev === identity.dev && current.ino === identity.ino) fs.unlinkSync(socketPath);
    });
  } catch {
    // The next bind or connection reports any remaining conflict.
  }
}

/**
 * Atomically write a record: serialise to a temp file then rename over the
 * target, so a concurrent reader never observes a half-written file. Temp file
 * names include a random token so independent writes cannot collide.
 */
export function writeRecord(file: string, record: DaemonRecord): void {
  withRecordLock(file, () => writeRecordUnlocked(file, record));
}

/** Atomically create a record only when the target does not already exist. */
export function claimRecord(file: string, record: DaemonRecord): boolean {
  return withRecordLock(file, () => {
    const candidate = `${file}.${process.pid}.${randomUUID()}.claim`;
    try {
      writeFileSync(candidate, JSON.stringify(record), { mode: 0o600 });
      linkSync(candidate, file);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    } finally {
      rmSync(candidate, { force: true });
    }
  });
}

export function readRecord<T extends DaemonRecord = DaemonRecord>(file: string): T | null {
  return readRecordUnlocked<T>(file);
}

/** Adopt this process's reservation or replace an invalid or inactive record under the same lock. */
export function claimLiveRecord(file: string, record: DaemonRecord): number | undefined {
  return withRecordLock(file, () => {
    const current = readRecordUnlocked(file);
    if (current && current.pid !== record.pid && isDaemonRecordAlive(current)) return current.pid;
    writeRecordUnlocked(file, record);
    return undefined;
  });
}

export function removeRecord(file: string): void {
  try {
    withRecordLock(file, () => removeRecordUnlocked(file));
  } catch {
    // ignore
  }
}

/** Remove a record only while it still belongs to the expected process. */
export function removeRecordIfPid(file: string, pid: number): boolean {
  try {
    return withRecordLock(file, () => {
      const record = readRecordUnlocked(file);
      if (record?.pid !== pid) return false;
      removeRecordUnlocked(file);
      return true;
    });
  } catch {
    return false;
  }
}

/** Replace a record only while it is still owned by the expected process. */
export function writeRecordIfPid(file: string, pid: number, record: DaemonRecord): boolean {
  return withRecordLock(file, () => {
    const current = readRecordUnlocked(file);
    if (current?.pid !== pid) return false;
    writeRecordUnlocked(file, record);
    return true;
  });
}

/** Remove an existing record whose contents are not a valid daemon record. */
export function removeInvalidRecord(file: string): boolean {
  try {
    return withRecordLock(file, () => {
      if (!existsSync(file) || readRecordUnlocked(file)) return false;
      removeRecordUnlocked(file);
      return true;
    });
  } catch {
    return false;
  }
}

/** Prune a record only if the current contents still describe an inactive owner. */
export function removeInactiveRecord(
  file: string,
  isLive: (record: DaemonRecord) => boolean = isDaemonRecordAlive,
): void {
  if (!existsSync(file)) return;
  try {
    withRecordLock(file, () => {
      const current = readRecordUnlocked(file);
      if (!current || !isLive(current)) removeRecordUnlocked(file);
    });
  } catch {
    // The next registry read can retry cleanup.
  }
}

/** Absolute paths of every `*.json` record file in a directory. */
export function listRecordFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter(name => name.endsWith('.json'))
      .map(name => join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Read every record in a directory whose process is still alive, pruning files
 * whose pid is dead (or whose contents are corrupt) as a side effect. This is
 * the canonical way to list a multi-instance subsystem's live records.
 */
export function readLiveRecords<T extends DaemonRecord = DaemonRecord>(
  dir: string,
  isLive: (record: DaemonRecord) => boolean = record => isAlive(record.pid),
): T[] {
  const out: T[] = [];
  for (const file of listRecordFiles(dir)) {
    const rec = readRecord<T>(file);
    if (rec && isLive(rec)) {
      out.push(rec);
    } else {
      removeInactiveRecord(file, isLive);
    }
  }
  return out;
}

export interface PruneStaleRecordsOptions {
  /** Remove inactive records whose mtime is at least this old. */
  maxAgeMs?: number;
  /** Cap total records in the directory by pruning oldest inactive records first. */
  maxEntries?: number;
  /** Determine whether a record is still actively owned and must not be pruned. */
  isLive?: (record: DaemonRecord) => boolean;
  /** File paths to skip (for example, the caller's own active record). */
  exclude?: readonly string[];
  /** Reference timestamp for age checks (defaults to Date.now()). */
  now?: number;
}

/**
 * Prune inactive keyed record files by age (TTL) and/or count cap (oldest mtime first).
 * Live records and excluded paths are never removed.
 */
export function pruneStaleRecords(dir: string, options: PruneStaleRecordsOptions = {}): number {
  const { maxAgeMs, maxEntries } = options;
  if (maxAgeMs === undefined && maxEntries === undefined) return 0;

  const now = options.now ?? Date.now();
  const isLive = options.isLive ?? isDaemonRecordAlive;
  const exclude = new Set(options.exclude ?? []);
  const files = listRecordFiles(dir);
  if (files.length === 0) return 0;

  let removed = 0;
  let kept = 0;
  const candidates: Array<{ file: string; mtimeMs: number }> = [];

  for (const file of files) {
    if (exclude.has(file)) {
      kept++;
      continue;
    }
    let mtimeMs: number;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    if (maxAgeMs !== undefined && now - mtimeMs >= maxAgeMs) {
      const rec = readRecord(file);
      if (!rec || !isLive(rec)) {
        removeInactiveRecord(file, isLive);
        if (!existsSync(file)) {
          removed++;
          continue;
        }
      }
      kept++;
      continue;
    }
    candidates.push({ file, mtimeMs });
  }

  if (maxEntries !== undefined && candidates.length + kept > maxEntries) {
    candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let excess = candidates.length + kept - maxEntries;
    for (const { file } of candidates) {
      if (excess <= 0) break;
      const rec = readRecord(file);
      if (!rec || !isLive(rec)) {
        removeInactiveRecord(file, isLive);
        if (!existsSync(file)) {
          removed++;
          excess--;
        }
      }
    }
  }

  return removed;
}
