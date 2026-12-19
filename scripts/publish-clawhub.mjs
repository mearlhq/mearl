import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, glob, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const site = 'https://clawhub.ai';
const registry = 'https://clawhub.ai';
const sourceRepo = 'mearlhq/mearl';

export function clawHubMetadata(markdown, name, version) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(markdown);
  const title = match?.[2].match(/^# (.+?)\s*$/m)?.[1];
  if (!title || !/^name: .+$/m.test(match[1]) || !/^version: .+$/m.test(match[1])) {
    throw new Error(`Expected a name, version and title in ${name}/SKILL.md`);
  }
  const slug = /^mearl(?:-|$)/.test(name) ? name : `mearl-${name}`;
  const displayName = /^mearl\b/i.test(title) ? title : `Mearl ${title}`;
  const header = match[1]
    .replace(/^version: .+$/m, `version: "${version}"`)
    .trimEnd();
  return {
    slug,
    displayName,
    markdown: `---\n${header}\n---\n${match[2]}`,
  };
}

export async function writeClawHubConfig(configPath, token) {
  await writeFile(configPath, `${JSON.stringify({ registry, token }, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  if (process.platform !== 'win32') {
    await chmod(configPath, 0o600);
  }
}

export async function submitClawHubSkill(publish, versionExists, delay = wait) {
  for (let attempt = 0; ; attempt++) {
    const { ok, result, error } = publish();
    if (ok) {
      return {
        status: result?.status ?? 'submitted',
        versionId: result?.versionId,
      };
    }
    const message = error ?? result?.error ?? 'Unexpected response from ClawHub';
    if (/already exists|version.*exists|conflict|409/i.test(message) && versionExists && await versionExists()) {
      return { status: 'already published' };
    }
    const rateLimited = /rate limit|too many requests|429/i.test(message);
    if (!rateLimited || attempt >= 2) {
      throw new Error(message);
    }
    await delay(30_000);
  }
}

function parseJsonOutput(stdout) {
  const text = stdout?.trim();
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function runCli(cli, args, configPath = '') {
  const env = { ...process.env, CLAWHUB_SITE: site, CLAWHUB_REGISTRY: registry };
  if (configPath) env.CLAWHUB_CONFIG_PATH = configPath;
  const result = spawnSync(cli, [...args, '--no-input'], {
    encoding: 'utf8',
    env,
    timeout: 130_000,
  });
  if (result.error) throw result.error;
  const parsed = parseJsonOutput(result.stdout);
  if (result.status === 0 && parsed) {
    return { ok: true, result: parsed };
  }
  const errorMessage = result.stderr?.trim()
    || parsed?.error
    || result.stdout?.trim()
    || `ClawHub CLI exited with ${result.status ?? result.signal}`;
  return { ok: false, result: parsed, error: errorMessage };
}

function inspectVersionExists(cli, slug, version, configPath) {
  const { ok, result } = runCli(cli, ['inspect', slug, '--versions', '--limit', '20', '--json'], configPath);
  if (!ok || !result) return false;
  if (result.latestVersion?.version === version) return true;
  if (Array.isArray(result.versions)) {
    return result.versions.some(entry => entry?.version === version);
  }
  return false;
}

async function main() {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      cli: { type: 'string', default: 'clawhub' },
      owner: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const { tag, cli, 'dry-run': dryRun } = values;
  const owner = values.owner?.trim() || process.env.CLAWHUB_OWNER?.trim() || '';
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag ?? '')) {
    throw new Error('Set --tag to a stable Mearl release tag such as v3.1.0');
  }
  const version = tag.slice(1);
  const token = dryRun ? '' : process.env.CLAWHUB_TOKEN?.trim();
  if (!dryRun && !token) throw new Error('Set CLAWHUB_TOKEN to a ClawHub API token');

  const commit = execFileSync('git', ['rev-parse', `refs/tags/${tag}^{commit}`], { encoding: 'utf8' }).trim();
  const staging = await mkdtemp(join(tmpdir(), 'mearl-clawhub-'));
  try {
    const configPath = token ? join(staging, 'clawhub-config.json') : '';
    if (configPath) await writeClawHubConfig(configPath, token);

    const archive = join(staging, 'source.tar');
    execFileSync('git', ['archive', '-o', archive, `refs/tags/${tag}`, 'skills', 'LICENSE']);
    execFileSync('tar', ['-xf', archive, '-C', staging]);
    const skillsRoot = join(staging, 'skills');
    const catalog = [];
    for await (const file of glob('*/SKILL.md', { cwd: skillsRoot, exclude: ['__tests__/**'] })) {
      catalog.push(file.split('/')[0]);
    }
    if (!catalog.length || !catalog.every(name => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))) {
      throw new Error('Invalid Skill directories in release tag');
    }

    const changelog = `Mearl ${tag}: https://github.com/${sourceRepo}/releases/tag/${tag}`;
    const skills = [];
    for (const name of catalog.sort()) {
      const directory = join(skillsRoot, name);
      const file = join(directory, 'SKILL.md');
      const skill = clawHubMetadata(await readFile(file, 'utf8'), name, version);
      if (skills.some(({ slug }) => slug === skill.slug)) throw new Error(`Duplicate ClawHub slug: ${skill.slug}`);
      await writeFile(file, skill.markdown);
      await copyFile(join(staging, 'LICENSE'), join(directory, 'LICENSE'));

      const baseArgs = [
        'skill', 'publish', directory,
        '--slug', skill.slug,
        '--name', skill.displayName,
        '--version', version,
        '--changelog', changelog,
        '--tags', 'latest',
        '--source-repo', sourceRepo,
        '--source-ref', `refs/tags/${tag}`,
        '--source-commit', commit,
        '--source-path', `skills/${name}`,
        '--json',
      ];
      if (owner) baseArgs.push('--owner', owner);

      const { ok, result: preflight, error } = runCli(cli, [...baseArgs, '--dry-run'], configPath);
      if (!ok || !preflight?.ok || preflight.slug !== skill.slug || preflight.version !== version) {
        const message = (error ?? `Unexpected ClawHub preflight result for ${skill.slug}`)
          .replaceAll(token || '\0', '[redacted]');
        throw new Error(message);
      }
      skills.push({ slug: skill.slug, baseArgs, latestVersion: preflight.latestVersion });
      console.log(`${skill.slug}@${version}: preflight passed (latest: ${preflight.latestVersion ?? 'none'})`);
    }
    if (dryRun) return;

    for (const { slug, baseArgs, latestVersion } of skills) {
      if (latestVersion === version) {
        console.log(`${slug}@${version}: already published`);
        continue;
      }
      try {
        const result = await submitClawHubSkill(
          () => runCli(cli, baseArgs, configPath),
          () => inspectVersionExists(cli, slug, version, configPath),
        );
        console.log(`${slug}@${version}: ${result.status}${result.versionId ? ` (${result.versionId})` : ''}`);
      } catch (error) {
        const message = error.message.replaceAll(token, '[redacted]');
        console.error(`${slug}@${version}: ${message}`);
        process.exitCode = 1;
        if (/not logged in|unauthorized|forbidden|http (401|403)/i.test(message)) break;
      }
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
