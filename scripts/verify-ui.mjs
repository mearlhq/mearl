import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  cleanupDir,
  createHarnessReport,
  generateExtensionKey,
  launchChrome,
  navigateAndWait,
  resolveChromePath,
  until,
} from './harness/index.mjs';
import { createAccountMenuFixture } from './harness/interaction-lab.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chrome: { type: 'string' },
    artifacts: { type: 'string' },
    headed: { type: 'boolean', default: false },
  },
});

const chromePath = resolveChromePath(values.chrome ?? positionals[0], { requireExtensions: true });
const report = await createHarnessReport({ name: 'extension-ui', artifactsDir: values.artifacts });
report.setMeta('chromePath', chromePath);

const directory = await mkdtemp(join(tmpdir(), 'mearl-ui-verify-'));
const extension = join(directory, 'extension');
const profile = join(directory, 'profile');
const builtExtension = fileURLToPath(new URL('../packages/extension/dist_chrome/', import.meta.url));
const site = JSON.parse(
  await readFile(new URL('../packages/preset/installation-site.json', import.meta.url), 'utf8'),
);
const guideUrl = new URL('installed.html', site.url);
const presetUrl = 'https://api.github.com/mearl-smoke-preset.json';
const editedUrl = 'https://api.github.com/mearl-smoke-preset-updated.json';
const presetId = 'browser-smoke';
const presetRequests = [];
const accountFixture = createAccountMenuFixture(new URL(presetUrl).origin);
let server;
let chrome;

function assertValidPng(buffer, label) {
  assert.ok(buffer.length > 64, `${label}: PNG too small (${buffer.length})`);
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${label}: invalid PNG signature`);
}

let passed = false;
let failure;
try {
  await cp(builtExtension, extension, { recursive: true });
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Use a fresh extension ID so UI verification never attaches to a user's installed Native Host.
  const { base64, id: extensionId } = generateExtensionKey();
  manifest.key = base64;
  await writeFile(manifestPath, JSON.stringify(manifest));

  const optionsUrl = `chrome-extension://${extensionId}/${manifest.options_ui.page}`;
  const popupUrl = `chrome-extension://${extensionId}/${manifest.action.default_popup}`;
  const sidepanelUrl = `chrome-extension://${extensionId}/${manifest.side_panel.default_path}`;

  const keyPath = join(directory, 'fixture-key.pem');
  const certPath = join(directory, 'fixture-cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=api.github.com',
    ],
    { stdio: 'ignore' },
  );

  server = createServer(
    { key: await readFile(keyPath), cert: await readFile(certPath) },
    (request, response) => {
      const url = new URL(request.url, `https://${request.headers.host}`);
      if (url.href === presetUrl || url.href === editedUrl) {
        presetRequests.push(url.href);
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify({
            schemaVersion: 1,
            id: presetId,
            version: url.href === editedUrl ? '1.1.0' : '1.0.0',
            ...(url.href === editedUrl ? {
              packages: accountFixture.packages,
              permissions: { origins: ['https://api.github.com/*'] },
            } : {}),
            defaults: {
              extension: { messages: { presetInstallPurpose: { en: 'Chrome UI verification' } } },
              ...(url.href === editedUrl ? { services: { accountsEnabled: true } } : {}),
              skillCatalogSource: 'example/skills',
              skillCatalog: { helper: { description: 'Local helper' } },
            },
          }),
        );
      } else if (url.href === new URL('installation.json', site.url).href) {
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify({
            schemaVersion: 1,
            guide: { url: 'https://api.github.com/mearl-smoke-guide.html' },
            presets: { [presetId]: { label: 'UI verification', source: presetUrl, origins: [] } },
          }),
        );
      } else if (url.href === guideUrl.href) {
        response.end('Installation guide');
      } else if (!accountFixture.respond(url, response)) {
        response.destroy();
      }
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `127.0.0.1:${server.address().port}`;

  chrome = await launchChrome({
    chromePath,
    profileDir: profile,
    extensions: [extension],
    headless: !values.headed,
    ignoreCertErrors: true,
    hostResolverRules: `MAP api.github.com:443 ${address},MAP ${guideUrl.host}:443 ${address},MAP * ~NOTFOUND`,
  });
  report.setMeta('chromeVersion', chrome.browser.Browser);

  await report.step('first-install-guide', async () => {
    await until(
      async () => {
        const { targetInfos } = await chrome.cdp.call('Target.getTargets');
        return targetInfos.some(target => target.type === 'page' && target.url === guideUrl.href);
      },
      'first-install guide tab',
      15_000,
    );
  });

  const { targetId } = await chrome.cdp.call('Target.createTarget', { url: optionsUrl });
  const { sessionId } = await chrome.cdp.call('Target.attachToTarget', { targetId, flatten: true });

  const exceptions = [];
  await chrome.cdp.call('Runtime.enable', {}, sessionId);
  chrome.cdp.on('Runtime.exceptionThrown', (params, sid) => {
    if (sid !== sessionId) return;
    const text =
      params.exceptionDetails?.exception?.description ??
      params.exceptionDetails?.text ??
      'Uncaught exception';
    exceptions.push(text);
  });

  const evaluate = async expression => {
    const { result, exceptionDetails } = await chrome.cdp.call(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      },
      sessionId,
    );
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  };
  const message = (action, payload = {}) =>
    evaluate(`chrome.runtime.sendMessage(${JSON.stringify({ action, ...payload })})`);
  const status = () => message('mearlPresetManagement', { operation: 'status' });
  const wait = (expression, description) => until(() => evaluate(expression), description, 15_000);
  const click = async (pattern, doc = 'document') =>
    wait(
      `(() => {
        const button = Array.from(${doc}.querySelectorAll('button')).find(item =>
          !item.disabled && item.getBoundingClientRect().height && ${pattern}.test(item.textContent.trim()));
        if (!button) return false;
        button.click();
        return true;
      })()`,
      `button ${pattern}`,
    );

  async function enablePreset(doc, source, version) {
    const start = presetRequests.length;
    await evaluate(`(() => {
      const input = ${doc}.querySelector('#installed-presets input[type=url]');
      const type = input.ownerDocument.defaultView.HTMLInputElement;
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(input, ${JSON.stringify(source)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click(/^(安装|Install|更新|Update)$/, `${doc}.getElementById('installed-presets')`);
    await wait("Boolean(document.querySelector('dialog[open]'))", 'Preset source consent');
    assert.equal(
      presetRequests.length,
      start,
      'Opening settings and entering a link must not fetch the Preset before consent',
    );
    await click(/^(读取 Preset|Read Preset)$/);
    await click(/^(启用能力|Enable capabilities)$/);
    const dialogResult = await wait(
      `(() => {
        const dialog = document.querySelector('dialog[open]');
        if (!dialog) return;
        if (dialog.querySelector('[role=alert]') || /Preset (已就绪|ready)/.test(dialog.innerText))
          return { alert: dialog.querySelector('[role=alert]')?.textContent ?? null };
      })()`,
      `Preset ${version} installation result`,
    );
    assert.equal(dialogResult.alert, null, 'Preset reports successful browser installation');
    await until(
      async () => {
        const current = await status();
        assert.equal(current.success, true, JSON.stringify(current));
        return current.data.some(
          preset => preset.id === presetId && preset.source === source && preset.version === version,
        );
      },
      `enabled Preset ${version}`,
      15_000,
    );
  }

  await report.step('background-messages-and-options-preset-install', async () => {
    await wait("Boolean(document.querySelector('#installed-presets input[type=url]'))", 'Preset settings');
    assert.deepEqual(await status(), { success: true, data: [] });
    assert.deepEqual(await message('mearlPresetManagement', { operation: 'install-available' }), {
      success: true,
      data: true,
    });
    const tabId = await evaluate('chrome.tabs.getCurrent().then(tab => tab.id)');
    assert.equal((await message('quickDeviceEmulationGet', { tabId })).success, true);
    assert.deepEqual(await message('appBridgeUpdateResponses'), {
      success: false,
      error: 'Invalid App response update',
    });
    assert.equal((await message('tabPageOverridesGet', { tabId })).success, true);
    assert.equal((await message('getTranslationCache')).success, true);
    assert.deepEqual(await message('translateJson', { data: { count: 3 }, targetLang: 'en' }), {
      success: false,
      error: 'noChineseFields',
    });
    assert.equal(
      (
        await message('browserTracking', {
          data: { operation: 'decode', input: { url: 'https://example.test/request' } },
        })
      ).success,
      true,
    );
    await enablePreset('document', presetUrl, '1.0.0');
  });

  await report.step('popup-settings-iframe-preset-update', async () => {
    await chrome.cdp.call(
      'Emulation.setDeviceMetricsOverride',
      { width: 640, height: 600, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );
    await chrome.cdp.call('Page.navigate', { url: popupUrl }, sessionId);
    await wait(
      `(() => {
        const trigger = document.querySelector('button[aria-expanded][title="设置"], button[aria-expanded][title="Settings"]');
        if (!trigger) return false;
        trigger.click();
        return true;
      })()`,
      'Popup quick settings',
    );
    await click(/^(更多设置|More settings)$/i);
    const popupSettings = "document.querySelector('iframe[src*=options]')?.contentDocument";
    await wait(
      `${popupSettings}?.querySelector('#installed-presets input')?.value === ${JSON.stringify(presetUrl)}`,
      'Prefilled Preset URL in Popup settings',
    );
    await enablePreset(popupSettings, editedUrl, '1.1.0');
  });

  const surfaces = [
    { name: 'options', url: optionsUrl, width: 1024, height: 768, readyExpr: "Boolean(document.querySelector('#installed-presets'))" },
    { name: 'popup', url: popupUrl, width: 680, height: 600, readyExpr: "document.querySelectorAll('button').length > 0" },
    { name: 'sidepanel', url: sidepanelUrl, width: 420, height: 720, readyExpr: "document.body.innerText.trim().length > 0" },
  ];

  await report.step('ui-theme-viewport-layout-matrix', async () => {
    const matrix = [];
    for (const surface of surfaces) {
      for (const theme of ['light', 'dark']) {
        const errorStart = exceptions.length;
        await chrome.cdp.call(
          'Emulation.setEmulatedMedia',
          { features: [{ name: 'prefers-color-scheme', value: theme }] },
          sessionId,
        );
        await chrome.cdp.call(
          'Emulation.setDeviceMetricsOverride',
          { width: surface.width, height: surface.height, deviceScaleFactor: 1, mobile: false },
          sessionId,
        );
        // Reset to about:blank before navigating so DOM predicates never match the outgoing surface.
        await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
        await navigateAndWait(chrome.cdp, sessionId, surface.url);
        await wait(
          `location.href === ${JSON.stringify(surface.url)} && document.readyState === 'complete' && (${surface.readyExpr})`,
          `${surface.name} (${theme}) ready`,
        );
        // Wait one animation frame for layout and media-query styles to settle.
        await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');

        const layout = await evaluate(`(() => {
          const doc = document.documentElement;
          const visibleControls = Array.from(document.querySelectorAll('button, input, a, [role=button]'))
            .filter(el => {
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            }).length;
          return {
            clientWidth: doc.clientWidth,
            scrollWidth: doc.scrollWidth,
            scrollHeight: doc.scrollHeight,
            textLength: document.body.innerText.trim().length,
            visibleControls,
            darkMatched: window.matchMedia('(prefers-color-scheme: dark)').matches,
          };
        })()`);

        assert.equal(layout.darkMatched, theme === 'dark', `${surface.name} media query mismatch for ${theme}`);
        assert.ok(layout.textLength > 0, `${surface.name} (${theme}) rendered empty text`);
        assert.ok(
          layout.scrollWidth <= layout.clientWidth + 2,
          `${surface.name} (${theme}) horizontal overflow: scrollWidth=${layout.scrollWidth} > clientWidth=${layout.clientWidth}`,
        );
        assert.equal(
          exceptions.length,
          errorStart,
          `${surface.name} (${theme}) uncaught exceptions: ${exceptions.slice(errorStart).join('; ')}`,
        );

        const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
        const png = Buffer.from(shot.data, 'base64');
        assertValidPng(png, `${surface.name}-${theme}`);
        const artifact = `screenshots/${surface.name}-${theme}-${surface.width}x${surface.height}.png`;
        await report.saveArtifact(artifact, png);
        matrix.push({
          surface: surface.name,
          theme,
          viewport: `${surface.width}x${surface.height}`,
          ...layout,
          artifact,
        });
      }
    }
    return { count: matrix.length, matrix };
  });

  await report.step('header-widgets-popover-and-storage', async () => {
    const accountsTrigger = '[data-testid="header-widget-trigger"][data-widget-key="smoke-accounts/accounts"]';
    const envTrigger = '[data-testid="header-widget-trigger"][data-widget-key="smoke-accounts/env-status"]';
    const popoverSelector = '[data-testid="header-widget-popover"][data-widget-key="smoke-accounts/accounts"]';
    const navigateSurface = async (url, width, height, theme) => {
      await chrome.cdp.call('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1, mobile: false,
      }, sessionId);
      await chrome.cdp.call('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: theme }],
      }, sessionId);
      await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
      await navigateAndWait(chrome.cdp, sessionId, url);
    };
    const openWidget = async () => {
      await wait(`Boolean(document.querySelector(${JSON.stringify(accountsTrigger)}))`, 'accounts header widget trigger');
      await wait(`Boolean(document.querySelector(${JSON.stringify(envTrigger)}))`, 'env header widget trigger');
      await evaluate(`document.querySelector(${JSON.stringify(accountsTrigger)}).click()`);
      await wait(`(() => {
        const el = document.querySelector(${JSON.stringify(popoverSelector)});
        if (!el || el.getAttribute('data-mounted') !== 'true') return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= 220 && rect.height >= 120 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      })()`, 'header widget popover opened within viewport');
    };
    const collectFrameIds = node => [
      node.frame,
      ...(node.childFrames ?? []).flatMap(collectFrameIds),
    ];
    const evalInPopoverFrame = async expression => {
      const { targetInfos } = await chrome.cdp.call('Target.getTargets');
      const sandboxTargets = targetInfos.filter(
        info => info.type === 'iframe' && info.url.includes('plugin/sandbox.html'),
      );
      for (const target of sandboxTargets) {
        let frameSession;
        try {
          ({ sessionId: frameSession } = await chrome.cdp.call('Target.attachToTarget', {
            targetId: target.targetId,
            flatten: true,
          }));
          const { frameTree } = await chrome.cdp.call('Page.getFrameTree', {}, frameSession);
          const innerFrames = collectFrameIds(frameTree).filter(
            frame => frame.parentId && (!frame.url || frame.url === 'about:srcdoc' || frame.url === 'about:blank'),
          );
          for (const frame of innerFrames) {
            const { executionContextId } = await chrome.cdp.call(
              'Page.createIsolatedWorld',
              { frameId: frame.id, worldName: 'verify-ui-popover' },
              frameSession,
            );
            const evaluated = await chrome.cdp.call(
              'Runtime.evaluate',
              { contextId: executionContextId, expression, returnByValue: true },
              frameSession,
            );
            if (evaluated.result?.value) return evaluated.result.value;
          }
        } catch {
          /* Ignore detached or unrelated targets while probing. */
        } finally {
          if (frameSession) {
            await chrome.cdp.call('Target.detachFromTarget', { sessionId: frameSession }).catch(() => {});
          }
        }
      }
      return null;
    };
    const clickPopoverButton = async (labelPattern) => {
      await until(
        () =>
          evalInPopoverFrame(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => ${labelPattern}.test(b.textContent || ''));
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        `popover button ${labelPattern}`,
        10_000,
      );
    };

    await navigateSurface(popupUrl, 680, 560, 'light');
    await openWidget();
    await clickPopoverButton('/Activate East/');
    await wait(
      `document.querySelector(${JSON.stringify(accountsTrigger)})?.textContent?.includes('qa-east')`,
      'badge refreshed to qa-east after popover action',
    );

    const artifacts = [];
    const standaloneUrl = new URL(popupUrl);
    standaloneUrl.searchParams.set('standalone', '1');
    for (const { surface, url, width, height } of [
      { surface: 'popup', url: popupUrl, width: 680, height: 560 },
      { surface: 'standalone', url: standaloneUrl.href, width: 1024, height: 768 },
    ]) {
      for (const theme of ['light', 'dark']) {
        await navigateSurface(url, width, height, theme);
        await wait(
          `document.querySelector(${JSON.stringify(accountsTrigger)})?.textContent?.includes('qa-east')`,
          `${surface} (${theme}) renders cached badge label`,
        );
        await openWidget();
        const { data } = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
        const screenshot = Buffer.from(data, 'base64');
        const artifact = `screenshots/header-widgets-${surface}-${theme}-${width}x${height}.png`;
        assertValidPng(screenshot, artifact);
        await report.saveArtifact(artifact, screenshot);
        artifacts.push(artifact);
      }
    }

    const readStoredSaves = `chrome.storage.local.get('capability-storage:smoke-accounts').then(s => s['capability-storage:smoke-accounts']?.state?.saves ?? 0)`;
    const savesBefore = await evaluate(readStoredSaves);
    await navigateSurface(popupUrl, 680, 560, 'light');
    await openWidget();
    const release = accountFixture.holdNextCommit();
    try {
      await clickPopoverButton('/Activate West/');
      await until(
        () => accountFixture.calls.filter(c => c.label === 'qa-west').length >= 1,
        'worker accepted action before popup closed',
        15_000,
      );
      await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
    } finally {
      release();
    }
    await navigateAndWait(chrome.cdp, sessionId, optionsUrl);
    await wait(
      `(${readStoredSaves}).then(saves => saves > ${savesBefore})`,
      'bundle host.storage committed after popup document closed',
    );
    return { artifacts, savesBefore, persistedAfterClose: true };
  });

  await report.step('browser-console-ui', async () => {
    const samplePngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR4nO3PQQkAIBAEQfv/aA2W4M2Q2o19m5m5Z73P6w4EBAKBQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAgEAgEAoFAIOgL8tIC8U4g42EAAAAASUVORK5CYII=';
    const stubSource = `(() => {
      if (!location.search.includes('view=browsers')) return;
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (message) => {
        if (message?.action === 'browser_list') {
          return {
            success: true,
            data: {
              browsers: [
                { browserId: 'chrome-main', name: 'Chrome', type: 'regular', status: 'connected', transport: 'extension' },
                {
                  browserId: 'managed:local-sample',
                  name: 'local-sample',
                  type: 'managed',
                  status: 'connected',
                  transport: 'cdp',
                  provider: { id: 'local', name: 'Local Chrome', builtin: true, version: '1.0.0' },
                  ownership: 'managed',
                  persistence: 'ephemeral',
                  operations: ['close', 'deleteData', 'access'],
                },
                {
                  browserId: 'ego-1',
                  name: 'EgoLite',
                  type: 'managed',
                  status: 'connected',
                  transport: 'provider',
                  provider: { id: 'ego', name: 'Ego Lite', builtin: false, version: '1.0.0' },
                  ownership: 'attached',
                  persistence: 'ephemeral',
                  operations: ['detach'],
                },
              ],
            },
          };
        }
        if (message?.action === 'get_browser_access_url') {
          return { success: false, error: 'The local browser has no inspectable page' };
        }
        if (message?.action === 'browser_sessions' && message?.data?.operation === 'list') {
          return { success: true, data: { sessions: [] } };
        }
        if (message?.action === 'browser_instances' && message?.data?.operation === 'invoke') {
          const act = message.data.action;
          if (act === 'tab_list') {
            return {
              success: true,
              data: {
                kind: 'value',
                value: {
                  tabs: [
                    { tabId: 101, title: 'Mearl Documentation', url: 'https://example.test/docs', active: false },
                    { tabId: 202, title: 'Workspace Dashboard', url: 'https://example.test/dashboard', active: true },
                  ],
                },
              },
            };
          }
          if (act === 'get_capabilities') {
            return {
              success: true,
              data: {
                kind: 'value',
                value: {
                  actions: [
                    'get_capabilities', 'tab_list', 'tab_open', 'tab_close', 'tab_checkpoint',
                    'page_snapshot', 'page_screenshot', 'page_eval', 'page_inspect', 'page_frames',
                    'page_navigate', 'page_click', 'page_type', 'page_press', 'page_scroll',
                    'get_requests', 'get_logs', 'get_events', 'send_request', 'get_mocks', 'set_mock',
                    'get_rules', 'set_rule', 'get_cookie', 'set_cookie', 'set_device_emulation', 'set_timezone',
                  ],
                  devicePresets: ['iphone-17-pro', 'pixel-11', 'ipad-mini-a17-pro'],
                  apps: { status: 'available', entries: [], issues: [] },
                  limitations: [],
                  help: { skill: 'mearl', commands: [] },
                },
              },
            };
          }
          if (act === 'page_snapshot') {
            return {
              success: true,
              data: {
                kind: 'value',
                value: {
                  mode: 'interactive',
                  outputNodeCount: 4,
                  snapshot: '- heading "Workspace Dashboard" [level=1]\\n- button "New Project" [@e5]\\n- textbox "Search projects" [@e6]\\n- link "Settings" [@e7]',
                },
              },
            };
          }
          if (act === 'page_screenshot') {
            return {
              success: true,
              data: {
                kind: 'value',
                value: {
                  meta: { format: 'png', width: 1280, height: 720, size: 18432, title: 'Workspace Dashboard' },
                  data: ${JSON.stringify(samplePngBase64)},
                },
              },
            };
          }
          return { success: true, data: { kind: 'value', value: { ok: true, action: act, payload: message.data.payload } } };
        }
        return original(message);
      };
    })();`;

    const { identifier } = await chrome.cdp.call(
      'Page.addScriptToEvaluateOnNewDocument',
      { source: stubSource },
      sessionId,
    );
    const artifacts = [];
    const popupBrowsersUrl = new URL(popupUrl);
    popupBrowsersUrl.searchParams.set('view', 'browsers');
    const standaloneBrowsersUrl = new URL(popupUrl);
    standaloneBrowsersUrl.searchParams.set('view', 'browsers');
    standaloneBrowsersUrl.searchParams.set('standalone', '1');

    try {
      for (const { surface, url, width, height } of [
        { surface: 'popup', url: popupBrowsersUrl.href, width: 680, height: 560 },
        { surface: 'standalone', url: standaloneBrowsersUrl.href, width: 1024, height: 768 },
      ]) {
        for (const theme of ['light', 'dark']) {
          await chrome.cdp.call(
            'Emulation.setDeviceMetricsOverride',
            { width, height, deviceScaleFactor: 1, mobile: false },
            sessionId,
          );
          await chrome.cdp.call(
            'Emulation.setEmulatedMedia',
            { features: [{ name: 'prefers-color-scheme', value: theme }] },
            sessionId,
          );
          await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
          await navigateAndWait(chrome.cdp, sessionId, url);
          await wait(
            `document.body.innerText.includes('EgoLite') && Array.from(document.querySelectorAll('button')).some(b => /操作|Run actions/.test(b.getAttribute('aria-label') || ''))`,
            `browser-manager list (${surface} ${theme}) ready`,
          );
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');

          const listShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const listPng = Buffer.from(listShot.data, 'base64');
          const listArtifact = `screenshots/browser-manager-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(listPng, listArtifact);
          await report.saveArtifact(listArtifact, listPng);
          artifacts.push(listArtifact);

          // Trigger browser action failure and verify global toast without inline banner
          await evaluate(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => /复制浏览器访问地址|Copy browser access address/.test(b.getAttribute('aria-label') || ''));
            btn.click();
          })()`);
          await wait(
            `(() => {
              const toast = Array.from(document.querySelectorAll('.fixed')).find(el => (el.textContent || '').includes('The local browser has no inspectable page'));
              if (!toast) return false;
              const item = Array.from(toast.children).find(el => (el.textContent || '').includes('The local browser has no inspectable page'));
              return Boolean(item && getComputedStyle(item).opacity === '1');
            })()`,
            `browser-manager error toast (${surface} ${theme}) visible`,
          );
          const toastCheck = await evaluate(`(() => {
            const matches = Array.from(document.querySelectorAll('*')).filter(el =>
              el.children.length === 0 && (el.textContent || '').trim() === 'The local browser has no inspectable page'
            );
            const insideFixedToast = matches.length === 1 && Boolean(matches[0].closest('.fixed'));
            return { matchCount: matches.length, insideFixedToast };
          })()`);
          assert.equal(
            toastCheck.insideFixedToast,
            true,
            `browser-manager error (${surface} ${theme}) should render only inside the global toast`,
          );
          const errorToastShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const errorToastPng = Buffer.from(errorToastShot.data, 'base64');
          const errorToastArtifact = `screenshots/browser-manager-error-toast-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(errorToastPng, errorToastArtifact);
          await report.saveArtifact(errorToastArtifact, errorToastPng);
          artifacts.push(errorToastArtifact);

          // Open console for Chrome
          await evaluate(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => /操作|Run actions/.test(b.getAttribute('aria-label') || ''));
            btn.click();
          })()`);
          await wait(
            `Boolean(document.querySelector('button[data-selected-tab="202"]'))`,
            `browser-console tabs loaded (${surface} ${theme})`,
          );
          // Execute page_snapshot
          await evaluate(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find(b => /^(执行|Run)$/.test((b.textContent || '').trim()));
            btn.click();
          })()`);
          await wait(
            `document.body.innerText.includes('@e5')`,
            `browser-console snapshot rendered (${surface} ${theme})`,
          );
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');

          const layout = await evaluate(`({ clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth })`);
          assert.ok(
            layout.scrollWidth <= layout.clientWidth + 2,
            `browser-console (${surface} ${theme}) horizontal overflow: ${layout.scrollWidth} > ${layout.clientWidth}`,
          );

          const consoleShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const consolePng = Buffer.from(consoleShot.data, 'base64');
          const consoleArtifact = `screenshots/browser-console-snapshot-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(consolePng, consoleArtifact);
          await report.saveArtifact(consoleArtifact, consolePng);
          artifacts.push(consoleArtifact);

          // On standalone light, also verify screenshot preview rendering
          if (surface === 'standalone' && theme === 'light') {
            await evaluate(`(() => {
              const btn = document.querySelector('aside button[data-action="page_screenshot"]');
              btn.click();
            })()`);
            await evaluate(`(() => {
              const btn = Array.from(document.querySelectorAll('button')).find(b => /^(执行|Run)$/.test((b.textContent || '').trim()));
              btn.click();
            })()`);
            await wait(
              `Boolean(document.querySelector('img[src^="data:image/png;base64,"]'))`,
              'browser-console screenshot preview rendered',
            );
            await evaluate('new Promise(r => setTimeout(r, 200))');
            const previewShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
            const previewPng = Buffer.from(previewShot.data, 'base64');
            const previewArtifact = `screenshots/browser-console-screenshot-${surface}-${theme}-${width}x${height}.png`;
            assertValidPng(previewPng, previewArtifact);
            await report.saveArtifact(previewArtifact, previewPng);
            artifacts.push(previewArtifact);
          }
        }
      }
    } finally {
      await chrome.cdp.call(
        'Page.removeScriptToEvaluateOnNewDocument',
        { identifier },
        sessionId,
      );
    }
    return { artifacts };
  });

  assert.equal(exceptions.length, 0, `Uncaught exceptions during UI verification: ${exceptions.join('; ')}`);
  passed = true;
} catch (error) {
  failure = error;
  if (chrome) {
    await report.saveArtifact('chrome-stderr.log', chrome.getStderr());
  }
  throw error;
} finally {
  if (chrome) await chrome.close();
  server?.close();
  const summary = await report.finalize({ passed, error: failure });
  console.log(JSON.stringify({ passed: summary.passed, durationMs: summary.durationMs, steps: summary.steps.length }));
  await cleanupDir(directory);
}
