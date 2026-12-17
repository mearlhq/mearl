import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  cleanupDir,
  createHarnessReport,
  createIsolatedEnv,
  generateExtensionKey,
  launchChrome,
  nativeHostDir,
  resolveChromePath,
  stopProcess,
  until,
} from './harness/index.mjs';
import { startInteractionLab } from './harness/interaction-lab.mjs';

if (process.platform === 'win32') {
  throw new Error('verify-browser-e2e.mjs uses POSIX Native Messaging and Unix sockets. Use smoke-windows.mjs on Windows.');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const builtExtension = join(root, 'packages/extension/dist_chrome');
const nativeHostEntry = join(root, 'packages/native-host/dist/index.js');
const clientEntry = join(root, 'packages/client/dist/bin.js');
const mcpEntry = join(root, 'packages/mcp-server/dist/index.js');
const cloudServerEntry = join(root, 'packages/cloud/cloud-server/dist/cli.js');
const cloudConnectorEntry = join(root, 'packages/cloud/cloud-connector/dist/cli.js');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chrome: { type: 'string' },
    artifacts: { type: 'string' },
    headed: { type: 'boolean', default: false },
  },
});

const chromePath = resolveChromePath(values.chrome ?? positionals[0], { requireExtensions: true });
const report = await createHarnessReport({ name: 'browser-e2e', artifactsDir: values.artifacts });
report.setMeta('chromePath', chromePath);

// Keep socket paths short on macOS/Linux (Unix socket limit is ~104 bytes).
const workspace = await mkdtemp('/tmp/mearl-e2e-');
// Cross the extension's 256 KiB chunk boundary with a short final chunk.
const uploadBytes = 256 * 1024 + 1;
const children = [];
let lab;
let chrome;

function runCli(env, args, { input, timeout = 30_000 } = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = execFile(
      process.execPath,
      [clientEntry, ...args],
      {
        env,
        encoding: 'utf8',
        timeout,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const details = [stdout, stderr].filter(Boolean).join('\n').trim();
          rejectRun(new Error(`CLI failed: mearl ${args.join(' ')}\n${details || error.message}`, { cause: error }));
          return;
        }
        resolveRun(stdout.trim());
      },
    );
    if (input !== undefined) {
      child.stdin.end(input);
    } else {
      child.stdin.end();
    }
  });
}

async function cliJson(env, action, payload, extraArgs = []) {
  const args = [action, '--compact', ...extraArgs];
  if (payload !== undefined) args.push('--payload', JSON.stringify(payload));
  const raw = await runCli(env, args);
  return JSON.parse(raw);
}

async function allocateFreePort() {
  const server = createNetServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolveClose => server.close(resolveClose));
  return port;
}

function extractRefFromText(snapshotText, label, role) {
  for (const line of String(snapshotText ?? '').split('\n')) {
    if (!line.includes(label)) continue;
    if (role && !line.toLowerCase().includes(role.toLowerCase())) continue;
    const match = line.match(/@e\d+/);
    if (match) return match[0];
  }
  return undefined;
}

function extractRefFromEffects(observation, label) {
  const effects = observation?.effects;
  if (!effects) return undefined;
  const buckets = [
    ...(effects.controls ?? []),
    ...(effects.notifications ?? []),
    ...(effects.dialogs ?? []),
    ...(effects.texts ?? []),
  ];
  for (const item of buckets) {
    const text = `${item.name ?? ''} ${item.text ?? ''} ${item.label ?? ''}`;
    if (text.includes(label) && item.ref) return item.ref;
  }
  return undefined;
}

function assertValidPng(buffer, label) {
  assert.ok(buffer.length > 64, `${label}: PNG buffer too small (${buffer.length})`);
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${label}: invalid PNG signature`);
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  assert.ok(width > 0 && height > 0, `${label}: invalid PNG dimensions ${width}x${height}`);
  return { width, height, bytes: buffer.length };
}

async function runInteractionLabSuite({ mode, env, browserArg, origin, uploadFile, screenshotPath }) {
  const invoke = (action, payload, extraArgs = []) =>
    cliJson(env, action, payload, [...browserArg, ...extraArgs]);
  const pageEval = async (tabId, expression) => (await invoke('page_eval', { tabId, expression })).result;

  // Activate the tab so headless Linux Chrome composites frames for CDP Page.captureScreenshot.
  const opened = await invoke('tab_open', { url: origin + '/', active: true });
  const tabId = opened.tabId;
  assert.equal(typeof tabId, 'number', `${mode}: tab_open must return numeric tabId`);

  // 1. Controlled Form via @eN refs from page_snapshot
  const snapshot = await invoke('page_snapshot', { tabId, mode: 'interactive' });
  assert.ok(typeof snapshot.snapshot === 'string' && snapshot.snapshot.length > 0, `${mode}: non-empty snapshot`);
  const queryRef = extractRefFromText(snapshot.snapshot, 'Search Query');
  const submitRef = extractRefFromText(snapshot.snapshot, 'Submit Query', 'button');
  assert.ok(queryRef, `${mode}: Search Query ref missing from snapshot`);
  assert.ok(submitRef, `${mode}: Submit Query ref missing from snapshot`);

  await invoke('page_type', { tabId, selector: queryRef, text: 'mearl-e2e', observe: { network: false } });
  await invoke('page_click', { tabId, selector: submitRef, observe: { network: false } });
  assert.equal(await pageEval(tabId, "document.getElementById('form-status').textContent"), 'submitted:mearl-e2e:low');

  // 2. Multiline contenteditable without premature Enter submission
  const multiline = 'Line 1\nLine 2\nLine 3';
  await invoke('page_type', {
    tabId,
    selector: '#multiline-editor',
    text: multiline,
    clearFirst: true,
    observe: { network: false },
  });
  await invoke('page_click', { tabId, selector: '#save-note', observe: { network: false } });
  assert.equal(
    await pageEval(tabId, "document.getElementById('editor-submit-guard').textContent"),
    'no-premature-enter',
    `${mode}: multiline contenteditable typing must not dispatch bare Enter submit`,
  );
  assert.equal(
    await pageEval(tabId, "document.getElementById('note-output').textContent"),
    multiline,
    `${mode}: multiline contenteditable must preserve all lines`,
  );
  const copyClick = await invoke('page_click', {
    tabId,
    selector: '#copy-share-link',
    captureClipboard: true,
    observe: { network: false },
  });
  assert.deepEqual(
    copyClick?.action?.data?.clipboard,
    {
      text: 'https://lab.example/shared/release-42',
      source: 'clipboard-writeText',
    },
    `${mode}: captureClipboard should return text written during page_click`,
  );

  // 3. Deep Overlay / Portal ARIA menuitem via delta observation @eN ref
  const openMenuResult = await invoke('page_click', {
    tabId,
    selector: '#open-menu',
    observe: { network: false },
  });
  let canaryRef = extractRefFromEffects(openMenuResult.observation, 'Deploy Canary');
  if (!canaryRef) {
    const querySnap = await invoke('page_snapshot', {
      tabId,
      query: { text: 'Deploy Canary', role: 'menuitem' },
    });
    canaryRef = extractRefFromText(querySnap.snapshot, 'Deploy Canary');
  }
  assert.ok(canaryRef, `${mode}: Deploy Canary ARIA menuitem ref must resolve`);
  await invoke('page_click', { tabId, selector: canaryRef, observe: { network: false } });
  assert.equal(
    await pageEval(tabId, "document.getElementById('menu-result').textContent"),
    'selected:canary',
    `${mode}: clicking deep overlay ARIA menuitem via @eN ref`,
  );

  // 4. Shadow DOM interactive control via snapshot ref
  const shadowQuery = await invoke('page_snapshot', { tabId, query: { text: 'Shadow Ping', role: 'button' } });
  const shadowRef = extractRefFromText(shadowQuery.snapshot, 'Shadow Ping');
  assert.ok(shadowRef, `${mode}: Shadow DOM button must appear in snapshot`);
  await invoke('page_click', { tabId, selector: shadowRef, observe: { network: false } });
  assert.equal(
    await pageEval(tabId, "document.getElementById('shadow-host').shadowRoot.getElementById('shadow-status').textContent"),
    'shadow-pong',
    `${mode}: Shadow DOM button click`,
  );

  // 5. Same-origin iframe discovery
  const framesResult = await invoke('page_frames', { tabId });
  const frames = framesResult.frames ?? [];
  assert.ok(
    frames.some(frame => String(frame.url ?? '').includes('/frame.html')),
    `${mode}: page_frames must include /frame.html`,
  );

  // 6. File upload (chunked `files` transfer on Extension, direct `filePaths` on pinned CDP daemon)
  await invoke('page_upload', {
    tabId,
    selector: '#file-upload',
    ...(mode === 'cdp' ? { filePaths: [uploadFile] } : { files: [{ filePath: uploadFile }] }),
    observe: { network: false },
  });
  assert.equal(
    await pageEval(tabId, "document.getElementById('upload-status').textContent"),
    `uploaded:sample.mp4:${uploadBytes}:video/mp4`,
    `${mode}: the change handler must see the uploaded filename, byte count and video MIME type`,
  );

  // 7. Keyboard press
  await invoke('page_type', { tabId, selector: '#shortcut-input', text: 'hello', observe: { network: false } });
  await invoke('page_press', { tabId, key: 'Enter', observe: { network: false } });
  assert.equal(
    await pageEval(tabId, "document.getElementById('shortcut-status').textContent"),
    'enter:hello',
    `${mode}: page_press Enter`,
  );

  // 8. Screenshot output + valid PNG check
  await runCli(env, [
    'page_screenshot',
    ...browserArg,
    '--payload',
    JSON.stringify({ tabId }),
    '--output',
    screenshotPath,
  ]);
  const pngMeta = assertValidPng(await readFile(screenshotPath), `${mode} screenshot`);

  // 9. Network capture + Fetch mock + in-place mock update + SPA route (Extension)
  if (mode === 'extension') {
    await invoke('tab_checkpoint', { tabId });
    await invoke('page_click', { tabId, selector: '#fetch-data' });
    await until(
      async () => (await pageEval(tabId, "document.getElementById('api-output').textContent")).includes('"source":"live"'),
      'live /api/items fetch',
      10_000,
    );
    const captured = await invoke('get_requests', { tabId, filter: '/api/items', count: 5 });
    const reqList = captured.requests ?? [];
    assert.ok(
      reqList.some(item => String(item.url ?? '').includes('/api/items')),
      `${mode}: get_requests must capture /api/items`,
    );

    // Enable Fetch mock v1
    await invoke('set_mock', {
      tabId,
      apiName: '/api/items',
      mockData: { source: 'mock-v1', count: 10 },
      enabled: true,
    });
    await invoke('page_click', { tabId, selector: '#fetch-data' });
    await until(
      async () => (await pageEval(tabId, "document.getElementById('api-output').textContent")).includes('"source":"mock-v1"'),
      'mock-v1 /api/items response',
      10_000,
    );

    // Update Fetch patterns in place (add second mock + update first mock without dropping interception)
    await invoke('set_mock', {
      tabId,
      apiName: '/api/other',
      mockData: { source: 'other' },
      enabled: true,
    });
    await invoke('set_mock', {
      tabId,
      apiName: '/api/items',
      mockData: { source: 'mock-v2', count: 20 },
      enabled: true,
    });
    await invoke('page_click', { tabId, selector: '#fetch-data' });
    await until(
      async () => (await pageEval(tabId, "document.getElementById('api-output').textContent")).includes('"source":"mock-v2"'),
      'mock-v2 in-place updated response',
      10_000,
    );

    // Disable mocks and verify SPA pushState + delayed fetch settles to live detail response
    await invoke('set_mock', { tabId, apiName: '/api/items', enabled: false });
    await invoke('set_mock', { tabId, apiName: '/api/other', enabled: false });
    await invoke('page_click', { tabId, selector: '#spa-nav' });
    await until(
      async () => {
        const spa = await pageEval(tabId, "document.getElementById('spa-status').textContent");
        const api = await pageEval(tabId, "document.getElementById('api-output').textContent");
        return spa === 'route:/spa/detail' && api.includes('"view":"detail"') && api.includes('"source":"live"');
      },
      'SPA pushState and delayed live fetch',
      10_000,
    );
  }

  return { tabId, pngMeta };
}

async function runMcpStdioSmoke({ env, browserId, tabId }) {
  const child = spawn(process.execPath, [mcpEntry], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  let buffer = '';
  const pending = new Map();
  let nextId = 0;

  child.stderr.on('data', chunk => {
    stderr = (stderr + String(chunk)).slice(-4000);
  });
  child.stdout.on('data', chunk => {
    buffer += String(chunk);
    while (buffer.includes('\n')) {
      const idx = buffer.indexOf('\n');
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const { resolve, reject, timer } = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    }
  });

  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP stdio timed out on ${method}:\n${stderr}`));
      }, 20_000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  try {
    const init = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mearl-harness', version: '1.0.0' },
    });
    assert.ok(init.serverInfo?.name, 'MCP initialize must return serverInfo');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const { tools } = await rpc('tools/list');
    const names = new Set(tools.map(tool => tool.name));
    for (const required of ['browser_manage', 'browser_tab', 'browser_page_snapshot', 'browser_page_eval']) {
      assert.ok(names.has(required), `MCP tools/list missing ${required}`);
    }

    const browsersRes = await rpc('tools/call', {
      name: 'browser_manage',
      arguments: { operation: 'list' },
    });
    assert.notEqual(browsersRes.isError, true, JSON.stringify(browsersRes));
    const browsersText = browsersRes.content?.map(part => part.text ?? '').join('') ?? '';
    assert.ok(
      browsersText.includes(browserId),
      `MCP browser_manage list did not include ${browserId}: ${browsersText}`,
    );

    const evalRes = await rpc('tools/call', {
      name: 'browser_page_eval',
      arguments: { browser: browserId, tabId, expression: 'document.title' },
    });
    assert.notEqual(evalRes.isError, true, JSON.stringify(evalRes));
    const evalText = evalRes.content?.map(part => part.text ?? '').join('') ?? '';
    assert.ok(evalText.includes('Mearl Interaction Lab'), `MCP browser_page_eval unexpected result: ${evalText}`);
    return { toolCount: tools.length };
  } finally {
    await stopProcess(child);
  }
}

async function runCloudLoopbackSmoke({ connectorEnv, expectedOrigin }) {
  const cloudHome = join(workspace, 'cloud-home');
  await mkdir(cloudHome, { recursive: true });
  const cloudEnv = createIsolatedEnv(cloudHome);
  const connectorPort = await allocateFreePort();
  const agentPort = await allocateFreePort();
  const token = randomBytes(12).toString('hex');
  const connectorUrl = `ws://127.0.0.1:${connectorPort}/ws?token=${token}`;
  const agentUrl = `ws://127.0.0.1:${agentPort}/ws?token=${token}`;

  const serverChild = spawn(
    process.execPath,
    [
      cloudServerEntry,
      'start',
      '--foreground',
      '--port',
      String(connectorPort),
      '--agent-port',
      String(agentPort),
      '--token',
      token,
    ],
    { env: cloudEnv, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(serverChild);
  let serverLog = '';
  serverChild.stdout.on('data', chunk => { serverLog = (serverLog + String(chunk)).slice(-4000); });
  serverChild.stderr.on('data', chunk => { serverLog = (serverLog + String(chunk)).slice(-4000); });

  await until(
    () => {
      if (serverChild.exitCode !== null) throw new Error(`cloud-server exited early:\n${serverLog}`);
      return serverLog.includes(String(agentPort));
    },
    'cloud-server startup',
    15_000,
  );

  const connectorChild = spawn(
    process.execPath,
    [
      cloudConnectorEntry,
      connectorUrl,
      '--foreground',
      '--connector-id',
      'e2e-connector',
      '--name',
      'E2E Connector',
      '--fail-fast',
    ],
    { env: connectorEnv, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(connectorChild);
  let connectorLog = '';
  connectorChild.stdout.on('data', chunk => { connectorLog = (connectorLog + String(chunk)).slice(-4000); });
  connectorChild.stderr.on('data', chunk => { connectorLog = (connectorLog + String(chunk)).slice(-4000); });

  let lastList;
  try {
    const remoteBrowser = await until(
      async () => {
        if (connectorChild.exitCode !== null) {
          throw new Error(`cloud-connector exited early:\n${connectorLog}`);
        }
        const list = await cliJson(cloudEnv, 'browser_list', undefined, [
          '--server',
          agentUrl,
          '--connector',
          'e2e-connector',
          '--timeout',
          '8',
        ]);
        lastList = list;
        const match = (list.browsers ?? []).find(
          item =>
            item.status === 'connected' &&
            item.source?.kind === 'remote' &&
            item.source?.connectorId === 'e2e-connector',
        );
        return match ?? null;
      },
      'cloud-connector registration with cloud-server',
      20_000,
    ).catch(error => {
      throw new Error(
        `${error.message}\nlast browser_list=${JSON.stringify(lastList)}\nserverLog=${serverLog}\nconnectorLog=${connectorLog}`,
        { cause: error },
      );
    });

    const tabs = await cliJson(cloudEnv, 'tab_list', {}, ['--server', agentUrl, '--browser', remoteBrowser.browserId]);
    const labTab = (tabs.tabs ?? []).find(tab => String(tab.url ?? '').startsWith(expectedOrigin));
    assert.ok(labTab, 'Cloud tab_list must see the live Interaction Lab tab');

    const evaluated = await cliJson(
      cloudEnv,
      'page_eval',
      { tabId: labTab.tabId, expression: 'location.origin' },
      ['--server', agentUrl, '--browser', remoteBrowser.browserId],
    );
    assert.equal(evaluated.result, expectedOrigin);
    return { remoteBrowserId: remoteBrowser.browserId, tabId: labTab.tabId };
  } finally {
    await stopProcess(connectorChild);
    await stopProcess(serverChild);
  }
}

let passed = false;
let failure;
try {
  lab = await startInteractionLab();
  const uploadFile = join(workspace, 'sample.mp4');
  await writeFile(uploadFile, Buffer.alloc(uploadBytes));

  // Prepare isolated Extension + Native Host environment
  const extHome = join(workspace, 'ext-home');
  const extDir = join(workspace, 'extension');
  const chromeProfile = join(workspace, 'chrome-profile');
  await mkdir(extHome, { recursive: true });
  await mkdir(chromeProfile, { recursive: true });
  await cp(builtExtension, extDir, { recursive: true });

  const { base64, id: extensionId } = generateExtensionKey();
  const manifestPath = join(extDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.key = base64;
  await writeFile(manifestPath, JSON.stringify(manifest));

  const extEnv = createIsolatedEnv(extHome);

  await report.step('register-native-host-and-launch-chrome', async () => {
    execFileSync(process.execPath, [nativeHostEntry, '--init', '--extension-id', extensionId], {
      env: extEnv,
      encoding: 'utf8',
      timeout: 20_000,
    });
    await symlink(nativeHostDir(extHome), join(chromeProfile, 'NativeMessagingHosts'));
    chrome = await launchChrome({
      chromePath,
      profileDir: chromeProfile,
      extensions: [extDir],
      headless: !values.headed,
      env: extEnv,
    });
    report.setMeta('chromeVersion', chrome.browser.Browser);
    return { extensionId, chrome: chrome.browser.Browser };
  });

  const extBrowser = await report.step('extension-native-host-handshake', async () => {
    const optionsUrl = `chrome-extension://${extensionId}/${manifest.options_ui.page}`;
    const { targetId } = await chrome.cdp.call('Target.createTarget', { url: optionsUrl });
    const { sessionId } = await chrome.cdp.call('Target.attachToTarget', { targetId, flatten: true });
    await until(
      async () => {
        const res = await chrome.cdp.call(
          'Runtime.evaluate',
          {
            expression: `(async()=>await chrome.runtime.sendMessage({action:'getAgentStatus'}))()`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        );
        return res.result?.value?.status?.connected === true;
      },
      'Extension Native Messaging connection',
      20_000,
    );

    const discovered = await until(
      async () => {
        const list = await cliJson(extEnv, 'browser_list', undefined, ['--local', '--timeout', '8']);
        const matches = (list.browsers ?? []).filter(
          b => b.status === 'connected' && b.transport === 'extension',
        );
        return matches.length > 0 ? matches[0] : null;
      },
      'CLI browser_list discovery of real extension',
      20_000,
    );
    return { browserId: discovered.browserId, extensionVersion: discovered.extensionVersion };
  });

  const extSuite = await report.step('extension-transport-interaction-lab', async () => {
    const screenshotPath = join(workspace, 'extension-lab.png');
    const result = await runInteractionLabSuite({
      mode: 'extension',
      env: extEnv,
      browserArg: ['--browser', extBrowser.browserId],
      origin: lab.origin,
      uploadFile,
      screenshotPath,
    });
    await report.saveArtifact('extension-lab.png', await readFile(screenshotPath));
    return result;
  });

  await report.step('sdk-run-script-worker', async () => {
    const scriptOut = await runCli(
      extEnv,
      ['run', '--browser', extBrowser.browserId],
      {
        input: `
          const { tabs } = await mearl.tabList();
          const target = tabs.find(t => t.tabId === ${extSuite.tabId});
          const { result } = await mearl.pageEval({ tabId: target.tabId, expression: 'document.title' });
          console.log(JSON.stringify({ count: tabs.length, title: result }));
        `,
      },
    );
    const parsed = JSON.parse(scriptOut);
    assert.ok(parsed.count >= 1);
    assert.equal(parsed.title, 'Mearl Interaction Lab');
    return parsed;
  });

  await report.step('mcp-server-stdio-roundtrip', async () =>
    runMcpStdioSmoke({ env: extEnv, browserId: extBrowser.browserId, tabId: extSuite.tabId }),
  );

  await report.step('cloud-loopback-roundtrip', async () =>
    runCloudLoopbackSmoke({ connectorEnv: extEnv, expectedOrigin: lab.origin }),
  );

  await report.step('extension-transport-release', async () => {
    const released = await cliJson(extEnv, 'browser_manage', { operation: 'release' }, [
      '--browser',
      extBrowser.browserId,
    ]);
    assert.equal(released.released, true);
    return released;
  });

  // CDP transport parity on the same real Chrome instance
  await report.step('cdp-transport-interaction-lab-parity', async () => {
    const cdpHome = join(workspace, 'cdp-home');
    await mkdir(cdpHome, { recursive: true });
    const cdpEnv = createIsolatedEnv(cdpHome);
    const endpointFile = join(cdpHome, 'cdp-endpoint');
    await writeFile(endpointFile, chrome.endpoint, { mode: 0o600 });

    const daemon = spawn(
      process.execPath,
      [nativeHostEntry, '--daemon', '--skip-browser-registration', '--cdp-endpoint-file', endpointFile],
      { env: cdpEnv, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    children.push(daemon);
    let daemonLog = '';
    daemon.stdout.on('data', chunk => { daemonLog = (daemonLog + String(chunk)).slice(-3000); });
    daemon.stderr.on('data', chunk => { daemonLog = (daemonLog + String(chunk)).slice(-3000); });

    const socketPath = join(cdpHome, `mearl-agent-${daemon.pid}.sock`);
    const cdpCliEnv = { ...cdpEnv, MEARL_SOCKET_PATH: socketPath };
    try {
      await until(
        async () => {
          if (daemon.exitCode !== null) throw new Error(`CDP daemon exited early:\n${daemonLog}`);
          return (await cliJson(cdpCliEnv, 'tab_list'))?.tabs;
        },
        'CDP daemon IPC readiness',
        15_000,
      );

      const screenshotPath = join(workspace, 'cdp-lab.png');
      const result = await runInteractionLabSuite({
        mode: 'cdp',
        env: cdpCliEnv,
        browserArg: [],
        origin: lab.origin,
        uploadFile,
        screenshotPath,
      });
      await report.saveArtifact('cdp-lab.png', await readFile(screenshotPath));

      const released = await cliJson(cdpCliEnv, 'browser_manage', { operation: 'release' });
      assert.equal(released.released, true);
      return result;
    } finally {
      await stopProcess(daemon);
    }
  });

  passed = true;
} catch (error) {
  failure = error;
  if (chrome) {
    await report.saveArtifact('chrome-stderr.log', chrome.getStderr());
  }
  throw error;
} finally {
  for (const child of children.reverse()) {
    await stopProcess(child);
  }
  if (chrome) await chrome.close();
  if (lab) await lab.close();
  const summary = await report.finalize({ passed, error: failure });
  console.log(JSON.stringify({ passed: summary.passed, durationMs: summary.durationMs, steps: summary.steps.length }));
  await cleanupDir(workspace);
}
