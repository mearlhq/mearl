import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { connectCdp as connect, until } from './harness/index.mjs';

// Registration and Chrome are confined to an ephemeral GitHub-hosted Windows runner.
assert.equal(process.platform, 'win32');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.ok(process.env.RUNNER_TEMP);
const mode = process.env.SMOKE_MODE === 'candidate' ? 'candidate' : 'published';
const version = process.env.SMOKE_VERSION;
if (mode === 'published') {
  assert.match(version ?? '', /^\d+\.\d+\.\d+-beta\.\d+$/);
} else {
  assert.match(version ?? '', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
}
const runtime = resolve(process.env.SMOKE_RUNTIME);
const extension = resolve(process.env.SMOKE_EXTENSION);
const chromePath = resolve(process.env.SMOKE_CHROME);
const directory = join(process.env.RUNNER_TEMP, 'mearl-windows-smoke');
const profile = join(directory, 'profile');
await mkdir(profile, { recursive: true });
const require = createRequire(join(runtime, 'package.json'));
const nativePath = require.resolve('@mearl/native-host');
const nativeCommand = require.resolve('@mearl/native-host/runtime');
const { uninstallNativeHost, resolveHostDir } = await import(pathToFileURL(nativePath));
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
const extensionVersion = manifest.version_name ?? manifest.version;
assert.equal(extensionVersion, version);
for (const name of ['setup', 'native-host', 'client']) {
  const installed = JSON.parse(await readFile(join(runtime, `node_modules/@mearl/${name}/package.json`), 'utf8'));
  assert.equal(installed.version, version, `Installed version: ${name}`);
}
const installationSite = JSON.parse(
  await readFile(new URL('../packages/preset/installation-site.json', import.meta.url), 'utf8'),
);
const extensionId = installationSite.extensionId;
const extensionIds = [extensionId, installationSite.edgeExtensionId, installationSite.crxExtensionId];
const hosts = ['ai.mearl.skills', 'ai.mearl.mcp'];
const proof = {
  mode, version, platform: process.platform, packageInstallWithoutRegistration: false,
  registration: false, chromeHandshake: false, mcpHandshake: false, cliTransport: false,
  pageInteraction: false, cleanup: false,
};
let chrome;
let cdp;
let fixtureServer;
let installationAttempted = false;
const failures = [];

function cli(...args) {
  return new Promise((resolveCli, rejectCli) => {
    execFile(
      process.execPath,
      [join(runtime, 'node_modules/@mearl/client/dist/bin.js'), ...args],
      { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          rejectCli(new Error(`${error.message}\n${stderr || stdout}`.trim(), { cause: error }));
          return;
        }
        try {
          resolveCli(JSON.parse(stdout));
        } catch (parseError) {
          rejectCli(new Error(`Invalid CLI JSON: ${stdout}`, { cause: parseError }));
        }
      },
    );
  });
}

try {
  // npm lifecycle scripts have run. A package-only install must leave these paths untouched.
  for (const host of hosts) {
    const query = spawn('reg', ['query', `HKCU\\SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\${host}`], { stdio: 'ignore' });
    assert.notEqual((await once(query, 'exit'))[0], 0, `Existing registration: ${host}`);
  }
  for (const host of hosts) {
    assert.equal(existsSync(join(resolveHostDir(), `${host}.json`)), false, `Existing manifest: ${host}`);
    assert.equal(existsSync(join(resolveHostDir(), `${host}-launcher.cmd`)), false, `Existing launcher: ${host}`);
  }
  proof.packageInstallWithoutRegistration = true;
  installationAttempted = true;
  execFileSync(process.execPath, [nativeCommand, '--init'], { timeout: 30_000, stdio: 'inherit' });
  for (const host of hosts) {
    const file = join(resolveHostDir(), `${host}.json`);
    const registered = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(registered.name, host);
    assert.deepEqual(
      registered.allowed_origins,
      extensionIds.map(id => `chrome-extension://${id}/`),
    );
    assert.match(registered.path, /-launcher\.cmd$/);
    const query = execFileSync('reg', ['query', `HKCU\\SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\${host}`, '/ve'], { encoding: 'utf8' });
    assert.ok(query.includes(file), `Registry path does not match ${host}`);
  }
  proof.registration = true;
  chrome = spawn(chromePath, [
    '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, 'about:blank',
  ], { stdio: 'ignore' });
  chrome.on('error', error => console.error(error));
  const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0], 'Chrome debugging port');
  const browser = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  proof.chrome = browser.Browser;
  cdp = await connect(browser.webSocketDebuggerUrl);
  const { targetId } = await cdp.call('Target.createTarget', { url: `chrome-extension://${extensionId}/src/pages/options/index.html` });
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  const status = await until(async () => {
    const result = await cdp.call('Runtime.evaluate', {
      expression: `(async()=>({version:chrome.runtime.getManifest().version_name||chrome.runtime.getManifest().version,status:await chrome.runtime.sendMessage({action:'getAgentStatus'})}))()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    const value = result.result.value;
    return value?.status?.status?.connected && value;
  }, 'Native Messaging handshake');
  assert.equal(status.version, version);
  assert.equal(status.status.status.nativeHostVersion, version);
  proof.chromeHandshake = true;
  // The Native Messaging handshake precedes Agent access negotiation and browser discovery.
  const connected = await until(async () => {
    const { browsers } = await cli('browser_list');
    const matches = browsers.filter(browser => browser.status === 'connected' && browser.extensionVersion === version && browser.nativeHostVersion === version);
    return matches.length ? matches : undefined;
  }, 'CLI discovery of the matching Chrome extension');
  assert.equal(connected.length, 1);
  const tabs = await cli('tab_list', '--browser', connected[0].browserId);
  assert.ok(Array.isArray(tabs.tabs) && tabs.tabs.length > 0, 'CLI did not receive Chrome tabs');
  proof.cliTransport = true;
  fixtureServer = createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<title>Windows Smoke</title><button id="go">Go</button><span id="out">idle</span><script>document.getElementById("go").onclick=()=>{document.getElementById("out").textContent="clicked"};</script>');
  });
  fixtureServer.listen(0, '127.0.0.1');
  await once(fixtureServer, 'listening');
  const fixtureUrl = `http://127.0.0.1:${fixtureServer.address().port}/`;
  const opened = await cli('tab_open', '--browser', connected[0].browserId, '--payload', JSON.stringify({ url: fixtureUrl }));
  assert.equal(typeof opened.tabId, 'number', 'Windows CLI tab_open failed');
  await cli('page_click', '--browser', connected[0].browserId, '--payload', JSON.stringify({ tabId: opened.tabId, selector: '#go', observe: { network: false } }));
  const evaluated = await cli('page_eval', '--browser', connected[0].browserId, '--payload', JSON.stringify({ tabId: opened.tabId, expression: "document.getElementById('out').textContent" }));
  assert.equal(evaluated.result, 'clicked', 'Windows CLI page_click + page_eval roundtrip failed');
  proof.pageInteraction = true;
  const mcp = await cdp.call('Runtime.evaluate', {
    expression: `(new Promise(resolve => {
      const port = chrome.runtime.connectNative('ai.mearl.mcp');
      const timeout = setTimeout(() => {
        resolve({ error: 'MCP Native Messaging handshake timed out' });
        port.disconnect();
      }, 5000);
      port.onDisconnect.addListener(() => {
        clearTimeout(timeout);
        resolve({ error: chrome.runtime.lastError?.message ?? 'MCP Native Messaging closed' });
      });
      port.onMessage.addListener(message => {
        if (message.type !== 'pong') return;
        clearTimeout(timeout);
        resolve({ version: message.version });
        port.disconnect();
      });
      port.postMessage({ type: 'ping', version: chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version,
        browserId: 'windows-smoke-mcp', browserName: 'Smoke test', checkForUpdates: false, agentAccessProtocol: 1 });
    }))`,
    awaitPromise: true, returnByValue: true,
  }, sessionId);
  assert.ok(!mcp.exceptionDetails, mcp.exceptionDetails?.text);
  assert.equal(mcp.result.value?.version, version, mcp.result.value?.error);
  proof.mcpHandshake = true;
} catch (error) {
  failures.push(error);
} finally {
  fixtureServer?.close();
  if (cdp) {
    await cdp.call('Browser.close').catch(() => {});
    cdp.close();
  }
  try {
    if (chrome && chrome.exitCode === null) {
      await until(() => chrome.exitCode !== null, 'Chrome shutdown', 10_000).catch(() => {
        try { execFileSync('taskkill', ['/pid', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }); }
        catch (error) { if (chrome.exitCode === null) throw error; }
      });
      await until(() => chrome.exitCode !== null, 'Chrome process exit', 5_000);
    }
  } catch (error) { failures.push(error); }
  // Each mode is cleaned independently so one failure does not leave the other behind.
  if (installationAttempted) {
    let removed = true;
    for (const [index, mode] of ['skills', 'mcp'].entries()) {
      try {
        assert.equal(await uninstallNativeHost({ mode, silent: true }), true);
        const host = hosts[index];
        const query = spawn('reg', ['query', `HKCU\\SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\${host}`], { stdio: 'ignore' });
        assert.notEqual((await once(query, 'exit'))[0], 0, `Registration survived cleanup: ${host}`);
        assert.equal(existsSync(join(resolveHostDir(), `${host}.json`)), false);
        assert.equal(existsSync(join(resolveHostDir(), `${host}-launcher.cmd`)), false);
      } catch (error) { removed = false; failures.push(error); }
    }
    proof.cleanup = removed;
  }
  proof.passed = failures.length === 0 && proof.packageInstallWithoutRegistration && proof.registration &&
    proof.chromeHandshake && proof.mcpHandshake && proof.cliTransport && proof.pageInteraction && proof.cleanup;
  if (failures.length) proof.errors = failures.map(error => error.message);
  await writeFile(join(directory, 'proof.json'), JSON.stringify(proof, null, 2) + '\n');
  console.log(JSON.stringify(proof));
}
if (failures.length) throw new AggregateError(failures, 'Windows runtime smoke failed');
