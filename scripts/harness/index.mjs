import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function until(operation, description, timeout = 60_000, interval = 250) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await operation();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(interval);
  }
  throw new Error(`Timed out: ${description}`, { cause: lastError });
}

export async function connectCdp(url, connectTimeoutMs = 15_000) {
  const socket = new WebSocket(url);
  await new Promise((resolveOpen, rejectOpen) => {
    const timer = setTimeout(() => {
      cleanup();
      try {
        socket.close();
      } catch {
        // Ignore close errors on connect timeout.
      }
      rejectOpen(new Error(`CDP WebSocket connect timed out: ${url}`));
    }, connectTimeoutMs);
    timer.unref?.();
    const onOpen = () => {
      cleanup();
      resolveOpen();
    };
    const onError = event => {
      cleanup();
      rejectOpen(new Error(`CDP WebSocket error connecting to ${url}: ${event?.message ?? 'connection failed'}`));
    };
    const onClose = event => {
      cleanup();
      rejectOpen(new Error(`CDP WebSocket closed before open (${event?.code ?? 'unknown'}): ${url}`));
    };
    function cleanup() {
      clearTimeout(timer);
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('error', onError);
      socket.removeEventListener('close', onClose);
    }
    socket.addEventListener('open', onOpen);
    socket.addEventListener('error', onError);
    socket.addEventListener('close', onClose);
  });

  let sequence = 0;
  let closed = false;
  const pending = new Map();
  const listeners = new Map();

  function rejectAllPending(reason) {
    for (const [id, request] of pending) {
      pending.delete(id);
      clearTimeout(request.timer);
      request.reject(new Error(reason));
    }
  }

  socket.addEventListener('close', () => {
    closed = true;
    rejectAllPending('CDP WebSocket closed');
  });
  socket.addEventListener('error', () => {
    closed = true;
    rejectAllPending('CDP WebSocket error');
  });

  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.id !== undefined) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
      return;
    }
    if (message.method) {
      const set = listeners.get(message.method);
      if (!set) return;
      for (const listener of set) {
        try {
          listener(message.params, message.sessionId);
        } catch {
          // Keep dispatching remaining event listeners.
        }
      }
    }
  });

  const call = (method, params = {}, sessionId, timeoutMs = 15_000) =>
    new Promise((resolveCall, rejectCall) => {
      if (closed || socket.readyState !== WebSocket.OPEN) {
        rejectCall(new Error(`CDP WebSocket is not open for ${method}`));
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectCall(new Error(`CDP timed out: ${method}`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
      try {
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        rejectCall(error);
      }
    });

  const on = (method, listener) => {
    let set = listeners.get(method);
    if (!set) {
      set = new Set();
      listeners.set(method, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  };

  return {
    call,
    on,
    close: () => {
      closed = true;
      rejectAllPending('CDP WebSocket closed by client');
      try {
        socket.close();
      } catch {
        // Ignore close errors if already closed.
      }
    },
  };
}

export async function navigateAndWait(cdp, sessionId, url, timeoutMs = 15_000) {
  await cdp.call('Page.enable', {}, sessionId);
  let off;
  let timer;
  const loaded = new Promise((resolveLoad, rejectLoad) => {
    timer = setTimeout(() => {
      off?.();
      rejectLoad(new Error(`Timed out waiting for Page.loadEventFired on ${url}`));
    }, timeoutMs);
    timer.unref?.();
    off = cdp.on('Page.loadEventFired', (_, sid) => {
      if (sid !== sessionId) return;
      clearTimeout(timer);
      off?.();
      resolveLoad();
    });
  });
  let nav;
  try {
    nav = await cdp.call('Page.navigate', { url }, sessionId);
  } catch (error) {
    clearTimeout(timer);
    off?.();
    throw error;
  }
  if (nav?.errorText) {
    clearTimeout(timer);
    off?.();
    throw new Error(`Navigation failed for ${url}: ${nav.errorText}`);
  }
  await loaded;
}

function cachedChromeForTestingCandidates() {
  const home = homedir();
  const candidates = [];
  const playwrightRoot =
    process.platform === 'darwin'
      ? join(home, 'Library/Caches/ms-playwright')
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA ?? join(home, 'AppData/Local'), 'ms-playwright')
        : join(home, '.cache/ms-playwright');

  if (existsSync(playwrightRoot)) {
    const revisions = readdirSync(playwrightRoot)
      .filter(name => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const rev of revisions) {
      const base = join(playwrightRoot, rev);
      if (process.platform === 'darwin') {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac']) {
          candidates.push(
            join(base, arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
            join(base, arch, 'Chromium.app/Contents/MacOS/Chromium'),
          );
        }
      } else if (process.platform === 'linux') {
        candidates.push(join(base, 'chrome-linux64/chrome'), join(base, 'chrome-linux/chrome'));
      } else if (process.platform === 'win32') {
        candidates.push(join(base, 'chrome-win64/chrome.exe'), join(base, 'chrome-win/chrome.exe'));
      }
    }
  }

  const puppeteerRoot = join(home, '.cache/puppeteer/chrome');
  if (existsSync(puppeteerRoot)) {
    for (const entry of readdirSync(puppeteerRoot).sort().reverse()) {
      const base = join(puppeteerRoot, entry);
      if (process.platform === 'darwin') {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64']) {
          candidates.push(
            join(base, arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
          );
        }
      } else if (process.platform === 'linux') {
        candidates.push(join(base, 'chrome-linux64/chrome'));
      } else if (process.platform === 'win32') {
        candidates.push(join(base, 'chrome-win64/chrome.exe'));
      }
    }
  }
  return candidates;
}

export function resolveChromePath(explicit, { requireExtensions = false } = {}) {
  if (explicit) {
    if (!existsSync(explicit)) {
      throw new Error(`Explicit Chrome executable not found: ${explicit}`);
    }
    return explicit;
  }
  for (const envName of ['MEARL_CHROME_PATH', 'SMOKE_CHROME']) {
    const value = process.env[envName];
    if (!value) continue;
    if (!existsSync(value)) {
      throw new Error(`Configured ${envName} executable not found: ${value}`);
    }
    return value;
  }

  // Prefer Chrome for Testing / Chromium first because branded Google Chrome 137+ disables --load-extension.
  const testingCandidates = [
    ...cachedChromeForTestingCandidates(),
    ...(process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : process.platform === 'linux'
        ? ['/usr/bin/chromium', '/usr/bin/chromium-browser']
        : []),
  ];

  for (const candidate of testingCandidates) {
    if (existsSync(candidate)) return candidate;
  }

  if (requireExtensions) {
    throw new Error(
      'Chrome for Testing / Chromium executable not found (branded Google Chrome disables --load-extension). ' +
        'Pass --chrome <path>, set MEARL_CHROME_PATH / SMOKE_CHROME, or install Chrome for Testing.',
    );
  }

  const brandedCandidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
        ]
      : process.platform === 'win32'
        ? [
            process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
            process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
            process.env['PROGRAMFILES(X86)'] &&
              join(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
          ].filter(Boolean)
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];

  for (const candidate of brandedCandidates) {
    if (existsSync(candidate)) return candidate;
  }

  if (process.platform !== 'win32') {
    for (const command of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
      try {
        const found = execFileSync('which', [command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (found && existsSync(found)) return found;
      } catch {
        // Continue checking fallback executable names.
      }
    }
  }

  throw new Error(
    'Chrome executable not found. Pass --chrome <path> or set MEARL_CHROME_PATH / SMOKE_CHROME.',
  );
}

export function nativeHostDir(home) {
  if (process.platform === 'darwin') {
    return join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts');
  }
  if (process.platform === 'linux') {
    return join(home, '.config/google-chrome/NativeMessagingHosts');
  }
  throw new Error(`Unsupported POSIX Native Messaging host platform: ${process.platform}`);
}

export function deriveExtensionId(base64PublicKey) {
  const der = Buffer.from(base64PublicKey, 'base64');
  return createHash('sha256')
    .update(der)
    .digest('hex')
    .slice(0, 32)
    .replace(/./g, hex => String.fromCharCode(97 + Number.parseInt(hex, 16)));
}

export function generateExtensionKey() {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
    type: 'spki',
    format: 'der',
  });
  const base64 = key.toString('base64');
  return { base64, id: deriveExtensionId(base64) };
}

export function createIsolatedEnv(home, { extraPath = [], extraEnv = {} } = {}) {
  const cleaned = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(MEARL_|npm_config_)/i.test(name)),
  );
  const pathDelimiter = process.platform === 'win32' ? ';' : ':';
  const mergedPath = [...extraPath, cleaned.PATH].filter(Boolean).join(pathDelimiter);
  return {
    ...cleaned,
    HOME: home,
    CFFIXED_USER_HOME: home,
    TMPDIR: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_DATA_HOME: join(home, '.local/share'),
    MEARL_CAPABILITY_DIR: join(home, 'capabilities'),
    PATH: mergedPath,
    ...extraEnv,
  };
}

export async function stopProcess(child, timeoutMs = 4000) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  try {
    child.kill();
  } catch {
    return;
  }
  if (await Promise.race([exited.then(() => true), delay(timeoutMs, false, { ref: false })])) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    // Process may have exited right before force termination.
  }
  await Promise.race([exited, delay(2000, undefined, { ref: false })]);
}

export function buildChromeArgs({
  profileDir,
  extensions = [],
  headless = true,
  hostResolverRules,
  ignoreCertErrors = false,
  extraArgs = [],
  initialUrl = 'about:blank',
}) {
  const args = [];
  if (headless) args.push('--headless=new');
  if (process.platform === 'darwin') args.push('--use-mock-keychain');
  args.push(
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-proxy-server',
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
  );
  if (ignoreCertErrors) args.push('--ignore-certificate-errors');
  if (hostResolverRules) args.push(`--host-resolver-rules=${hostResolverRules}`);
  if (extensions.length > 0) {
    const joined = extensions.join(',');
    args.push(`--disable-extensions-except=${joined}`, `--load-extension=${joined}`);
  }
  args.push(...extraArgs, initialUrl);
  return args;
}

export async function launchChrome({
  chromePath,
  profileDir,
  extensions = [],
  headless = true,
  hostResolverRules,
  ignoreCertErrors = false,
  extraArgs = [],
  initialUrl = 'about:blank',
  env = process.env,
  startupTimeout = 25_000,
}) {
  await mkdir(profileDir, { recursive: true });
  const args = buildChromeArgs({
    profileDir,
    extensions,
    headless,
    hostResolverRules,
    ignoreCertErrors,
    extraArgs,
    initialUrl,
  });
  const child = spawn(chromePath, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => {
    stderr = (stderr + String(chunk)).slice(-8000);
  });
  child.on('error', error => {
    stderr = (stderr + '\n' + error.message).slice(-8000);
  });

  let cdp;
  try {
    const endpoint = await until(
      async () => {
        if (child.exitCode !== null) {
          throw new Error(`Chrome exited prematurely (${child.exitCode}):\n${stderr}`);
        }
        const [port, path] = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8'))
          .trim()
          .split('\n');
        return port && path ? `ws://127.0.0.1:${port}${path}` : null;
      },
      'Chrome DevToolsActivePort',
      startupTimeout,
    );
    const port = new URL(endpoint).port;
    const browser = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    cdp = await connectCdp(browser.webSocketDebuggerUrl ?? endpoint);

    const close = async () => {
      if (cdp) {
        await cdp.call('Browser.close').catch(() => {});
        cdp.close();
        cdp = undefined;
      }
      await stopProcess(child);
    };

    return {
      process: child,
      cdp,
      endpoint: browser.webSocketDebuggerUrl ?? endpoint,
      browser,
      getStderr: () => stderr,
      close,
    };
  } catch (error) {
    if (cdp) cdp.close();
    await stopProcess(child);
    if (stderr) console.error('Chrome stderr:\n' + stderr);
    throw error;
  }
}

export async function createHarnessReport({ name, artifactsDir }) {
  const dir = artifactsDir ? resolve(artifactsDir) : undefined;
  if (dir) await mkdir(dir, { recursive: true });
  const startedAt = Date.now();
  const steps = [];
  const artifacts = [];
  const metadata = { name, platform: process.platform, node: process.versions.node };

  return {
    dir,
    setMeta(key, value) {
      metadata[key] = value;
    },
    async step(label, fn) {
      const start = Date.now();
      try {
        const detail = await fn();
        steps.push({ label, status: 'passed', durationMs: Date.now() - start, ...(detail ? { detail } : {}) });
        console.log(`PASS [${name}] ${label} (${Date.now() - start}ms)`);
        return detail;
      } catch (error) {
        steps.push({
          label,
          status: 'failed',
          durationMs: Date.now() - start,
          error: error instanceof Error ? error.message : String(error),
        });
        console.error(`FAIL [${name}] ${label}: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    },
    async saveArtifact(relativePath, content) {
      if (!dir) return undefined;
      const target = join(dir, relativePath);
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, content);
      artifacts.push(relativePath);
      return target;
    },
    async finalize({ passed, error } = {}) {
      const summary = {
        ...metadata,
        passed: Boolean(passed),
        durationMs: Date.now() - startedAt,
        steps,
        artifacts,
        ...(error ? { error: error instanceof Error ? error.message : String(error) } : {}),
      };
      if (dir) {
        await writeFile(join(dir, 'proof.json'), JSON.stringify(summary, null, 2) + '\n');
      }
      return summary;
    },
  };
}

export async function cleanupDir(dir) {
  if (!dir) return;
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
