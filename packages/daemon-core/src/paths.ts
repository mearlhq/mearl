import { accessSync, constants, lstatSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

/** Root directory for all mearl daemon runtime files (configs / logs). */
export const DAEMON_HOME = join(homedir(), '.mearl');

const MAX_RUNTIME_SOCKET_DIR_BYTES = 48;

function isPrivateOwnedDirectory(directory: string, uid: number): boolean {
  try {
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o777) !== 0o700) {
      return false;
    }
    accessSync(directory, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isWritableDirectory(directory: string): boolean {
  try {
    if (!statSync(directory).isDirectory()) return false;
    accessSync(directory, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stable base directory for long-lived Unix domain sockets.
 *
 * Task runners on Linux and macOS often point TMPDIR at an ephemeral per-task
 * directory that is removed on exit while user-scoped daemons stay alive. On
 * Linux, prefer the user's private XDG runtime directory (or /run/user/<uid>);
 * on all Unix systems, prefer /tmp over os.tmpdir(). Cap directory byte length
 * so sun_path stays safely below the kernel 104/108-byte limit.
 */
export function runtimeSocketDir(): string {
  if (process.platform === 'linux') {
    const uid = process.getuid?.();
    if (uid !== undefined) {
      const xdg = process.env.XDG_RUNTIME_DIR?.trim();
      if (
        xdg &&
        isAbsolute(xdg) &&
        Buffer.byteLength(xdg) <= MAX_RUNTIME_SOCKET_DIR_BYTES &&
        isPrivateOwnedDirectory(xdg, uid)
      ) {
        return xdg;
      }
      const userRuntimeDir = `/run/user/${uid}`;
      if (isPrivateOwnedDirectory(userRuntimeDir, uid)) {
        return userRuntimeDir;
      }
    }
  }
  if (process.platform !== 'win32' && isWritableDirectory('/tmp')) {
    return '/tmp';
  }
  return tmpdir();
}

/** Check whether a recorded Unix domain socket path exists as a socket on disk. */
export function isLiveUnixSocket(socketPath: string): boolean {
  if (typeof socketPath !== 'string' || !socketPath) return false;
  if (process.platform === 'win32') return true;
  try {
    return lstatSync(socketPath).isSocket();
  } catch {
    return false;
  }
}

/**
 * Stable short hash of an arbitrary instance key (e.g. a server URL). Used to
 * derive per-instance file names for multi-instance subsystems. Both the writer
 * (the daemon process) and any reader (another manager) MUST derive the path
 * through these helpers so the two never disagree on where a record lives.
 */
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

/** Directory holding per-instance files for a subsystem, e.g. `connectors`. */
export function keyedDir(subdir: string): string {
  return join(DAEMON_HOME, subdir);
}

/** Per-instance JSON record path: ~/.mearl/<subdir>/<hash>.json */
export function keyedConfigFile(subdir: string, key: string): string {
  return join(keyedDir(subdir), `${hashKey(key)}.json`);
}

/** Per-instance log path: ~/.mearl/<subdir>/<hash>.log */
export function keyedLogFile(subdir: string, key: string): string {
  return join(keyedDir(subdir), `${hashKey(key)}.log`);
}
