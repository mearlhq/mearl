import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function readBrowserRuntimeSource(path) {
  return readFileSync(path, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm, '');
}

let cachedPreactRuntime = null;

export function buildToolboxPreactRuntime(repoRoot) {
  if (cachedPreactRuntime !== null) return cachedPreactRuntime;
  const preactRoot = resolve(repoRoot, 'node_modules/preact');
  const htmRoot = resolve(repoRoot, 'node_modules/htm');
  const preactPackage = JSON.parse(readFileSync(resolve(preactRoot, 'package.json'), 'utf8'));
  cachedPreactRuntime = [
    readBrowserRuntimeSource(resolve(preactRoot, 'dist/preact.min.umd.js')),
    readBrowserRuntimeSource(resolve(preactRoot, 'hooks/dist/hooks.umd.js')),
    readBrowserRuntimeSource(resolve(htmRoot, 'dist/htm.umd.js')),
    `;(() => {
  const preactRuntime = globalThis.preact;
  const preactHooksRuntime = globalThis.preactHooks;
  const htmRuntime = globalThis.htm;
  if (!preactRuntime || !preactHooksRuntime || typeof htmRuntime !== 'function') {
    throw new Error('Mearl toolbox Preact runtime failed to initialize');
  }
  const ui = Object.freeze({
    ...preactRuntime,
    ...preactHooksRuntime,
    html: htmRuntime.bind(preactRuntime.h),
    runtime: 'preact',
    version: ${JSON.stringify(preactPackage.version)},
  });
  Object.defineProperty(globalThis, '__mearlToolboxUi', {
    configurable: true,
    enumerable: false,
    value: ui,
  });
  for (const name of ['preact', 'preactHooks', 'htm']) {
    try {
      delete globalThis[name];
    } catch {}
  }
})();`,
  ].join('\n');
  return cachedPreactRuntime;
}

async function loadBuildPluginPageBundle(repoRoot) {
  const clientPluginDist = resolve(repoRoot, 'packages/client/dist/plugin.js');
  if (!existsSync(clientPluginDist)) {
    throw new Error(
      `Missing ${clientPluginDist}. Build @mearl/client before building hosted toolbox pages.`,
    );
  }
  const mod = await import(pathToFileURL(clientPluginDist).href);
  return mod.buildPluginPageBundle;
}

async function loadStandaloneSkillEntry(repoRoot, skillName, options = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(skillName)) return null;
  const entry = resolve(repoRoot, 'skills', skillName, 'scripts', 'main.mjs');
  if (!existsSync(entry)) return null;
  const baseHref = pathToFileURL(entry).href;
  const moduleUrl = options.fresh ? `${baseHref}?t=${statSync(entry).mtimeMs}` : baseHref;
  const mod = await import(moduleUrl);
  const toolbox = mod?.toolbox;
  if (toolbox?.page?.type !== 'sandbox' || toolbox.page.standalone !== true) return null;
  return {
    skill: skillName,
    entry,
    pageEntry: toolbox.page.entry,
    runtime: toolbox.page.runtime,
  };
}

export async function collectStandaloneToolboxSkills(repoRoot) {
  const skillsDir = resolve(repoRoot, 'skills');
  if (!existsSync(skillsDir)) return [];
  const entries = [];
  for (const item of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!item.isDirectory() || item.name.startsWith('__')) continue;
    const loaded = await loadStandaloneSkillEntry(repoRoot, item.name);
    if (loaded) entries.push(loaded);
  }
  return entries.sort((a, b) => a.skill.localeCompare(b.skill));
}

export async function renderHostedToolHtml(repoRoot, skillName, options = {}) {
  const target = await loadStandaloneSkillEntry(repoRoot, skillName, { fresh: options.fresh });
  if (!target) return null;
  const buildPluginPageBundle = await loadBuildPluginPageBundle(repoRoot);
  const runtimeScript =
    target.runtime === 'preact' ? buildToolboxPreactRuntime(repoRoot) : undefined;
  const bundle = buildPluginPageBundle(target.entry, target.pageEntry, {
    runtimeScript,
    noindex: true,
  });
  return bundle.content;
}

export async function buildHostedTools(repoRoot, distDir) {
  const skills = await collectStandaloneToolboxSkills(repoRoot);
  if (skills.length === 0) return [];
  const buildPluginPageBundle = await loadBuildPluginPageBundle(repoRoot);
  const built = [];
  for (const target of skills) {
    const runtimeScript =
      target.runtime === 'preact' ? buildToolboxPreactRuntime(repoRoot) : undefined;
    const bundle = buildPluginPageBundle(target.entry, target.pageEntry, {
      runtimeScript,
      noindex: true,
    });
    const outDir = join(distDir, 'tools', target.skill);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'index.html'), bundle.content, 'utf8');
    built.push({ skill: target.skill, path: `tools/${target.skill}/index.html` });
  }
  return built;
}
