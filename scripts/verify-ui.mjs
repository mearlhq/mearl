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

  await report.step('account-menu-borrow-history', async () => {
    const trigger = '[data-testid="account-menu-trigger"]';
    const rows = `Array.from(document.querySelectorAll('[data-testid="account-menu-row"]'))
      .filter(row => getComputedStyle(row).visibility === 'visible')`;
    const readRows = `${rows}.map(row => ({
      site: row.innerText.match(/east|west/)?.[0],
      expired: /Expired|已到期/.test(row.innerText),
      reborrow: Array.from(row.querySelectorAll('button')).some(button => /Borrow again|再次借用/.test(button.innerText)),
      qr: Boolean(row.querySelector('.qr-code-button')),
      inViewport: row.getBoundingClientRect().left >= 0 &&
        row.getBoundingClientRect().right <= innerWidth &&
        row.getBoundingClientRect().bottom <= innerHeight,
    }))`;
    const readRowHeights = `${rows}.map(row => row.getBoundingClientRect().height)`;
    const hover = async () => {
      const point = await wait(`(() => {
        const box = document.querySelector(${JSON.stringify(trigger)})?.getBoundingClientRect();
        return box?.width && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`, 'account menu trigger');
      await chrome.cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }, sessionId);
    };
    const moveOut = () => chrome.cdp.call(
      'Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 500 }, sessionId,
    );
    const showAccounts = async siteOrder => {
      await hover();
      await wait(`${readRows}.map(row => row.site).join(',') === ${JSON.stringify(siteOrder)}`,
        `account rows in ${siteOrder} order`);
    };
    const navigateSurface = async (url, width, height, theme) => {
      await chrome.cdp.call('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1, mobile: false,
      }, sessionId);
      await chrome.cdp.call('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: theme }],
      }, sessionId);
      await moveOut();
      await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
      await navigateAndWait(chrome.cdp, sessionId, url);
    };

    await navigateSurface(popupUrl, 680, 560, 'light');
    await showAccounts('west,east');
    const [, activeEastHeight] = await evaluate(readRowHeights);
    await evaluate(`(() => {
      const input = document.querySelector('input[placeholder="Enter account name or account ID"], input[placeholder*="账号 ID"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'east-test-account');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click(/^(Quick borrow|Quick Borrow|快速借用)$/);
    await wait(`${readRows}.map(row => row.site).join(',') === 'east,west'`, 'confirmed borrow first');

    await moveOut();
    await wait(`${rows}.length === 0`, 'account menu closed before expiry');
    accountFixture.expireEast();
    await showAccounts('east,west');
    await wait(`${readRows}.some(row => row.site === 'east' && row.expired)`, 'expiry after menu reopen');
    const [expiredEastHeight] = await evaluate(readRowHeights);
    assert.equal(expiredEastHeight, activeEastHeight, 'Expiring the east account must preserve its row height');

    const artifacts = [];
    const rowHeights = [];
    const standaloneUrl = new URL(popupUrl);
    standaloneUrl.searchParams.set('standalone', '1');
    for (const { surface, url, width, height } of [
      { surface: 'popup', url: popupUrl, width: 680, height: 560 },
      { surface: 'standalone', url: standaloneUrl.href, width: 1024, height: 768 },
    ]) {
      for (const theme of ['light', 'dark']) {
        await navigateSurface(url, width, height, theme);
        await showAccounts('east,west');
        assert.deepEqual(await evaluate(readRows), [
          { site: 'east', expired: true, reborrow: true, qr: false, inViewport: true },
          { site: 'west', expired: false, reborrow: false, qr: true, inViewport: true },
        ]);
        const [expired, active] = await evaluate(readRowHeights);
        assert.equal(expired, active, `${surface} (${theme}) account row heights`);
        rowHeights.push({ surface, theme, expired, active });
        const { data } = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
        const screenshot = Buffer.from(data, 'base64');
        const artifact = `screenshots/accounts-${surface}-${theme}-${width}x${height}.png`;
        assertValidPng(screenshot, artifact);
        await report.saveArtifact(artifact, screenshot);
        artifacts.push(artifact);
      }
    }
    await click(/^(Borrow again|再次借用)$/);
    await until(() => accountFixture.calls.filter(input =>
      input.command === 'sso' && input.site === 'east' && input.principalId === '10002',
    ).length === 2, 'quick borrow and repeat borrow issue a ticket for the east account', 15_000);
    await wait(`${readRows}.some(row => row.site === 'east' && !row.expired && row.qr)`, 'reborrow restores active actions');
    const reborrows = accountFixture.calls.filter(input => input.command === 'reborrow');
    assert.deepEqual(reborrows, [{ command: 'reborrow', selector: 'qa/east/2' }]);

    const lastBorrow = `chrome.storage.local.get('browser-accounts-cache:borrow-history').then(storage =>
      storage['browser-accounts-cache:borrow-history'].find(entry => entry.account.site === 'east').borrowedAt)`;
    const beforeClose = await evaluate(lastBorrow);
    await navigateSurface(popupUrl, 680, 560, 'light');
    accountFixture.expireEast();
    await showAccounts('east,west');
    await wait(`${readRows}.some(row => row.site === 'east' && row.reborrow)`, 'reborrow action after the second expiry');
    const release = accountFixture.holdNextReborrow();
    try {
      await click(/^(Borrow again|再次借用)$/);
      await until(() => accountFixture.calls.filter(input => input.command === 'reborrow').length === 2,
        'worker accepted reborrow before the popup document closed', 15_000);
      await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
    } finally {
      release();
    }
    await navigateAndWait(chrome.cdp, sessionId, optionsUrl);
    await wait(`(${lastBorrow}).then(time => time > ${beforeClose})`, 'borrow history committed after popup document closed');
    return { artifacts, rowHeights, reborrows, persistedAfterClose: true };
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
