import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
            schemaVersion: 2,
            id: presetId,
            version: url.href === editedUrl ? '1.1.0' : '1.0.0',
            ...(url.href === editedUrl ? {
              packages: accountFixture.packages,
              permissions: { origins: ['https://api.github.com/*'] },
            } : {}),
            defaults: {
              host: {
                messages: { presetInstallPurpose: { en: 'Chrome UI verification' } },
                ...(url.href === editedUrl ? { services: { accountsEnabled: true } } : {}),
                skillCatalogSource: 'example/skills',
                skillCatalog: { helper: { description: 'Local helper' } },
              },
            },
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

  async function enablePreset(doc, source, version, { capturePopupScreenshots = false } = {}) {
    const start = presetRequests.length;
    await evaluate(`(() => {
      const input = ${doc}.querySelector('#installed-presets input[type=url]');
      const type = input.ownerDocument.defaultView.HTMLInputElement;
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(input, ${JSON.stringify(source)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click(/^(安装|Install|更新|Update)$/, `${doc}.getElementById('installed-presets')`);
    await wait("Boolean(document.querySelector('dialog[open]'))", 'Preset installation modal');
    const needsReadStep = await evaluate(
      `Array.from(document.querySelectorAll('dialog[open] button')).some(b => /^(确认|Confirm|读取 Preset|Read Preset)$/.test(b.textContent?.trim() ?? ''))`,
    );
    if (needsReadStep) {
      assert.equal(
        presetRequests.length,
        start,
        'Opening settings and entering a link must not fetch the Preset before consent',
      );
      await click(/^(确认|Confirm|读取 Preset|Read Preset)$/);
    }
    await wait(
      `Array.from(document.querySelectorAll('dialog[open] button')).some(b => /^(启用|Enable|启用能力|Enable capabilities)$/.test(b.textContent?.trim() ?? ''))`,
      `Preset ${version} configuration modal`,
    );
    const switchCount = await evaluate(
      `document.querySelectorAll('dialog[open] [role=switch]').length`,
    );
    assert.equal(
      switchCount,
      4,
      'Installation configuration modal renders the four agent preference switches',
    );
    if (capturePopupScreenshots) {
      await chrome.cdp.call(
        'Emulation.setDeviceMetricsOverride',
        { width: 680, height: 600, deviceScaleFactor: 2, mobile: false },
        sessionId,
      );
      for (const theme of ['light', 'dark']) {
        await chrome.cdp.call(
          'Emulation.setEmulatedMedia',
          { features: [{ name: 'prefers-color-scheme', value: theme }] },
          sessionId,
        );
        await evaluate('new Promise(resolve => setTimeout(resolve, 220))');
        const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
        await report.saveArtifact(
          `screenshots/installation-config-popup-${theme}-680x600.png`,
          Buffer.from(shot.data, 'base64'),
        );
      }
      await chrome.cdp.call(
        'Emulation.setDeviceMetricsOverride',
        { width: 640, height: 600, deviceScaleFactor: 1, mobile: false },
        sessionId,
      );
    }
    await click(/^(启用|Enable|启用能力|Enable capabilities)$/);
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
    const installAvailable = await message('mearlPresetManagement', {
      operation: 'install-available',
    });
    assert.equal(installAvailable.success, true);
    assert.equal(typeof installAvailable.data, 'boolean');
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
    await enablePreset(popupSettings, editedUrl, '1.1.0', { capturePopupScreenshots: true });
  });

  const surfaces = [
    { name: 'options', url: optionsUrl, width: 1024, height: 768, readyExpr: "Boolean(document.querySelector('#installed-presets'))" },
    { name: 'popup', url: popupUrl, width: 680, height: 600, readyExpr: "document.querySelectorAll('button').length > 0" },
    { name: 'popup-toolbox', url: `${popupUrl}?view=toolbox`, width: 680, height: 560, readyExpr: "Boolean(document.querySelector('[data-testid=\"toolbox-empty-state\"], ul > li'))" },
    { name: 'popup-toolbox-standalone', url: `${popupUrl}?view=toolbox&standalone=1`, width: 1024, height: 768, readyExpr: "Boolean(document.querySelector('[data-testid=\"toolbox-empty-state\"], ul > li'))" },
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
    const bundlePath = fileURLToPath(
      new URL('../packages/native-host/dist/browser-manager/index.html', import.meta.url),
    );
    const bundleBytes = await readFile(bundlePath);
    const bundleHash = createHash('sha256').update(bundleBytes).digest('hex');
    const bundleBase64 = bundleBytes.toString('base64');

    const stubSource = `(() => {
      if (!location.pathname.includes('/plugin/index.html')) return;
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (message) => {
        if (message?.action === 'toolbox_tool_open' && message?.data?.id === 'plugin:browser-manager') {
          return {
            success: true,
            data: {
              title: 'Browsers',
              displayMode: 'both',
              icon: 'laptop',
              locales: {
                zh_CN: { title: '浏览器管理', description: '管理、启动与操控本机及远端浏览器实例' },
                en: { title: 'Browsers', description: 'Manage, launch, and control local and remote browser instances' },
              },
              page: { type: 'sandbox', hash: ${JSON.stringify(bundleHash)}, size: ${bundleBytes.byteLength}, chunks: 1 },
            },
          };
        }
        if (message?.action === 'toolbox_tool_page_chunk' && message?.data?.id === 'plugin:browser-manager') {
          return {
            success: true,
            data: { hash: ${JSON.stringify(bundleHash)}, index: 0, total: 1, data: ${JSON.stringify(bundleBase64)} },
          };
        }
        if (message?.action === 'toolbox_tool_invoke' && message?.data?.id === 'plugin:browser-manager') {
          const cmd = message.data.command;
          if (cmd === 'list') {
            return {
              success: true,
              data: {
                result: {
                  browsers: [
                    { browserId: 'chrome-main', name: 'Chrome', type: 'regular', status: 'connected', transport: 'extension' },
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
              },
            };
          }
          if (cmd === 'providers') {
            return {
              success: true,
              data: {
                result: {
                  providers: [
                    {
                      provider: { id: 'local', name: 'Local Chrome', builtin: true, version: '1.0.0' },
                      browserType: { name: 'chrome', inputSchema: { type: 'object', properties: {} } },
                    },
                  ],
                },
              },
            };
          }
          if (cmd === 'sessions') {
            return { success: true, data: { result: { sessions: [] } } };
          }
          return { success: true, data: { result: {} } };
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
    const toolUrl = `chrome-extension://${extensionId}/plugin/index.html#browser-manager`;

    try {
      for (const { surface, width, height } of [
        { surface: 'popup', width: 680, height: 560 },
        { surface: 'standalone', width: 1024, height: 768 },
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
          await navigateAndWait(chrome.cdp, sessionId, toolUrl);
          await wait(
            `Boolean(document.querySelector('header button[aria-label="新增"], header button[aria-label="New"]'))`,
            `browser-manager host header merged (${surface} ${theme})`,
          );
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');

          const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const png = Buffer.from(shot.data, 'base64');
          const artifact = `screenshots/browser-manager-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(png, artifact);
          await report.saveArtifact(artifact, png);
          artifacts.push(artifact);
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

  await report.step('toolbox-drag-and-drop-ui', async () => {
    const mockTools = [
      { id: 'plugin:alpha', plugin: 'alpha', title: 'Format Converter', description: 'Convert timestamps, Base64, URL, JWT and colors', icon: 'wrench', displayMode: 'both', order: 1 },
      { id: 'plugin:beta', plugin: 'beta', title: 'Design Overlay', description: 'Overlay SVG, PNG, JPG and inspect pixel differences', icon: 'layers', displayMode: 'both', order: 2 },
      { id: 'plugin:gamma', plugin: 'gamma', title: 'Image Compress', description: 'Paste or drop images to compress locally', icon: 'package', displayMode: 'both', order: 3 },
      { id: 'plugin:delta', plugin: 'delta', title: 'Tab Manager', description: 'Organize tab groups and close managed tabs', icon: 'layout-grid', displayMode: 'both', order: 4 },
    ];
    const stubSource = `(() => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
      const tools = ${JSON.stringify(mockTools)};
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (message) => {
        if (message?.action === 'toolbox_tools_list') {
          return { success: true, data: { tools } };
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

    try {
      for (const { surface, width, height, query } of [
        { surface: 'popup', width: 680, height: 560, query: '?view=toolbox' },
        { surface: 'standalone', width: 1024, height: 768, query: '?view=toolbox&standalone=1' },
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
          await navigateAndWait(chrome.cdp, sessionId, `${popupUrl}${query}`);
          await evaluate(`(() => {
            localStorage.setItem('mearl.popup.activeView', 'toolbox');
            localStorage.setItem('mearl.popup.toolbox.pinnedCount', '2');
            localStorage.removeItem('mearl.popup.toolbox.order');
          })()`);
          await navigateAndWait(chrome.cdp, sessionId, `${popupUrl}${query}`);
          await wait(
            `document.querySelectorAll('[data-toolbox-tool-id]').length >= 4`,
            `toolbox cards rendered (${surface} ${theme})`,
          );
          await evaluate('new Promise(r => setTimeout(r, 150))');

          // 1. Capture dragging a toolbox card over another card (shows card indicator + top bar drop-ready ring)
          await evaluate(`(() => {
            const src = document.querySelector('[data-toolbox-tool-id="plugin:delta"]');
            const target = document.querySelector('[data-toolbox-tool-id="plugin:alpha"]');
            const rect = target.getBoundingClientRect();
            const dt = new DataTransfer();
            src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
            target.dispatchEvent(new DragEvent('dragover', {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: rect.left + 20,
              clientY: rect.top + rect.height / 2,
            }));
          })()`);
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
          const gridDragState = await evaluate(`({
            navReady: document.querySelector('[data-testid="popup-tool-nav"]')?.getAttribute('data-drop-ready'),
            cardIndicator: document.querySelector('[data-toolbox-drop-indicator]')?.getAttribute('data-toolbox-drop-indicator'),
          })`);
          assert.equal(gridDragState.navReady, 'true', `nav should be drop-ready (${surface} ${theme})`);
          assert.ok(gridDragState.cardIndicator, `card drop indicator should show (${surface} ${theme})`);

          const gridShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const gridPng = Buffer.from(gridShot.data, 'base64');
          const gridArtifact = `screenshots/toolbox-drag-grid-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(gridPng, gridArtifact);
          await report.saveArtifact(gridArtifact, gridPng);
          artifacts.push(gridArtifact);

          // 2. Drag over the top bar and drop to pin
          await evaluate(`(() => {
            const navTarget = document.querySelector('[data-nav-tool-id="toolbox"]');
            const rect = navTarget.getBoundingClientRect();
            const dt = new DataTransfer();
            navTarget.dispatchEvent(new DragEvent('dragover', {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: rect.left + 4,
              clientY: rect.top + rect.height / 2,
            }));
            navTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
          })()`);
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
          const pinnedAfter = await evaluate(`localStorage.getItem('mearl.popup.toolbox.pinnedCount')`);
          assert.equal(pinnedAfter, '3', `pinning should increment pinnedCount (${surface} ${theme})`);

          // 3. Drag the newly pinned tool from the top bar down over the toolbox grid (shows unpin hint + ring + card indicator)
          await evaluate(`(() => {
            const src = document.querySelector('[data-nav-tool-id="plugin:delta"]');
            const dt = new DataTransfer();
            src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
          })()`);
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
          await evaluate(`(() => {
            const target = document.querySelector('[data-toolbox-tool-id="plugin:alpha"]');
            const rect = target.getBoundingClientRect();
            const dt = new DataTransfer();
            target.dispatchEvent(new DragEvent('dragover', {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
              clientX: rect.left + 20,
              clientY: rect.top + rect.height / 2,
            }));
          })()`);
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
          const unpinState = await evaluate(`({
            unpinActive: document.querySelector('[data-testid="toolbox-grid-area"]')?.getAttribute('data-unpin-active'),
            hintVisible: Boolean(document.querySelector('[data-testid="toolbox-unpin-hint"]')),
          })`);
          assert.equal(unpinState.unpinActive, 'true', `grid should be unpin-active (${surface} ${theme})`);
          assert.equal(unpinState.hintVisible, true, `unpin hint pill should be visible (${surface} ${theme})`);

          const unpinShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
          const unpinPng = Buffer.from(unpinShot.data, 'base64');
          const unpinArtifact = `screenshots/toolbox-drag-unpin-${surface}-${theme}-${width}x${height}.png`;
          assertValidPng(unpinPng, unpinArtifact);
          await report.saveArtifact(unpinArtifact, unpinPng);
          artifacts.push(unpinArtifact);

          // Drop to unpin and confirm pinnedCount returns to 2
          await evaluate(`(() => {
            const target = document.querySelector('[data-toolbox-tool-id="plugin:alpha"]');
            const dt = new DataTransfer();
            target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
          })()`);
          await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
          const pinnedFinal = await evaluate(`localStorage.getItem('mearl.popup.toolbox.pinnedCount')`);
          assert.equal(pinnedFinal, '2', `unpinning should decrement pinnedCount (${surface} ${theme})`);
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
