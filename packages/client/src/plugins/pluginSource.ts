import { statSync } from 'node:fs';

/** File replacement and same-size writes must both invalidate the cache; detection reads only file metadata. */
export function pluginFileVersion(path: string): string {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`Plugin resource is not a file: ${path}`);
  return `${stat.dev}-${stat.ino}-${stat.mtimeMs}-${stat.ctimeMs}-${stat.size}`;
}
