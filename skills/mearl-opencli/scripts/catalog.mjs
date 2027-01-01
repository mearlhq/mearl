import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { register as registerModuleHooks } from 'node:module';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { beginCapture, endCapture, fullName, getRegistry, Strategy } from './shim.mjs';
import { stripTypeScript } from './strip-ts.mjs';

const git = promisify(execFile);
const COMMUNITY_REPOSITORY = 'https://github.com/jackwener/opencli.git';
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const LOADER_URL = pathToFileURL(join(SCRIPTS_DIR, 'loader.mjs')).href;
const SHIM_URL = pathToFileURL(join(SCRIPTS_DIR, 'shim.mjs')).href;
const RELATIVE_OPENCLI_RE =
  /^(?:\.\.\/)+(?:src\/)?(?:registry|types|errors|logger|utils|browser|index)(?:\.(?:ts|js|mjs))?$/;
const ADAPTER_EXTENSIONS = new Set(['.ts', '.mjs', '.js']);

function rewriteImportsForCache(source, sourceFile) {
  const baseDir = dirname(sourceFile);
  return source.replace(/(\bfrom\s*|import\s*\(\s*)(['"])([^'"]+)\2/g, (match, prefix, quote, specifier) => {
    if (specifier === '@jackwener/opencli/download' || specifier.startsWith('@jackwener/opencli/download/')) {
      throw new Error(
        `mearl-opencli 不支持 OpenCLI 媒体/文章下载模块 (${specifier})；视频或音频下载请使用 Mearl 社区 video-downloader Skill（安装：npx @mearl/setup plugin install F-loat/mearl-skills --skill video-downloader --yes）`,
      );
    }
    if (
      specifier === '@jackwener/opencli' ||
      specifier.startsWith('@jackwener/opencli/') ||
      RELATIVE_OPENCLI_RE.test(specifier)
    ) {
      return `${prefix}${quote}${SHIM_URL}${quote}`;
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      return `${prefix}${quote}${pathToFileURL(resolve(baseDir, specifier)).href}${quote}`;
    }
    return match;
  });
}

let loaderRegistered = false;
function ensureOpenCliLoader() {
  if (loaderRegistered) return;
  registerModuleHooks(LOADER_URL);
  loaderRegistered = true;
}

// Retains all `cli(...)` definitions captured per file path across repeated imports in long-lived hosts.
const loadedFileDefinitions = new Map();
let importChain = Promise.resolve();

export function adapterDirectories() {
  const root = join(homedir(), '.mearl', 'opencli');
  const communityRepo = join(root, 'opencli');
  return {
    root,
    cache: join(root, '.cache'),
    communityRepo,
    sources: [
      { directory: join(communityRepo, 'clis'), source: 'community', manifest: join(communityRepo, 'cli-manifest.json') },
      { directory: join(communityRepo, 'src', 'clis'), source: 'community' },
      { directory: join(homedir(), '.opencli', 'clis'), source: 'local' },
      { directory: join(root, 'clis'), source: 'local' },
    ],
  };
}

function isAdapterFile(name) {
  if (name.startsWith('.') || name.startsWith('_')) return false;
  if (/\.(?:d\.ts|test\.[cm]?[jt]s|spec\.[cm]?[jt]s)$/i.test(name)) return false;
  return ADAPTER_EXTENSIONS.has(extname(name).toLowerCase());
}

function parseQuickMetadata(content, fallbackId) {
  const header = content.split(/\b(?:args|func|run|pipeline)\s*:/)[0] ?? content;
  const str = key => {
    const m = header.match(new RegExp(`\\b${key}\\s*:\\s*['"\`]([^'"\`\\r\\n]+)['"\`]`));
    return m ? m[1].trim() : '';
  };
  const strategyMatch = content.match(/\bstrategy\s*:\s*(?:Strategy\.([A-Z_]+)|['"`]([A-Za-z_]+)['"`])/);
  const strategy = (strategyMatch?.[1] || strategyMatch?.[2] || Strategy.COOKIE).toUpperCase();
  const [fallbackSite, ...rest] = fallbackId.split('/');
  const site = str('site') || fallbackSite || '';
  const name = str('name') || rest.join('/') || fallbackId;
  const id = site && name && !name.includes('/') ? `${site}/${name}` : fallbackId;
  return {
    id,
    site,
    command: name,
    description: str('description'),
    domain: str('domain'),
    strategy,
  };
}

function readManifestAdapters(manifestPath, clisDir, source) {
  if (!manifestPath || !existsSync(manifestPath) || !existsSync(clisDir)) return null;
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (!Array.isArray(raw)) return null;
    const entries = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const relFile = item.sourceFile || item.modulePath;
      if (typeof relFile !== 'string' || !relFile) continue;
      const file = join(clisDir, relFile);
      if (!existsSync(file)) continue;
      const site = typeof item.site === 'string' ? item.site.trim() : '';
      const command = typeof item.name === 'string' ? item.name.trim() : '';
      const id = site && command ? `${site}/${command}` : relFile.replace(/\.(?:ts|mjs|js)$/, '');
      entries.push({
        id,
        site,
        command,
        description: typeof item.description === 'string' ? item.description : '',
        domain: typeof item.domain === 'string' ? item.domain : '',
        strategy: String(item.strategy || (item.browser === false ? Strategy.PUBLIC : Strategy.COOKIE)).toUpperCase(),
        browser: item.browser === true,
        ...(Array.isArray(item.args) ? { args: item.args } : {}),
        ...(Array.isArray(item.columns) ? { columns: item.columns } : {}),
        file,
        source,
        directory: clisDir,
      });
    }
    return entries;
  } catch {
    return null;
  }
}

export function listAdapters() {
  const adapters = new Map();
  for (const source of adapterDirectories().sources) {
    if (source.manifest) {
      const fromManifest = readManifestAdapters(source.manifest, source.directory, source.source);
      if (fromManifest) {
        for (const item of fromManifest) adapters.set(item.id, item);
        continue;
      }
    }
    const walk = current => {
      if (!existsSync(current)) return;
      for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
        const file = join(current, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile() && isAdapterFile(entry.name)) {
          const rel = relative(source.directory, file).split(sep).join('/');
          const fallbackId = rel.replace(/\.(?:ts|mjs|js)$/, '');
          const meta = parseQuickMetadata(readFileSync(file, 'utf8'), fallbackId);
          adapters.set(meta.id, { ...meta, file, source: source.source, directory: source.directory });
        }
      }
    };
    walk(source.directory);
  }
  return [...adapters.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function findAdapter(name, { allowLocalPath = true } = {}) {
  if (typeof name !== 'string' || !name.trim()) return undefined;
  const trimmed = name.trim();
  const looksLikePath =
    trimmed.startsWith('.') ||
    trimmed.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(trimmed) ||
    ADAPTER_EXTENSIONS.has(extname(trimmed).toLowerCase());
  if (looksLikePath) {
    if (!allowLocalPath) {
      throw new Error('非 CLI 来源禁止通过任意本地文件路径加载 OpenCLI 适配器');
    }
    const candidates = ADAPTER_EXTENSIONS.has(extname(trimmed).toLowerCase())
      ? [resolve(trimmed)]
      : [resolve(`${trimmed}.ts`), resolve(`${trimmed}.mjs`), resolve(`${trimmed}.js`)];
    for (const file of candidates) {
      if (existsSync(file) && statSync(file).isFile()) {
        const fallbackId = trimmed.replace(/\.(?:ts|mjs|js)$/, '');
        return {
          ...parseQuickMetadata(readFileSync(file, 'utf8'), fallbackId),
          file,
          directory: dirname(file),
          source: 'local',
        };
      }
    }
  }
  return listAdapters().find(adapter => adapter.id === trimmed);
}

function assertContainedFile(file, directory) {
  const target = realpathSync(file);
  const root = realpathSync(directory);
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) || resolve(target) === resolve(root)) {
    throw new Error('适配器文件必须位于受信任的来源目录内');
  }
  return target;
}

function writeCacheAtomically(cacheDir, cachedFile, content) {
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const tempFile = join(cacheDir, `.tmp-${process.pid}-${randomUUID()}.mjs`);
  try {
    writeFileSync(tempFile, content, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempFile, cachedFile);
  } catch (error) {
    rmSync(tempFile, { force: true });
    if (!existsSync(cachedFile)) throw error;
  }
}

function pickDefinition(definitions, adapter) {
  const executable = definitions.filter(
    item => typeof item?.func === 'function' || Array.isArray(item?.pipeline),
  );
  if (executable.length === 0) return undefined;
  return (
    executable.find(item => fullName(item) === adapter.id) ??
    executable.find(item => item.name === adapter.command) ??
    executable[0]
  );
}

export async function loadAdapterModule(adapter) {
  const target = assertContainedFile(adapter.file, adapter.directory);
  ensureOpenCliLoader();

  const raw = readFileSync(target, 'utf8');
  const ext = extname(target).toLowerCase();
  const cacheKey = `${target}\0${createHash('sha256').update(raw).digest('hex')}`;

  const cachedList = loadedFileDefinitions.get(cacheKey);
  if (cachedList) {
    const picked = pickDefinition(cachedList, adapter);
    if (!picked) throw new Error(`适配器 ${adapter.id} 未导出有效的 cli({ func | pipeline }) 定义`);
    return { ...adapter, ...picked, id: fullName(picked) || adapter.id };
  }

  // Import `.js` / `.mjs` in place so relative sibling imports resolve naturally via `loader.mjs`.
  // Fall back to import-rewritten cache for `.ts` files or hosts whose ESM runner bypasses `module.register`.
  const prepareCachedFile = () => {
    const body = ext === '.ts' ? stripTypeScript(raw) : raw;
    const rewritten = rewriteImportsForCache(body, target);
    const hash = createHash('sha256').update(SHIM_URL).update('\0').update(rewritten).digest('hex');
    const { cache } = adapterDirectories();
    const cachedFile = join(cache, `${hash}.mjs`);
    if (!existsSync(cachedFile)) {
      writeCacheAtomically(cache, cachedFile, rewritten);
    }
    return cachedFile;
  };

  let importTarget = ext === '.ts' ? prepareCachedFile() : target;

  const runImport = async () => {
    const existing = loadedFileDefinitions.get(cacheKey);
    if (existing) return existing;
    const tryImport = async filePath => {
      beginCapture();
      try {
        const mod = await import(pathToFileURL(filePath).href);
        return { mod, captured: endCapture() };
      } catch (error) {
        endCapture();
        throw error;
      }
    };
    let loaded;
    try {
      loaded = await tryImport(importTarget);
    } catch (error) {
      if (importTarget === target && /@jackwener\/opencli|Cannot find module/.test(String(error?.message || error))) {
        importTarget = prepareCachedFile();
        loaded = await tryImport(importTarget);
      } else {
        throw error;
      }
    }
    const { mod, captured } = loaded;
    const defs = [...captured];
    for (const exported of Object.values(mod ?? {})) {
      if (
        exported &&
        typeof exported === 'object' &&
        (typeof exported.func === 'function' || Array.isArray(exported.pipeline)) &&
        !defs.includes(exported)
      ) {
        defs.push(exported);
      }
    }
    loadedFileDefinitions.set(cacheKey, defs);
    return defs;
  };

  const next = importChain.then(runImport, runImport);
  importChain = next.catch(() => undefined);
  const definitions = await next;
  const definition = pickDefinition(definitions, adapter) ?? getRegistry().get(adapter.id);
  if (!definition) {
    throw new Error(`适配器 ${adapter.id} 未导出有效的 cli({ func | pipeline }) 定义`);
  }
  return {
    ...adapter,
    ...definition,
    id: fullName(definition) || adapter.id,
  };
}

export async function updateAdapters(progress = () => {}) {
  const { root, communityRepo } = adapterDirectories();
  mkdirSync(root, { recursive: true });
  const lock = join(root, '.update-lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(`OpenCLI 适配器库正在更新，请稍后重试（若上次异常中断，可移除锁目录: ${lock}）`);
    }
    throw error;
  }
  let temporary;
  const run = async args =>
    (
      await git('git', args, {
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
    ).stdout.trim();
  try {
    if (existsSync(communityRepo)) {
      const origin = await run(['-C', communityRepo, 'config', '--get', 'remote.origin.url']);
      if (origin !== COMMUNITY_REPOSITORY) {
        throw new Error('社区适配器库的 origin 不是官方 jackwener/opencli，请先检查本地仓库');
      }
      if (await run(['-C', communityRepo, 'status', '--porcelain'])) {
        throw new Error('社区适配器库有本地修改，请先处理后再更新；私有适配器请放在 clis 目录');
      }
      progress('更新 OpenCLI 社区适配器...');
      await run(['-C', communityRepo, 'pull', '--ff-only']);
    } else {
      temporary = mkdtempSync(join(root, '.download-'));
      progress('下载 OpenCLI 社区适配器...');
      await run(['clone', '--depth', '1', '--', COMMUNITY_REPOSITORY, join(temporary, 'repository')]);
      renameSync(join(temporary, 'repository'), communityRepo);
    }
    return {
      success: true,
      directory: communityRepo,
      repository: COMMUNITY_REPOSITORY,
      commit: await run(['-C', communityRepo, 'rev-parse', 'HEAD']),
    };
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}
