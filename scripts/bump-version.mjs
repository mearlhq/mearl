import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { workspacePackageManifests } from './workspace-packages.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
export async function workspaceManifests(directory = root) {
  return [join(directory, 'package.json'), ...workspacePackageManifests(directory)];
}

export function assertCommittedReleaseVersion(version) {
  if (/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.0$/.test(version)) return;
  if (/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.[1-9]\d*$/.test(version)) {
    throw new Error(`Patch versions (${version}) are generated automatically during Publish; do not run pnpm bump or commit a patch version. Dispatch publish.yml with channel=patch instead.`);
  }
  if (/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Beta versions (${version}) are generated automatically during Publish; do not run pnpm bump or commit a beta version. Dispatch publish.yml with channel=beta instead.`);
  }
  throw new Error('Use an explicit stable major/minor release version (X.Y.0), for example 3.12.0');
}

export async function bumpVersion(version, directory = root, { allowGenerated = true } = {}) {
  if (!allowGenerated) assertCommittedReleaseVersion(version);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/.test(version)) {
    throw new Error('Use an explicit release version, for example 3.0.0-beta.0');
  }
  const updates = new Map();
  for (const path of await workspaceManifests(directory)) {
    const value = JSON.parse(await readFile(path, 'utf8'));
    value.version = version;
    updates.set(path, JSON.stringify(value, null, 2) + '\n');
  }
  const catalog = [];
  async function skills(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.name === '__tests__') continue;
      const file = join(path, entry.name);
      if (entry.isDirectory()) await skills(file);
      else if (entry.name === 'SKILL.md') {
        const content = await readFile(file, 'utf8');
        const next = content.replace(/^(---\r?\n)([\s\S]*?)(\r?\n---)/, (all, open, fields, close) => {
          if (!/^version:/m.test(fields)) throw new Error('Skill has no top-level version: ' + file);
          return open + fields.replace(/^version:.*$/m, `version: "${version}"`) + close;
        });
        if (next === content && !content.includes(`version: "${version}"`)) throw new Error('Skill has no frontmatter: ' + file);
        updates.set(file, next);
        if (dirname(path) === join(directory, 'skills')) catalog.push(basename(path));
      }
    }
  }
  await skills(join(directory, 'skills'));
  updates.set(join(directory, 'skills/catalog.json'), JSON.stringify(catalog.sort(), null, 2) + '\n');
  const serverPath = join(directory, 'packages/mcp-server/server.json');
  const server = JSON.parse(await readFile(serverPath, 'utf8'));
  server.version = version;
  for (const entry of server.packages) entry.version = version;
  updates.set(serverPath, JSON.stringify(server, null, 2) + '\n');
  for (const [path, content] of updates) await writeFile(path, content);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positionals } = parseArgs({ allowPositionals: true });
  await bumpVersion(positionals[0] ?? '', root, { allowGenerated: false });
}
