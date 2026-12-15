import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveChromePath, until } from './harness/index.mjs';

if (process.platform === 'win32') throw new Error('The fixture uses POSIX Unix sockets');
const chrome = resolveChromePath(process.argv[2]);
const directory = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'mearl-rt-'));
const capabilities = join(directory, 'capabilities');
const profile = join(directory, 'chrome');
const fixtureRequests = [];
const fixture = createServer((request, response) => {
  fixtureRequests.push(request.url);
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end('<title>PageRuntime fixture</title><main>Local synthetic fixture</main>');
});
const children = [];
const cleanups = [];

function spawnFixture(command, args) {
  const child = spawn(command, args, {
    env: { ...process.env, HOME: directory, CFFIXED_USER_HOME: directory, TMPDIR: directory, MEARL_CAPABILITY_DIR: capabilities },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { child, output: '' };
  const record = text => { state.output = (state.output + text).slice(-3000); };
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  child.on('error', error => record(error.message));
  children.push(state);
  return child;
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  if (await Promise.race([exited.then(() => true), delay(3000, false, { ref: false })])) return;
  child.kill('SIGKILL');
  await exited;
}

const digest = text => createHash('sha256').update(text).digest('hex');

async function installFixture(prepareCapabilitySnapshot) {
  const pageSource = `
    module.exports.install = config => {
      window.__mearlAppProfile__ = config.profile;
      let requestId = 0;
      window.FixtureBridge = {
        request(appId) {
          const id = ++requestId;
          return new Promise(resolve => {
            const onMessage = ({ data }) => {
              if (data?.type !== 'APP_BRIDGE_AUTH_CODE_RESPONSE' || data.requestId !== id) return;
              window.removeEventListener('message', onMessage);
              resolve(data.result.response?.authCode || data.result.error);
            };
            window.addEventListener('message', onMessage);
            window.postMessage({ source: 'mearl-app-bridge', type: 'authCode', requestId: id, payload: { appId } }, '*');
          });
        },
      };
    };
  `;
  const definition = {
    name: 'fixture/demo', label: 'Fixture', appName: 'Fixture', defaultAppVersion: '1.0',
    uaTemplate: { ios: 'FixtureApp/{v} iOS', android: 'FixtureApp/{v} Android' },
    uaTokens: [], globals: {}, bridges: [], activeEvents: [], schemes: [],
    actions: {
      open: [], close: [], title: [], systemInfo: [], protocol: [], noop: [],
      behaviors: { getAuthCode: 'authCode' },
    },
    authorization: { hook: 'fixture.authorization', method: 'getAuthCode' },
    pageRuntime: { id: 'fixture/demo', sha256: digest(pageSource) },
  };
  const nodeSource = `
    const fs = require('node:fs/promises');
    const path = require('node:path');
    module.exports = (_, config) => {
      let sequence = 0;
      const pending = new Map();
      const trace = (event, id) => fs.appendFile(path.join(config.directory, 'bridge.trace'), event + ':' + id + '\\n');
      return {
        catalog: () => ({ namespace: 'fixture', profiles: [${JSON.stringify(definition)}], bindings: { fixture: 'fixture/demo' } }),
        page: () => ${JSON.stringify(pageSource)},
        authorization: () => ({
          start: async payload => ({ browserId: payload.appId + ':' + ++sequence, qrSvg: '<svg/>' }),
          async wait(id, payload) {
            if (!payload.appId.endsWith('-hold')) return { authCode: 'fixture:' + payload.appId };
            const work = new Promise(resolve => pending.set(id, resolve));
            await trace('waiting', id);
            return work;
          },
          async close(id) {
            const resolve = pending.get(id);
            pending.delete(id);
            if (resolve) {
              await trace('closed', id);
              resolve({ authCode: 'late-fixture-result' });
            }
          },
        }),
      };
    };
  `;
  const sha256 = digest(nodeSource);
  const snapshot = await prepareCapabilitySnapshot({
    schemaVersion: 1,
    modules: { fixture: { sha256, byteLength: Buffer.byteLength(nodeSource), config: { directory } } },
    bindings: {
      'app.profileCatalog': { module: 'fixture', handler: 'catalog' },
      'app.pageRuntime': { module: 'fixture', handler: 'page' },
      'fixture.authorization': { module: 'fixture', handler: 'authorization' },
    },
  });
  await mkdir(join(capabilities, 'objects'), { recursive: true });
  await writeFile(join(capabilities, 'objects', sha256 + '.cjs'), nodeSource);
  await writeFile(join(capabilities, 'active-node.json'), JSON.stringify(snapshot));
}

function openCdp(endpoint) {
  const socket = new WebSocket(endpoint);
  const sent = [];
  let nextId = 1_000_000;
  const transport = {
    identity: endpoint,
    send(message) {
      sent.push(JSON.parse(message));
      socket.send(message);
    },
    subscribe(receive, closed) {
      const message = event => receive(String(event.data));
      socket.addEventListener('message', message);
      socket.addEventListener('close', closed);
      return () => {
        socket.removeEventListener('message', message);
        socket.removeEventListener('close', closed);
      };
    },
  };
  const ready = once(socket, 'open');
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => finish(new Error('CDP fixture timed out: ' + method)), 5000);
    function finish(error, result) {
      clearTimeout(timeout);
      socket.removeEventListener('message', reply);
      if (error) reject(error); else resolve(result);
    }
    function reply(event) {
      const message = JSON.parse(String(event.data));
      if (message.id !== id) return;
      finish(message.error && new Error(message.error.message), message.result);
    }
    socket.addEventListener('message', reply);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return { transport, call, ready, sent, close: () => socket.close() };
}

let ipcId = 0;
function request(socketPath, action, data = {}) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    const id = String(++ipcId);
    let output = '';
    const timeout = setTimeout(() => finish(new Error('Desktop IPC timed out: ' + action)), 20_000);
    function finish(error, result) {
      clearTimeout(timeout);
      socket.destroy();
      if (error) reject(error); else resolve(result);
    }
    socket.once('connect', () => socket.write(JSON.stringify({
      id, action, data, transport: 'cdp', controlSource: 'local', protocolVersion: 3,
      deadline: Date.now() + 18_000,
    }) + '\n'));
    socket.once('error', finish);
    socket.on('data', chunk => {
      output += chunk.toString();
      if (!output.includes('\n')) return;
      const reply = JSON.parse(output.split('\n', 1)[0]);
      assert.equal(reply.id, id);
      finish(reply.success ? undefined : new Error(reply.error), reply.data);
    });
  });
}

const evaluate = (invoke, expression) => invoke('page_eval', { expression }).then(result => result.result);
const cleared = [null, 'undefined', 'undefined', false];
const probe = '[window.__mearlAppProfile__ ?? null, typeof FixtureBridge, typeof __mearlCdpAppProfileRelay, navigator.userAgent.includes("FixtureApp/1.0")]';

async function exercise(first, second, url) {
  await first('set_app_profile', { profile: 'fixture', enabled: true, reload: true }).catch(cause => {
    throw new Error(`App Profile reload failed for ${url}`, { cause });
  });
  assert.deepEqual(await evaluate(first, probe), ['fixture', 'object', 'function', true]);
  assert.equal(await evaluate(first, 'FixtureBridge.request("first")'), 'fixture:first');
  await first('page_navigate', { url }).catch(cause => {
    throw new Error(`App Profile navigation failed for ${url}`, { cause });
  });
  assert.equal(await evaluate(first, 'location.href'), url);
  assert.equal(await evaluate(first, 'FixtureBridge.request("second")'), 'fixture:second');
  assert.deepEqual(await evaluate(second, probe), cleared);
}

function trace(event, label) {
  return until(async () => (await readFile(join(directory, 'bridge.trace'), 'utf8')).includes(`${event}:${label}-hold:`), event + ' ' + label, 5000);
}

async function inspectTarget(cdp, targetId) {
  const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
  try {
    return await until(async () => {
      const { result } = await cdp.call('Runtime.evaluate', { expression: probe, returnByValue: true }, sessionId);
      return Array.isArray(result.value) && JSON.stringify(result.value) === JSON.stringify(cleared);
    }, 'removed App profile, relay and UA from original tab', 5000);
  } finally {
    await cdp.call('Target.detachFromTarget', { sessionId });
  }
}

try {
  // Import the published entry only after preparing its isolated capability directory.
  process.env.MEARL_CAPABILITY_DIR = capabilities;
  const installed = process.argv[3] ? await import(pathToFileURL(resolve(process.argv[3])).href) : undefined;
  const prepareCapabilitySnapshot =
    installed?.prepareCapabilitySnapshot ??
    (await import('../packages/preset/dist/index.js')).prepareCapabilitySnapshot;
  await installFixture(prepareCapabilitySnapshot);
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const origin = `http://127.0.0.1:${fixture.address().port}`;
  spawnFixture(chrome, [
    '--headless=new',
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-proxy-server', 'about:blank',
  ]);
  const endpoint = await until(async () => {
    const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n');
    return path && `ws://127.0.0.1:${port}${path}`;
  }, 'isolated Chrome debugging endpoint', 25_000);
  const cdp = openCdp(endpoint);
  cleanups.push(cdp.close);
  await cdp.ready;

  const { createPageRuntime } = installed ?? await import('../packages/native-host/dist/page-runtime.js');
  const createTarget = async suffix => {
    const url = origin + suffix;
    const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
    try {
      const navigation = await cdp.call('Page.navigate', { url }, sessionId);
      assert.equal(navigation.errorText, undefined, `Initial fixture navigation to ${url}: ${navigation.errorText}`);
      await until(async () => {
        const state = await cdp.call('Runtime.evaluate', {
          expression: '[location.href, document.readyState]',
          returnByValue: true,
        }, sessionId);
        assert.deepEqual(state.result?.value, [url, 'complete']);
        return true;
      }, `initial fixture document ${suffix}`, 10_000);
    } finally {
      await cdp.call('Target.detachFromTarget', { sessionId });
    }
    return targetId;
  };
  const a = await createTarget('/in-process-a');
  const b = await createTarget('/in-process-b');
  let bControlled = true;
  const options = { protocol: 'cdp', transport: cdp.transport, assertControl: async () => {} };
  const first = await createPageRuntime({ ...options, tabId: 1, targetId: a, url: origin + '/in-process-a' });
  cleanups.unshift(() => first.dispose());
  const second = await createPageRuntime({ ...options, tabId: 2, targetId: b, url: origin + '/in-process-b',
    async assertControl() { assert.equal(bControlled, true, 'fixture control ended'); },
  });
  cleanups.unshift(() => second.dispose());
  await assert.rejects(createPageRuntime({ ...options, tabId: 3, targetId: a, url: origin }), /already owns target/);
  await exercise(first.invoke, second.invoke, origin + '/in-process-next');
  await first.dispose();
  assert.deepEqual(await evaluate(second.invoke, probe), cleared);
  await inspectTarget(cdp, a);
  const requestIds = cdp.sent.map(message => message.id);
  assert.equal(new Set(requestIds).size, requestIds.length);
  await second.invoke('set_app_profile', { profile: 'fixture', enabled: true });
  const waiting = evaluate(second.invoke, 'FixtureBridge.request("local-hold")');
  const rejected = assert.rejects(waiting, /control ended/);
  await trace('waiting', 'local');
  bControlled = false;
  const before = cdp.sent.length;
  second.suspend();
  await rejected;
  await trace('closed', 'local');
  await assert.rejects(second.invoke('page_eval', { expression: '1' }), /fixture control ended/);
  await second.dispose();
  assert.equal(cdp.sent.length, before, 'Revoked runtime must send no more CDP commands');
  assert.equal((await cdp.call('Target.getTargetInfo', { targetId: b })).targetInfo.targetId, b);
  console.log('In-process CDP: App Profile, host-backed JSBridge, navigation, revocation, cleanup and shared connection passed');

  const c = await createTarget('/desktop-a');
  const d = await createTarget('/desktop-b');
  const endpointFile = join(directory, 'endpoint');
  await writeFile(endpointFile, endpoint, { mode: 0o600 });
  const entry = fileURLToPath(installed?.runtimeEntry ?? new URL('../packages/native-host/dist/index.js', import.meta.url));
  const host = spawnFixture(process.execPath, [
    entry, '--daemon', '--skip-browser-registration', '--cdp-endpoint-file', endpointFile,
  ]);
  const socketPath = join(directory, `mearl-agent-${host.pid}.sock`);
  const ipc = (action, data) => request(socketPath, action, data);
  const { tabs } = await until(() => ipc('tab_list'), 'desktop IPC and browser inventory', 10_000);
  const tabA = tabs.find(tab => tab.url === origin + '/desktop-a').tabId;
  const tabB = tabs.find(tab => tab.url === origin + '/desktop-b').tabId;
  const desktopPage = tabId => (action, data) => ipc(action, { ...data, tabId });
  const desktopA = desktopPage(tabA), desktopB = desktopPage(tabB);
  await exercise(desktopA, desktopB, origin + '/desktop-next');
  const targetInfo = async targetId => (await cdp.call('Target.getTargetInfo', { targetId })).targetInfo;
  assert.equal((await targetInfo(c)).attached, true);
  assert.equal((await targetInfo(d)).attached, true);
  await evaluate(desktopA, 'void FixtureBridge.request("desktop-hold")');
  await trace('waiting', 'desktop');
  const released = await ipc('browser_release');
  assert.equal(released.released, true);
  assert.deepEqual(released.affectedTabIds.toSorted(), [tabA, tabB].toSorted());
  await trace('closed', 'desktop');
  assert.equal((await targetInfo(c)).attached, false);
  assert.equal((await targetInfo(d)).attached, false);
  await inspectTarget(cdp, c);
  assert.equal(await evaluate(desktopB, 'location.pathname'), '/desktop-b');
  const hostDir = process.platform === 'darwin'
    ? 'Library/Application Support/Google/Chrome/NativeMessagingHosts'
    : '.config/google-chrome/NativeMessagingHosts';
  await assert.rejects(access(join(directory, hostDir)), { code: 'ENOENT' });
  console.log('Desktop daemon IPC: the same fixture passed, both original tabs survived release, and the host reattached on demand');
} catch (error) {
  console.error('Fixture HTTP requests:', fixtureRequests);
  for (const { output } of children) if (output) console.error(output);
  throw error;
} finally {
  for (const cleanup of cleanups) await cleanup();
  for (const { child } of children.reverse()) await stop(child);
  fixture.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
