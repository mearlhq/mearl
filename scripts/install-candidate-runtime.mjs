import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { workspaceManifests } from './bump-version.mjs';

const { values } = parseArgs({
  options: {
    prefix: { type: 'string' },
    tarballs: { type: 'string' },
    version: { type: 'string' },
  },
});

assert.ok(values.prefix, 'Pass --prefix <target-directory>');
const prefix = resolve(values.prefix);
await mkdir(prefix, { recursive: true });

const manifests = new Map();
for (const manifestPath of await workspaceManifests()) {
  const pkg = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!pkg.private) {
    manifests.set(pkg.name, {
      version: values.version || pkg.version,
      dependencies: pkg.dependencies ?? {},
      directory: dirname(manifestPath),
    });
  }
}

const tempPackDir = values.tarballs ? undefined : await mkdtemp(join(tmpdir(), 'mearl-pack-'));
const tarballDir = values.tarballs ? resolve(values.tarballs) : tempPackDir;

function packWorkspacePackage(pkgDir, destDir) {
  try {
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', '& pnpm pack --pack-destination $env:MEARL_PACK_DEST; exit $LASTEXITCODE'],
        {
          cwd: pkgDir,
          env: { ...process.env, MEARL_PACK_DEST: destDir },
          encoding: 'utf8',
          stdio: 'pipe',
        },
      );
      return;
    }
    execFileSync('pnpm', ['pack', '--pack-destination', destDir], {
      cwd: pkgDir,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (error) {
    if (error.stdout) console.error(error.stdout);
    if (error.stderr) console.error(error.stderr);
    throw error;
  }
}

function runNpmInstall(args) {
  if (process.platform === 'win32') {
    const npmCli = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    if (existsSync(npmCli)) {
      execFileSync(process.execPath, [npmCli, ...args], {
        stdio: 'inherit',
        timeout: 180_000,
      });
      return;
    }
  }
  execFileSync('npm', args, {
    stdio: 'inherit',
    timeout: 180_000,
  });
}

try {
  const seen = new Set();
  const archives = [];

  function collect(name) {
    if (seen.has(name)) return;
    seen.add(name);
    const pkg = manifests.get(name);
    assert.ok(pkg, `Missing workspace package: ${name}`);
    const archive = join(tarballDir, `${name.slice(1).replace('/', '-')}-${pkg.version}.tgz`);
    if (!values.tarballs) {
      packWorkspacePackage(pkg.directory, tarballDir);
    }
    assert.ok(existsSync(archive), `Missing candidate archive: ${archive}`);
    archives.push(archive);
    for (const [dep, spec] of Object.entries(pkg.dependencies)) {
      if (String(spec).startsWith('workspace:')) collect(dep);
    }
  }

  for (const rootPkg of ['@mearl/setup', '@mearl/native-host', '@mearl/client']) {
    collect(rootPkg);
  }

  runNpmInstall([
    'install',
    '--prefix',
    prefix,
    '--ignore-scripts=false',
    '--foreground-scripts',
    '--no-audit',
    '--no-fund',
    '--registry=https://registry.npmjs.org',
    '--@mearl:registry=https://registry.npmjs.org',
    ...archives,
  ]);
  console.log(`Installed ${archives.length} candidate packages into ${prefix}`);
} finally {
  if (tempPackDir) {
    await rm(tempPackDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
