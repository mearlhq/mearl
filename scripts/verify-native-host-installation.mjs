import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { workspaceManifests } from './bump-version.mjs';
import { connect, until } from './chrome-smoke-helpers.mjs';

const script = fileURLToPath(import.meta.url);
const hostPackage = '@mearl/native-host';
const clientPackage = '@mearl/client';
const mcpPackage = '@mearl/mcp-server';
// This release ran a registration script during npm installation.
const legacyVersion = '3.1.4';
const npmFlags = ['--global', '--ignore-scripts=false', '--foreground-scripts', '--no-audit', '--no-fund'];
const modes = ['skills', 'mcp'];
const node = process.execPath;
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const modules = prefix => join(prefix, 'lib', 'node_modules');
const hostDir = home => process.platform === 'darwin'
  ? join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts')
  : join(home, '.config/google-chrome/NativeMessagingHosts');

function run(command, args, env) {
  try {
    return execFileSync(command, args, { env, encoding: 'utf8', timeout: 120_000 }).trim();
  } catch (error) {
    if (error.stdout) console.error(error.stdout);
    if (error.stderr) console.error(error.stderr);
    throw error;
  }
}

async function registrationFiles(home) {
  const files = modes.flatMap(mode => ['.json', '-launcher.sh'].map(suffix => 'ai.mearl.' + mode + suffix));
  return Promise.all(files.map(file => readFile(join(hostDir(home), file), 'utf8')));
}

async function exerciseSetupUpdate({ prefix, candidateModules, archives, extensionId }) {
  const { runMearlLifecycle } = await import(pathToFileURL(join(candidateModules, '@mearl/setup/dist/index.js')));
  const { runCommand } = await import(pathToFileURL(join(candidateModules, '@mearl/daemon-core/dist/index.js')));
  const home = process.env.HOME;
  const registered = await registrationFiles(home);
  const replacements = new Set();
  const initialized = [];
  assert.equal(await runMearlLifecycle({ operation: 'update', profiles: ['local'], yes: true, skipSkill: true }, {
    // Use the real Setup runtime lifecycle. Resolve npm package requests to the local artifacts.
    prepareSkills: async () => {},
    async runCommand(command, args, options) {
      if (args[0] === 'install' && args[1] === '-g') {
        const name = [clientPackage, hostPackage].find(pkg => args[2].startsWith(pkg + '@'));
        assert.ok(name, 'Unexpected package selected by Setup: ' + args[2]);
        const result = await runCommand(command, ['install', ...npmFlags, '--prefix', prefix, ...archives[name]], options);
        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.deepEqual(await registrationFiles(home), registered, 'An npm upgrade overwrote existing registrations');
        replacements.add(name);
        return result;
      }
      if (args[0] === '--init') initialized.push(args);
      return runCommand(command, args, options);
    },
  }), true);
  assert.deepEqual(replacements, new Set([clientPackage, hostPackage]));
  assert.deepEqual(initialized, modes.map(mode => ['--init', '--mode', mode, '--extension-id', extensionId]));
}

async function extensionFixture(directory, version) {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ type: 'spki', format: 'der' });
  const id = createHash('sha256').update(key).digest('hex').slice(0, 32)
    .replace(/./g, char => String.fromCharCode(97 + Number.parseInt(char, 16)));
  await mkdir(directory);
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Mearl installation fixture', version: '1.0.0',
    key: key.toString('base64'), permissions: ['nativeMessaging'],
  }));
  await writeFile(join(directory, 'probe.html'), '<!doctype html><script src="probe.js"></script>');
  await writeFile(join(directory, 'probe.js'), [
    'const version = ' + JSON.stringify(version) + ';',
    "const mode = new URLSearchParams(location.search).get('mode');",
    "const port = chrome.runtime.connectNative('ai.mearl.' + mode);",
    "port.onMessage.addListener(message => { if (message.type === 'pong') globalThis.result = { version: message.version }; });",
    "port.onDisconnect.addListener(() => { globalThis.result ??= { error: chrome.runtime.lastError?.message ?? 'Native Messaging closed' }; });",
    "port.postMessage({ type: 'ping', version, browserId: 'fixture-' + mode, browserName: 'Fixture', rpcVersion: 1, checkForUpdates: false, agentAccessProtocol: 1 });",
  ].join('\n'));
  return { directory, id };
}

async function verifyExtension(chromePath, fixture, env, expectedVersion) {
  const profile = join(env.HOME, 'extension-profile');
  await mkdir(profile);
  // Chrome resolves per-user manifests under its selected user-data directory.
  await symlink(hostDir(env.HOME), join(profile, 'NativeMessagingHosts'));
  const child = spawn(chromePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--no-proxy-server', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, '--disable-extensions-except=' + fixture.directory,
    '--load-extension=' + fixture.directory, 'about:blank',
  ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let output = '';
  child.stderr.on('data', chunk => { output = (output + chunk).slice(-3000); });
  child.on('error', error => { output += error.message; });
  let cdp;
  try {
    const endpoint = await until(async () => {
      const [port, path] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n');
      return path && 'ws://127.0.0.1:' + port + path;
    }, 'isolated Chrome endpoint', 15_000);
    cdp = await connect(endpoint);
    for (const mode of modes) {
      const url = 'chrome-extension://' + fixture.id + '/probe.html?mode=' + mode;
      const { targetId } = await cdp.call('Target.createTarget', { url });
      const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
      const result = await until(async () => {
        const { result } = await cdp.call('Runtime.evaluate', { expression: 'globalThis.result', returnByValue: true }, sessionId);
        return result.value;
      }, 'Chrome Native Messaging handshake for ' + mode, 9000);
      assert.deepEqual(result, { version: expectedVersion }, mode + ' Native Messaging handshake');
    }
  } catch (error) {
    if (output) console.error(output);
    throw error;
  } finally {
    if (cdp) {
      await cdp.call('Browser.close').catch(() => {});
      cdp.close();
    }
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      const forceExit = setTimeout(() => child.kill('SIGKILL'), 5000);
      try {
        await exited;
      } finally {
        clearTimeout(forceExit);
      }
    }
  }
}

async function verifyInstallation({ chrome, 'cdp-chrome': cdpChrome = chrome, tarballs }) {
  assert.ok(['darwin', 'linux'].includes(process.platform), 'This fixture uses POSIX registration paths and sockets');
  assert.ok(chrome, 'Pass a Chrome for Testing executable with --chrome');
  const directory = await mkdtemp('/tmp/mearl-install-');
  const tools = join(directory, 'tools');
  const isolatedNode = join(tools, 'node');
  const cleanedEnv = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(MEARL_|npm_config_)/i.test(name)));
  function isolate(name) {
    const home = join(directory, name);
    const prefix = join(home, 'runtime');
    const config = join(home, '.config');
    return {
      ...cleanedEnv, HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home, XDG_CONFIG_HOME: config,
      XDG_CACHE_HOME: join(home, '.cache'), XDG_DATA_HOME: join(home, '.local/share'),
      PATH: [join(prefix, 'bin'), tools, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      npm_config_prefix: prefix, npm_config_cache: join(directory, 'npm-cache'),
      npm_config_registry: 'https://registry.npmjs.org/', npm_config_userconfig: join(home, '.npmrc'),
    };
  }
  try {
    await mkdir(tools);
    // Setup searches next to process.execPath before PATH. Give it a fixture-owned executable.
    await copyFile(node, isolatedNode);
    await symlink(run('/usr/bin/which', ['npm'], process.env), join(tools, 'npm'));
    const manifests = new Map();
    for (const manifest of await workspaceManifests()) {
      const { name, private: isPrivate, version, dependencies = {} } = await json(manifest);
      if (!isPrivate) manifests.set(name, { version, dependencies, directory: dirname(manifest) });
    }
    const output = tarballs ? resolve(tarballs) : join(directory, 'tarballs');
    if (!tarballs) await mkdir(output);
    const packed = new Map();
    function packages(...names) {
      const seen = new Set();
      function visit(name) {
        if (seen.has(name)) return;
        seen.add(name);
        const pkg = manifests.get(name);
        assert.ok(pkg, 'Missing workspace package: ' + name);
        if (!packed.has(name)) {
          const archive = join(output, name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz');
          if (!tarballs) execFileSync('pnpm', ['pack', '--pack-destination', output], { cwd: pkg.directory, stdio: 'pipe' });
          assert.ok(existsSync(archive), 'Missing candidate archive: ' + archive);
          packed.set(name, archive);
        }
        for (const [dependency, spec] of Object.entries(pkg.dependencies)) {
          if (spec.startsWith('workspace:')) visit(dependency);
        }
      }
      for (const name of names) visit(name);
      return [...seen].map(name => packed.get(name));
    }
    function install(env, packages) {
      run('npm', ['install', ...npmFlags, '--prefix', env.npm_config_prefix, ...packages], env);
      return modules(env.npm_config_prefix);
    }
    const version = manifests.get(hostPackage).version;
    const fresh = isolate('fresh');
    await mkdir(fresh.HOME);
    const installed = install(fresh, packages(hostPackage, mcpPackage));
    const native = join(installed, hostPackage, 'dist/index.js');
    const client = join(installed, clientPackage, 'dist/bin.js');
    const configure = join(installed, mcpPackage, 'dist/configure-bin.js');
    assert.equal((await json(join(installed, hostPackage, 'package.json'))).scripts?.postinstall, undefined);
    assert.equal(run(node, [native, '--version'], fresh), version);
    assert.equal(run(node, [client, '--version'], fresh), version);
    assert.equal(existsSync(hostDir(fresh.HOME)), false, 'Installing tarballs created Native Messaging registration');
    console.log('PASS: npm installed candidate packages with lifecycle scripts enabled, without registering an extension');

    const bootstrap = join(fresh.npm_config_prefix, 'lib', 'page-runtime.mjs');
    await writeFile(bootstrap, "export { createPageRuntime } from '@mearl/native-host/page-runtime';\n" +
      "export const runtimeEntry = import.meta.resolve('@mearl/native-host/runtime');\n");
    console.log(run(node, [join(dirname(script), 'verify-page-runtime.mjs'), cdpChrome, bootstrap], fresh));
    assert.equal(existsSync(hostDir(fresh.HOME)), false, 'CDP or desktop IPC created Native Messaging registration');

    const extension = await extensionFixture(join(directory, 'extension'), version);
    run(node, [native, '--init', '--extension-id', extension.id], fresh);
    await verifyExtension(chrome, extension, fresh, version);
    console.log('PASS: explicit registration let real Chrome connect to both host names');

    const mcp = isolate('mcp');
    await mkdir(mcp.HOME);
    run(node, [configure, '--skip-mcp', '--global-install', '--extension-id', extension.id], mcp);
    await registrationFiles(mcp.HOME);
    console.log('PASS: MCP configuration explicitly registered both host names without editing MCP client settings');

    const upgrade = isolate('upgrade');
    await mkdir(upgrade.HOME);
    const upgradedModules = install(upgrade, [hostPackage + '@' + legacyVersion, clientPackage + '@' + legacyVersion]);
    const oldEntry = join(upgradedModules, hostPackage, 'dist/index.js');
    assert.equal(run(node, [oldEntry, '--version'], upgrade), legacyVersion);
    await registrationFiles(upgrade.HOME);
    run(node, [oldEntry, '--init', '--extension-id', extension.id], upgrade);
    const config = join(directory, 'upgrade.json');
    await writeFile(config, JSON.stringify({
      prefix: upgrade.npm_config_prefix, candidateModules: installed, extensionId: extension.id,
      archives: { [hostPackage]: packages(hostPackage), [clientPackage]: packages(clientPackage) },
    }));
    console.log(run(isolatedNode, [script, '--run-upgrade', config], upgrade));
    assert.equal(run(node, [oldEntry, '--version'], upgrade), version);
    await verifyExtension(chrome, extension, upgrade, version);
    console.log('PASS: Setup upgraded ' + legacyVersion + ', preserved both extension IDs, and Chrome reached the new Native Host');
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

if (process.argv[2] === '--run-upgrade') {
  await exerciseSetupUpdate(await json(process.argv[3]));
} else {
  const { values } = parseArgs({ options: {
    chrome: { type: 'string' }, 'cdp-chrome': { type: 'string' }, tarballs: { type: 'string' },
  } });
  await verifyInstallation(values);
}
