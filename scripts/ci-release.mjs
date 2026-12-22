import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { bumpVersion, workspaceManifests } from './bump-version.mjs';
import { packCrx3, prepareSelfHostedZip, verifyCrx3 } from './crx3.mjs';
import { publishArgs } from './publish.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repository = 'mearlhq/mearl';
const run = (command, args, cwd, input) => execFileSync(command, args, { cwd, input, maxBuffer: 64 * 1024 * 1024 });
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const hash = (bytes, algorithm = 'sha512') => `${algorithm}-${createHash(algorithm).update(bytes).digest('base64')}`;
const manifests = async directory => Promise.all((await workspaceManifests(directory)).map(async path => ({ path, value: await json(path) })));

function cleanSource(directory, commit) {
  if (run('git', ['rev-parse', 'HEAD'], directory).toString().trim() !== commit || run('git', ['status', '--porcelain'], directory).length) {
    throw new Error('Release requires the original clean source commit');
  }
}

const stableVersions = versions => versions
  .map(version => /^(\d+)\.(\d+)\.(\d+)$/.exec(version))
  .filter(Boolean)
  .map(([version, major, minor, patch]) => ({ version, major: Number(major), minor: Number(minor), patch: Number(patch) }))
  .sort((a, b) => b.major - a.major || b.minor - a.minor || b.patch - a.patch);

function taggedVersions(directory, mergedOnly = false) {
  return run('git', ['tag', '--list', ...(mergedOnly ? ['--merged', 'HEAD'] : []), 'v*'], directory)
    .toString().trim().split('\n').map(tag => tag.slice(1));
}

export function releaseVersion(sourceVersion, channel, published = []) {
  const match = sourceVersion.match(/^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/);
  if (!match) throw new Error('Source version must be a stable or beta version');
  if (channel === 'stable') {
    if (match[4] !== undefined) throw new Error('Prepare the committed stable version before publishing');
    if (Number(match[3]) !== 0) {
      throw new Error('Stable channel is for X.Y.0 releases; publish patch releases with channel=patch without committing a patch version');
    }
    return sourceVersion;
  }
  if (channel === 'patch') {
    const [major, minor, patch] = match.slice(1, 4).map(Number);
    const [latest] = stableVersions(published);
    if (!latest || latest.major !== major || latest.minor !== minor || latest.patch + 1 < patch) {
      throw new Error('Patch publishing requires the source to be on the latest published stable version line');
    }
    return [major, minor, latest.patch + 1].join('.');
  }
  if (channel !== 'beta') throw new Error('Choose beta, stable or patch publishing');
  let base = match.slice(1, 4).join('.');
  let patch = Number(match[3]);
  while (published.includes(base)) base = `${match[1]}.${match[2]}.${++patch}`;
  const prefix = `${base}-beta.`;
  const numbers = published.filter(version => version.startsWith(prefix)).map(version => version.slice(prefix.length)).filter(value => /^\d+$/.test(value)).map(Number);
  const next = Math.max(-1, ...numbers) + 1;
  if (!Number.isSafeInteger(next)) throw new Error('Beta version sequence is too large');
  return `${base}-beta.${next}`;
}

export function verifySelection(record, channel, env) {
  if (record.sourceCommit !== env.GITHUB_SHA || record.runId !== env.GITHUB_RUN_ID || record.channel !== channel) throw new Error('Cached version belongs to another workflow run or source');
  return record.version;
}

export async function selectRelease(directory, selection, channel, env = process.env) {
  cleanSource(directory, env.GITHUB_SHA);
  if (!env.GITHUB_RUN_ID) throw new Error('Version selection requires a workflow run');
  await mkdir(dirname(selection), { recursive: true });
  const record = await json(selection).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  const packages = await manifests(directory);
  let version;
  if (record) {
    version = verifySelection(record, channel, env);
  } else {
    if (Number(env.GITHUB_RUN_ATTEMPT ?? 1) > 1) throw new Error('The original release version record is missing; start a new workflow run after checking partial publication');
    const documents = channel === 'beta' || channel === 'patch' ? await Promise.all(packages.filter(({ value }) => !value.private).map(async ({ value }) => {
      const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(value.name)}`, { signal: AbortSignal.timeout(30_000) });
      if (response.status === 404) return {};
      if (!response.ok) throw new Error(`Registry verification failed: ${response.status}`);
      return response.json();
    })) : [];
    const published = documents.flatMap(document => Object.keys(document.versions ?? {}));
    if (channel === 'patch') published.push(...taggedVersions(directory));
    version = releaseVersion(packages[0].value.version, channel, published);
    await writeFile(selection, JSON.stringify({ version, channel, sourceCommit: env.GITHUB_SHA, runId: env.GITHUB_RUN_ID }, null, 2) + '\n');
  }
  publishArgs(packages.map(({ value }) => ({ ...value, version })), { channel, env });
  return { version, cached: Boolean(record) };
}

export async function prepareRelease(directory, workspace, version, channel, env = process.env) {
  cleanSource(directory, env.GITHUB_SHA);
  const packages = await manifests(directory);
  publishArgs(packages.map(({ value }) => ({ ...value, version })), { channel, env });
  const offset = relative(directory, workspace);
  if (!offset || (!isAbsolute(offset) && offset !== '..' && !offset.startsWith('..' + sep))) throw new Error('Release workspace must be outside the source checkout');
  if (channel === 'stable' && packages.some(({ value }) => value.version !== version)) {
    throw new Error('Stable releases require consistent committed versions');
  }
  if (channel === 'patch') {
    const [target, source] = [version, packages[0].value.version.split('-')[0]].map(value => stableVersions([value])[0]);
    if (!source || target.major !== source.major || target.minor !== source.minor || target.patch < source.patch) {
      throw new Error('Patch build version must match or advance the source patch on the same version line');
    }
  }
  await mkdir(workspace);
  const archive = resolve(workspace, 'source.tar');
  await writeFile(archive, run('git', ['archive', 'HEAD'], directory));
  run('tar', ['-xf', archive, '-C', workspace], directory);
  // Generated versions belong to the exported build tree.
  if (channel === 'beta' || channel === 'patch') await bumpVersion(version, workspace);
}

async function zipFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(resolve(directory, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await zipFiles(directory, path));
    else if (entry.isFile()) {
      await utimes(resolve(directory, path), new Date('1985-01-01T00:00:00Z'), new Date('1985-01-01T00:00:00Z'));
      files.push(path);
    } else throw new Error('Extension archive must contain regular files');
  }
  return files.sort();
}

export async function packRelease(workspace, output, channel, env = process.env) {
  const packages = await manifests(workspace);
  const version = packages[0].value.version;
  publishArgs(packages.map(({ value }) => value), { channel, env });
  await mkdir(output);
  await mkdir(resolve(output, 'npm'));

  const extension = resolve(workspace, 'packages/extension/dist_chrome');
  const manifest = await json(resolve(extension, 'manifest.json'));
  if ((manifest.version_name || manifest.version) !== version) throw new Error('Extension version differs from npm packages');
  const extensionFile = `mearl-chrome-v${version}.zip`;
  const extensionZipPath = resolve(output, extensionFile);
  execFileSync('zip', ['-Xq', extensionZipPath, ...await zipFiles(extension)], { cwd: extension, env: { ...process.env, TZ: 'UTC' } });
  const assetFiles = [extensionFile];
  const crxPrivateKey = String(env.CHROME_CRX_PRIVATE_KEY ?? '').trim();
  if (crxPrivateKey) {
    const installationSite = await json(resolve(workspace, 'packages/preset/installation-site.json'));
    const expectedCrxId = installationSite.crxExtensionId;
    const { zipBytes } = prepareSelfHostedZip(extensionZipPath);
    const { crxBytes, extensionId } = packCrx3(zipBytes, crxPrivateKey);
    if (expectedCrxId && extensionId !== expectedCrxId) {
      throw new Error(`CHROME_CRX_PRIVATE_KEY derives extension ID ${extensionId}, expected ${expectedCrxId}`);
    }
    verifyCrx3(crxBytes, expectedCrxId || extensionId);
    const crxFile = `mearl-chrome-v${version}.crx`;
    await writeFile(resolve(output, crxFile), crxBytes);
    assetFiles.push(crxFile);
    // Bundle the signed CRX3 inside @mearl/extension so npm-registry mirrors can extract it without GitHub access.
    const bundledCrxDir = resolve(workspace, 'packages/extension/dist_crx');
    await mkdir(bundledCrxDir, { recursive: true });
    await writeFile(resolve(bundledCrxDir, 'mearl-chrome.crx'), crxBytes);
  }

  const packed = [];
  for (const { path, value } of packages.filter(({ value }) => !value.private)) {
    const packageDir = dirname(path);
    await cp(resolve(workspace, 'LICENSE'), resolve(packageDir, 'LICENSE'));
    run('pnpm', ['pack', '--pack-destination', resolve(output, 'npm')], packageDir);
    const file = `npm/${value.name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
    packed.push({ name: value.name, file, integrity: hash(await readFile(resolve(output, file))) });
  }

  await cp(resolve(workspace, 'LICENSE'), resolve(output, 'LICENSE'));
  assetFiles.push('LICENSE');
  const assets = [];
  for (const file of assetFiles) assets.push({ file, integrity: hash(await readFile(resolve(output, file))) });
  const release = { version, channel, sourceCommit: env.GITHUB_SHA, packages: packed, assets };
  await writeFile(resolve(output, 'release.json'), JSON.stringify(release, null, 2) + '\n');
  return release;
}

export async function verifyRelease(directory, output, channel, env = process.env) {
  const release = await json(resolve(output, 'release.json'));
  cleanSource(directory, release.sourceCommit);
  if (env.GITHUB_ACTIONS === 'true' && release.sourceCommit !== env.GITHUB_SHA) throw new Error('Release source does not match this workflow');
  if (release.channel !== channel) throw new Error('Release channel differs from prepared artifacts');
  const packed = [];
  for (const item of [...release.packages, ...release.assets]) {
    if (item.file !== basename(item.file) && !(item.file.startsWith('npm/') && item.file.slice(4) === basename(item.file))) throw new Error('Invalid release artifact path');
    if (hash(await readFile(resolve(output, item.file))) !== item.integrity) throw new Error(`Artifact integrity mismatch: ${item.file}`);
  }
  const expectedLicense = await readFile(resolve(directory, 'LICENSE'), 'utf8');
  for (const item of release.packages) {
    const manifest = JSON.parse(run('tar', ['-xOf', resolve(output, item.file), 'package/package.json'], directory).toString());
    if (manifest.name !== item.name || manifest.version !== release.version || manifest.private) throw new Error('Packed package metadata differs from release');
    let packageLicense;
    try {
      packageLicense = run('tar', ['-xOf', resolve(output, item.file), 'package/LICENSE'], directory).toString();
    } catch (error) {
      throw new Error(`Packed package is missing LICENSE: ${item.name}`, { cause: error });
    }
    if (packageLicense !== expectedLicense) throw new Error(`Packed package LICENSE differs from source: ${item.name}`);
    if (manifest.name === '@mearl/native-host' &&
        ['preinstall', 'install', 'postinstall'].some(name => Object.hasOwn(manifest.scripts ?? {}, name))) {
      throw new Error('The Native Host tarball must install without npm installation hooks');
    }
    if (manifest.name === '@mearl/extension') {
      if (Object.keys(manifest.dependencies ?? {}).length > 0) {
        throw new Error('The Extension tarball must publish without runtime dependencies');
      }
      let extensionManifest;
      try {
        extensionManifest = JSON.parse(run('tar', ['-xOf', resolve(output, item.file), 'package/dist_chrome/manifest.json'], directory).toString());
      } catch (error) {
        throw new Error('The Extension tarball must include dist_chrome/manifest.json', { cause: error });
      }
      if ((extensionManifest.version_name || extensionManifest.version) !== release.version) {
        throw new Error('The Extension tarball manifest version differs from release');
      }
    }
    packed.push(manifest);
  }
  const expected = (await manifests(directory)).filter(({ value }) => !value.private).map(({ value }) => value.name).sort();
  if (JSON.stringify(packed.map(value => value.name).sort()) !== JSON.stringify(expected)) throw new Error('Release package set differs from source');
  const args = publishArgs(packed, { channel, env });
  return { release, args };
}

export async function pendingPackages(packages, version, request = fetch) {
  const pending = [];
  for (const item of packages) {
    const response = await request(`https://registry.npmjs.org/${encodeURIComponent(item.name)}/${encodeURIComponent(version)}`);
    if (response.status === 404) pending.push(item);
    else if (!response.ok) throw new Error(`Registry verification failed: ${response.status}`);
    else if ((await response.json()).dist?.integrity !== item.integrity) throw new Error(`Published artifact differs: ${item.name}@${version}`);
  }
  return pending;
}

export async function verifyLatestPatch(packages, version, request = fetch) {
  const versions = await Promise.all(packages.map(async ({ name }) => {
    const response = await request(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, { signal: AbortSignal.timeout(30_000) });
    if (response.status === 404) return '';
    if (!response.ok) throw new Error(`Registry verification failed: ${response.status}`);
    return (await response.json()).version;
  }));
  const [latest] = stableVersions([version, ...versions]);
  if (latest.version !== version) throw new Error(`A newer stable version (${latest.version}) supersedes patch ${version}`);
}

function github(path) {
  try { return JSON.parse(run('gh', ['api', path], root).toString()); }
  catch (error) { if (error.stderr?.toString().includes('(HTTP 404)')) return undefined; throw error; }
}

export function verifyTag(commit, expected) {
  if (commit !== expected) throw new Error('Existing release tag belongs to another source commit');
}

export function releaseComparisonUrl(directory, version, channel, isPublished) {
  const versions = taggedVersions(directory, true);
  const [stableVersion, betaNumber] = version.split('-beta.');
  const [target] = stableVersions([stableVersion]);
  const tag = `v${version}`;
  const previous = versions
    .filter(value => value.startsWith(`${stableVersion}-beta.`) && Number(value.split('-beta.')[1]) < Number(betaNumber))
    .sort((a, b) => Number(b.split('-beta.')[1]) - Number(a.split('-beta.')[1]))
    .find(value => isPublished(`v${value}`, true)) ?? stableVersions(versions).find(value => {
    const lower = value.major < target.major || (value.major === target.major && (
      value.minor < target.minor || (value.minor === target.minor && value.patch < target.patch)
    ));
    const sameLine = value.major === target.major && value.minor === target.minor;
    return lower && (channel !== 'patch' || sameLine) && isPublished(`v${value.version}`, false);
  })?.version;
  return `https://github.com/${repository}/${previous ? `compare/v${previous}...${tag}` : `tree/${tag}`}`;
}

export function formatReleaseNotes(zh, en, link) {
  if (!zh?.trim() || !en?.trim()) throw new Error('Provide both Simplified Chinese and English release notes');
  // Keep a direct link target for each language on the release page.
  const body = [
    '<a name="release-notes-zh"></a>\n\n## 简体中文',
    zh.trim(),
    '<a name="release-notes-en"></a>\n\n## English',
    en.trim(),
  ].join('\n\n');
  return `${body}${link ? `\n\n[完整变更 / Full changelog](${link})` : ''}\n`;
}

async function githubRelease(directory, output, channel, env) {
  const { release } = await verifyRelease(directory, output, channel, env);
  const tag = `v${release.version}`;
  const api = `repos/${repository}`;
  let ref = github(`${api}/git/ref/tags/${tag}`);
  if (ref) {
    let object = ref.object;
    while (object.type === 'tag') object = github(`${api}/git/tags/${object.sha}`).object;
    verifyTag(object.sha, release.sourceCommit);
  } else run('gh', ['api', '--method', 'POST', `${api}/git/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${release.sourceCommit}`], directory);
  const existing = github(`${api}/releases/tags/${tag}`);
  if (!existing) {
    const link = releaseComparisonUrl(directory, release.version, channel, (previousTag, prerelease) => {
      const previous = github(`${api}/releases/tags/${previousTag}`);
      return previous && !previous.draft && previous.prerelease === prerelease;
    });
    const notes = formatReleaseNotes(env.RELEASE_NOTES_ZH, env.RELEASE_NOTES_EN, link);
    run('gh', ['release', 'create', tag, '--repo', repository, '--verify-tag', '--title', tag, ...(channel === 'beta' ? ['--prerelease'] : []), '--notes-file', '-', ...release.assets.map(item => resolve(output, item.file))], directory, notes);
    return;
  }
  if (existing.draft || existing.prerelease !== (channel === 'beta')) throw new Error('Existing GitHub release has a different channel');
  for (const item of release.assets) {
    const asset = existing.assets.find(value => value.name === item.file);
    if (asset) {
      const bytes = run('gh', ['api', `${api}/releases/assets/${asset.id}`, '-H', 'Accept: application/octet-stream'], directory);
      if (hash(bytes) !== item.integrity) throw new Error(`Existing release attachment differs: ${item.file}`);
    } else run('gh', ['release', 'upload', tag, '--repo', repository, resolve(output, item.file)], directory);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ options: { channel: { type: 'string', default: 'beta' }, version: { type: 'string' }, workspace: { type: 'string' }, artifacts: { type: 'string' }, selection: { type: 'string' } }, allowPositionals: true });
  const [operation] = positionals;
  const output = values.artifacts && resolve(values.artifacts);
  if (operation === 'select') {
    if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
      formatReleaseNotes(process.env.RELEASE_NOTES_ZH, process.env.RELEASE_NOTES_EN);
    }
    const result = await selectRelease(root, resolve(values.selection), values.channel);
    if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `version=${result.version}\ncached=${result.cached}\n`, { flag: 'a' });
    console.log(JSON.stringify(result));
  } else if (operation === 'prepare') await prepareRelease(root, resolve(values.workspace), values.version, values.channel);
  else if (operation === 'pack') await packRelease(root, output, values.channel);
  else if (operation === 'check') console.log((await verifyRelease(root, output, values.channel)).release);
  else if (operation === 'publish') {
    const { release, args } = await verifyRelease(root, output, values.channel);
    if (values.channel === 'patch') await verifyLatestPatch(release.packages, release.version);
    // A tag is immutable once it identifies a different source tree.
    const ref = github(`repos/${repository}/git/ref/tags/v${release.version}`);
    if (ref) {
      let object = ref.object;
      while (object.type === 'tag') object = github(`repos/${repository}/git/tags/${object.sha}`).object;
      verifyTag(object.sha, release.sourceCommit);
    }
    const pending = await pendingPackages(release.packages, release.version);
    for (const item of pending) execFileSync('pnpm', ['publish', resolve(output, item.file), ...args], { cwd: root, stdio: 'inherit' });
  } else if (operation === 'github') await githubRelease(root, output, values.channel, process.env);
  else throw new Error('Choose select, prepare, pack, check, publish or github');
}
