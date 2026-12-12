import { globSync } from 'node:fs';
import { join } from 'node:path';

// The release archive and local linking both need to work before dependencies are installed.
export function workspacePackageManifests(root) {
  const manifests = globSync([
    'packages/*/package.json',
    'packages/cloud/*/package.json',
    'plugins/*/package.json',
    'website/package.json',
  ], { cwd: root });
  return manifests.sort().map(file => join(root, file));
}
