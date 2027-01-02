import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  cleanupDir,
  createHarnessReport,
  launchChrome,
  navigateAndWait,
  resolveChromePath,
  until,
} from './harness/index.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chrome: { type: 'string' },
    artifacts: { type: 'string' },
    dist: { type: 'string' },
  },
});

const chromePath = resolveChromePath(values.chrome ?? positionals[0]);
const distDir = resolve(
  values.dist ?? fileURLToPath(new URL('../website/dist', import.meta.url)),
);
assert.ok(existsSync(join(distDir, 'index.html')), `Built website not found at ${distDir}. Run pnpm build:website first.`);
const site = JSON.parse(
  await readFile(new URL('../packages/preset/installation-site.json', import.meta.url), 'utf8'),
);
const basePath = new URL(site.url).pathname.replace(/\/+$/, '');

const report = await createHarnessReport({ name: 'website', artifactsDir: values.artifacts });
report.setMeta('chromePath', chromePath);
report.setMeta('distDir', distDir);
report.setMeta('basePath', basePath || '/');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const failedRequests = [];
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  let relPath = decodeURIComponent(url.pathname);
  if (basePath && (relPath === basePath || relPath.startsWith(`${basePath}/`))) {
    relPath = relPath.slice(basePath.length) || '/';
  } else if (basePath) {
    failedRequests.push({ path: url.pathname, status: 404 });
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not Found');
    return;
  }
  if (relPath.endsWith('/')) relPath += 'index.html';
  const safePath = normalize(relPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
  let filePath = join(distDir, safePath);

  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    // Match GitHub Pages trailing-slash directory redirect.
    response.writeHead(301, { location: `${url.pathname}/${url.search}` });
    response.end();
    return;
  }
  if (!existsSync(filePath) && existsSync(`${filePath}.html`)) {
    filePath = `${filePath}.html`;
  }
  if (!existsSync(filePath)) {
    failedRequests.push({ path: url.pathname, status: 404 });
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not Found');
    return;
  }
  const content = await readFile(filePath);
  const contentType = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': contentType });
  response.end(content);
});

const profileDir = await mkdtemp(join(tmpdir(), 'mearl-website-verify-'));
let chrome;
let passed = false;
let failure;

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const siteBase = `${origin}${basePath}`;

  await report.step('static-json-endpoints', async () => {
    for (const jsonPath of [
      '/config.json',
      '/toolbox.json',
      '/toolbox-community.json',
    ]) {
      const res = await fetch(siteBase + jsonPath);
      assert.equal(res.status, 200, `${jsonPath} returned ${res.status}`);
      const parsed = await res.json();
      assert.equal(typeof parsed, 'object', `${jsonPath} must return JSON object`);
    }
  });

  await report.step('seo-and-social-assets', async () => {
    const robotsRes = await fetch(`${siteBase}/robots.txt`);
    assert.equal(robotsRes.status, 200, `/robots.txt returned ${robotsRes.status}`);
    const robots = await robotsRes.text();
    assert.match(robots, /Sitemap:\s+https:\/\/.+\/sitemap\.xml/);

    const sitemapRes = await fetch(`${siteBase}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200, `/sitemap.xml returned ${sitemapRes.status}`);
    const sitemap = await sitemapRes.text();
    const enHomeUrl = new URL('./', site.url).href;
    const zhHomeUrl = new URL('zh.html', site.url).href;
    assert.ok(sitemap.includes(`<loc>${enHomeUrl}</loc>`), `sitemap.xml missing ${enHomeUrl}`);
    assert.ok(sitemap.includes(`<loc>${zhHomeUrl}</loc>`), `sitemap.xml missing ${zhHomeUrl}`);
    assert.ok(!sitemap.includes('bridge.html'), 'sitemap.xml must exclude noindex bridge.html');
    assert.ok(!sitemap.includes('en/index.html'), 'sitemap.xml must exclude noindex en/index.html');
    assert.ok(!sitemap.includes('zh/index.html'), 'sitemap.xml must exclude noindex zh/index.html');
    assert.ok(!sitemap.includes('google6df041177c91bb9c'), 'sitemap.xml must exclude verification files');
  });

  chrome = await launchChrome({ chromePath, profileDir, headless: true });
  const { targetId } = await chrome.cdp.call('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await chrome.cdp.call('Target.attachToTarget', { targetId, flatten: true });

  const exceptions = [];
  await chrome.cdp.call('Runtime.enable', {}, sessionId);
  chrome.cdp.on('Runtime.exceptionThrown', (params, sid) => {
    if (sid !== sessionId) return;
    exceptions.push(
      params.exceptionDetails?.exception?.description ??
        params.exceptionDetails?.text ??
        'Uncaught exception',
    );
  });

  const evaluate = async expression => {
    const { result, exceptionDetails } = await chrome.cdp.call(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  };

  async function verifyRoute({ label, path, expectedPath, viewport = { width: 1280, height: 800 }, screenshot }) {
    const errorStart = exceptions.length;
    const failedStart = failedRequests.length;
    await chrome.cdp.call(
      'Emulation.setDeviceMetricsOverride',
      { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.width < 500 },
      sessionId,
    );
    const targetUrl = `${siteBase}${path}`;
    const fullExpectedPath = `${basePath}${expectedPath}`;
    // Navigate through about:blank so re-visiting the same route (e.g. desktop -> mobile) never reads stale DOM.
    await navigateAndWait(chrome.cdp, sessionId, 'about:blank');
    await chrome.cdp.call('Page.navigate', { url: targetUrl }, sessionId);
    await until(
      async () => {
        const state = await evaluate('[document.readyState, location.pathname, document.body?.innerText?.trim().length ?? 0]');
        if (!Array.isArray(state)) return false;
        const [ready, currentPath, textLen] = state;
        return ready === 'complete' && currentPath === fullExpectedPath && textLen > 20;
      },
      `${label} (${path} -> ${fullExpectedPath})`,
      15_000,
    );
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');

    const metrics = await evaluate(`(() => {
      const doc = document.documentElement;
      const offenders = doc.scrollWidth > doc.clientWidth + 2
        ? Array.from(document.querySelectorAll('*'))
            .map(el => ({ tag: el.tagName, cls: String(el.className || '').slice(0, 48), right: Math.round(el.getBoundingClientRect().right) }))
            .filter(item => item.right > doc.clientWidth + 2)
            .slice(0, 5)
        : [];
      const meta = name =>
        document.querySelector('meta[property="' + name + '"], meta[name="' + name + '"]')?.getAttribute('content') ?? '';
      const alternate = lang =>
        document.querySelector('link[rel="alternate"][hreflang="' + lang + '"]')?.getAttribute('href') ?? '';
      return {
        title: document.title,
        pathname: location.pathname,
        clientWidth: doc.clientWidth,
        scrollWidth: doc.scrollWidth,
        offenders,
        ogTitle: meta('og:title'),
        ogDescription: meta('og:description'),
        ogImage: meta('og:image'),
        twitterCard: meta('twitter:card'),
        hreflangEn: alternate('en'),
        hreflangZh: alternate('zh-CN'),
        hreflangDefault: alternate('x-default'),
        jsonLd: document.querySelector('script[type="application/ld+json"]')?.textContent ?? '',
      };
    })()`);

    assert.ok(metrics.title.length > 0, `${label}: empty document.title`);
    assert.ok(metrics.ogTitle.length > 0, `${label}: missing og:title`);
    assert.ok(metrics.ogDescription.length > 0, `${label}: missing og:description`);
    assert.match(metrics.ogImage, /^https:\/\/.+/, `${label}: invalid og:image (${metrics.ogImage})`);
    assert.equal(metrics.twitterCard, 'summary_large_image', `${label}: missing twitter:card`);
    assert.ok(metrics.hreflangEn.length > 0, `${label}: missing hreflang="en"`);
    assert.ok(metrics.hreflangZh.length > 0, `${label}: missing hreflang="zh-CN"`);
    assert.equal(metrics.hreflangDefault, metrics.hreflangEn, `${label}: hreflang="x-default" must match en`);
    assert.ok(metrics.jsonLd.length > 0, `${label}: missing JSON-LD structured data`);
    const parsedJsonLd = JSON.parse(metrics.jsonLd);
    assert.equal(parsedJsonLd['@context'], 'https://schema.org', `${label}: invalid JSON-LD @context`);
    assert.ok(Array.isArray(parsedJsonLd['@graph']) && parsedJsonLd['@graph'].length >= 3, `${label}: incomplete JSON-LD @graph`);
    assert.ok(
      metrics.scrollWidth <= metrics.clientWidth + 2,
      `${label}: horizontal overflow scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth} offenders=${JSON.stringify(metrics.offenders)}`,
    );
    assert.equal(
      exceptions.length,
      errorStart,
      `${label}: uncaught exceptions: ${exceptions.slice(errorStart).join('; ')}`,
    );
    assert.equal(
      failedRequests.length,
      failedStart,
      `${label}: broken local assets: ${JSON.stringify(failedRequests.slice(failedStart))}`,
    );

    if (screenshot) {
      await evaluate(`Array.from(document.querySelectorAll('.hero-visual img.ink-art')).find(img => img.offsetWidth)?.decode()`);
      const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
      await report.saveArtifact(screenshot, Buffer.from(shot.data, 'base64'));
    }
    return metrics;
  }

  await report.step('zh-home-desktop', () =>
    verifyRoute({ label: 'zh-home-desktop', path: '/', expectedPath: '/', screenshot: 'screenshots/zh-desktop.png' }),
  );
  await report.step('zh-home-mobile', () =>
    verifyRoute({
      label: 'zh-home-mobile',
      path: '/',
      expectedPath: '/',
      viewport: { width: 390, height: 844 },
      screenshot: 'screenshots/zh-mobile.png',
    }),
  );
  await report.step('theme-drawings', async () => {
    const initial = await evaluate('document.documentElement.dataset.theme');
    const other = initial === 'dark' ? 'light' : 'dark';
    const drawings = () => evaluate(`Promise.all(Array.from(document.querySelectorAll('img.ink-art'))
      .filter(image => image.offsetWidth)
      .map(async image => {
        image.loading = 'eager';
        await image.decode();
        return { theme: image.dataset.inkTheme, src: image.currentSrc, width: image.width, height: image.height };
      }))`);
    const original = await drawings();
    assert.ok(original.length > 0, 'Missing homepage drawings');
    for (const theme of [other, initial]) {
      const ready = await evaluate(`new Promise(resolve => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          const hero = Array.from(document.querySelectorAll('.hero-visual img.ink-art')).find(img => img.offsetWidth);
          resolve(Boolean(hero?.naturalWidth));
        });
        observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
        document.querySelector('.theme-toggle').click();
        setTimeout(() => resolve(false), 5000);
      })`);
      assert.ok(ready, 'Hero must already be loaded when the theme changes');
      await until(() => evaluate(`document.documentElement.dataset.theme === '${theme}' &&
        !document.documentElement.classList.contains('theme-transition')`), `Switch to ${theme}`, 5000);
      const visible = await drawings();
      assert.equal(visible.length, original.length, `Unexpected drawing count in ${theme} mode`);
      for (let i = 0; i < original.length; i += 1) {
        assert.equal(visible[i].theme, theme, `Drawing ${i} theme mismatch`);
        assert.equal(visible[i].width, original[i].width, `Drawing ${i} width shifted in ${theme} mode`);
        assert.equal(visible[i].height, original[i].height, `Drawing ${i} height shifted in ${theme} mode`);
        if (theme === initial) {
          assert.equal(visible[i].src, original[i].src, `Drawing ${i} src did not restore`);
        } else {
          assert.notEqual(visible[i].src, original[i].src, `Drawing ${i} src did not switch in ${theme} mode`);
        }
      }
    }
  });
  await report.step('homepage-skills-grid', async () => {
    await verifyRoute({ label: 'zh-home-skills', path: '/', expectedPath: '/' });
    await evaluate('document.querySelector("#skills-ecosystem").scrollIntoView({ behavior: "instant" })');
    const summary = await evaluate(`(() => {
      const items = [...document.querySelectorAll('#skills-ecosystem .skill-list > li')];
      const adapters = [...document.querySelectorAll('#skills-ecosystem .skill-adapters-links > a')];
      return {
        count: items.length,
        hasCommunityBadge: items.some(li => Boolean(li.querySelector('.skill-badge'))),
        adapterCount: adapters.length,
      };
    })()`);
    assert.equal(summary.count, 4, `Expected 4 homepage skill cards, got ${summary.count}`);
    assert.ok(summary.hasCommunityBadge, 'Expected community skill badge on homepage');
    assert.equal(summary.adapterCount, 2, `Expected 2 homepage adapter cards, got ${summary.adapterCount}`);
    if (values.artifacts) {
      const initialTheme = await evaluate('document.documentElement.dataset.theme');
      const otherTheme = initialTheme === 'dark' ? 'light' : 'dark';
      const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
      await report.saveArtifact(`screenshots/home-skills-${initialTheme}.png`, Buffer.from(shot.data, 'base64'));
      await evaluate('document.querySelector(".theme-toggle").click()');
      await until(() => evaluate(`document.documentElement.dataset.theme === "${otherTheme}" && !document.documentElement.classList.contains("theme-transition")`), `${otherTheme} theme`, 5000);
      const otherShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
      await report.saveArtifact(`screenshots/home-skills-${otherTheme}.png`, Buffer.from(otherShot.data, 'base64'));
      await evaluate('document.querySelector(".theme-toggle").click()');
      await until(() => evaluate(`document.documentElement.dataset.theme === "${initialTheme}" && !document.documentElement.classList.contains("theme-transition")`), `${initialTheme} theme`, 5000);
    }
  });
  await report.step('skills-catalog-community-cards', async () => {
    await verifyRoute({
      label: 'skills-catalog',
      path: '/reference/skills.html',
      expectedPath: '/reference/skills.html',
    });
    const layout = await evaluate(`(() => {
      const lists = [...document.querySelectorAll('.docs-skill-catalog > ul')]
        .filter(ul => ul.querySelector(':scope > li > p:nth-child(3) > code:first-child'));
      return lists.map(ul => {
        const style = getComputedStyle(ul);
        const firstCard = ul.querySelector(':scope > li');
        return {
          display: style.display,
          listStyleType: style.listStyleType,
          count: ul.querySelectorAll(':scope > li').length,
          cardWidth: firstCard ? Math.round(firstCard.getBoundingClientRect().width) : 0,
          hasCopyBtn: Boolean(firstCard?.querySelector('.skill-copy-btn')),
        };
      });
    })()`);
    assert.ok(layout.length >= 2, `Expected official and community skill card grids, got ${layout.length}`);
    for (const grid of layout) {
      assert.equal(grid.display, 'grid');
      assert.equal(grid.listStyleType, 'none');
      assert.ok(grid.hasCopyBtn, 'Expected copy install button in skill card');
    }
    assert.ok(
      Math.abs(layout[0].cardWidth - layout[1].cardWidth) <= 2,
      `Community card width (${layout[1].cardWidth}) should match official card width (${layout[0].cardWidth})`,
    );
    await evaluate('document.querySelector(".docs-skill-catalog h2")?.scrollIntoView({ behavior: "instant" })');
    if (values.artifacts) {
      const initialTheme = await evaluate('document.documentElement.dataset.theme');
      const otherTheme = initialTheme === 'dark' ? 'light' : 'dark';
      const shot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
      await report.saveArtifact(`screenshots/skills-community-${initialTheme}.png`, Buffer.from(shot.data, 'base64'));
      await evaluate('document.querySelector(".theme-toggle").click()');
      await until(() => evaluate(`document.documentElement.dataset.theme === "${otherTheme}" && !document.documentElement.classList.contains("theme-transition")`), `${otherTheme} theme`, 5000);
      const otherShot = await chrome.cdp.call('Page.captureScreenshot', { format: 'png' }, sessionId);
      await report.saveArtifact(`screenshots/skills-community-${otherTheme}.png`, Buffer.from(otherShot.data, 'base64'));
      await evaluate('document.querySelector(".theme-toggle").click()');
      await until(() => evaluate(`document.documentElement.dataset.theme === "${initialTheme}" && !document.documentElement.classList.contains("theme-transition")`), `${initialTheme} theme`, 5000);
    }
  });
  await report.step('comparison-link', async () => {
    await verifyRoute({ label: 'comparison', path: '/#comparison', expectedPath: '/' });
    await until(() => evaluate('document.querySelector(".comparison-table").offsetHeight > 0'), 'comparison table visible', 5000);
  });
  await report.step('en-trailing-slash-redirect', () =>
    verifyRoute({
      label: 'en-redirect',
      path: '/en/',
      expectedPath: '/',
      screenshot: 'screenshots/en-desktop.png',
    }),
  );
  await report.step('zh-trailing-slash-redirect', () =>
    verifyRoute({
      label: 'zh-redirect',
      path: '/zh/',
      expectedPath: '/zh.html',
    }),
  );
  await report.step('installed-guide-page', () =>
    verifyRoute({ label: 'installed-guide', path: '/installed.html', expectedPath: '/installed.html' }),
  );
  await report.step('quick-start-page', () =>
    verifyRoute({ label: 'quick-start', path: '/quick-start.html', expectedPath: '/quick-start.html' }),
  );
  await report.step('guide-mock-example', async () => {
    const path = '/web-debugging.html';
    await verifyRoute({ label: 'debugging', path, expectedPath: path, viewport: { width: 390, height: 844 } });
    const readExample = () => evaluate(`(() => {
      const example = document.querySelector('.mock-example');
      const response = [...example.querySelectorAll('pre')].find(node => node.offsetWidth);
      return {
        sailings: JSON.parse(response.textContent).sailings,
        displayed: [...example.querySelectorAll('time')].filter(node => node.offsetWidth).map(node => node.textContent),
        message: example.querySelector('[role="status"]').innerText.trim(),
        checked: example.querySelector('input').checked,
      };
    })()`);
    const initial = await readExample();
    assert.ok(initial.sailings.length > 0 && !initial.checked);
    assert.deepEqual(initial.displayed, initial.sailings);
    await evaluate('document.querySelector(".mock-example label").click()');
    const empty = await readExample();
    assert.ok(empty.checked && empty.message && empty.message !== initial.message);
    assert.deepEqual(empty.sailings, []);
    assert.deepEqual(empty.displayed, []);
    await evaluate('document.querySelector(".mock-example input").click()');
    assert.deepEqual(await readExample(), initial, 'Disabling the mock must restore the original timetable');
  });
  await report.step('guide-device-preview', async () => {
    const path = '/emulation.html';
    await verifyRoute({ label: 'emulation', path, expectedPath: path });
    await evaluate(`(async () => {
      const image = Array.from(document.querySelectorAll('.device-preview img')).find(node => node.offsetWidth);
      image.loading = 'eager';
      await image.decode();
    })()`);
  });
  await report.step('guide-architecture-diagrams', async () => {
    const checkedAnchors = new Map();
    const cases = [
      ['intro-en-desktop', '/introduction.html', '#capabilities', { width: 1280, height: 900 }, 'arch-svg-desktop', 16],
      ['intro-zh-desktop', '/zh/introduction.html', '#capabilities', { width: 1280, height: 900 }, 'arch-svg-desktop', 16],
      ['intro-en-mobile', '/introduction.html', '#capabilities', { width: 390, height: 844 }, 'arch-svg-mobile', 16],
      ['intro-zh-mobile', '/zh/introduction.html', '#capabilities', { width: 390, height: 844 }, 'arch-svg-mobile', 16],
      ['authreq-en-desktop', '/authenticated-requests.html', '#replay', { width: 1280, height: 900 }, 'arch-svg-desktop', 2],
      ['authreq-zh-mobile', '/zh/authenticated-requests.html', '#replay', { width: 390, height: 844 }, 'arch-svg-mobile', 2],
      ['browsers-en-desktop', '/browsers.html', '#local-architecture', { width: 1280, height: 900 }, 'arch-svg-desktop', 8],
      ['browsers-zh-mobile', '/zh/browsers.html', '#local-architecture', { width: 390, height: 844 }, 'arch-svg-mobile', 8],
      ['desktop-mobile-en-desktop', '/desktop-and-mobile.html', '#workflow', { width: 1280, height: 900 }, 'arch-svg-desktop', 6],
      ['desktop-mobile-zh-mobile', '/zh/desktop-and-mobile.html', '#workflow', { width: 390, height: 844 }, 'arch-svg-mobile', 6],
      ['ego-en-desktop', '/ego-lite.html', '#extension-agent', { width: 1280, height: 900 }, 'arch-svg-desktop', 3],
      ['ego-zh-mobile', '/zh/ego-lite.html', '#extension-agent', { width: 390, height: 844 }, 'arch-svg-mobile', 3],
      ['skills-en-desktop', '/skill-plugins.html', '#plugin-architecture', { width: 1280, height: 900 }, 'arch-svg-desktop', 3],
      ['skills-zh-mobile', '/zh/skill-plugins.html', '#plugin-architecture', { width: 390, height: 844 }, 'arch-svg-mobile', 3],
    ];
    for (const [label, path, selector, viewport, expectedClass, minLinks] of cases) {
      await verifyRoute({ label, path, expectedPath: path, viewport });
      const state = await evaluate(`(() => {
        const svgs = Array.from(document.querySelectorAll('${selector} svg.arch-svg'));
        const allIds = svgs.flatMap(svg => Array.from(svg.querySelectorAll('[id]')).map(el => el.id));
        const duplicateIds = allIds.filter((id, idx) => allIds.indexOf(id) !== idx);
        const visible = svgs.filter(node => getComputedStyle(node).display !== 'none');
        const active = visible[0];
        const links = active ? Array.from(active.querySelectorAll('a[href]')).map(a => a.getAttribute('href')) : [];
        return {
          visibleCount: visible.length,
          activeMatches: active?.classList.contains('${expectedClass}') ?? false,
          width: active ? Math.round(active.getBoundingClientRect().width) : 0,
          duplicateIds,
          links,
        };
      })()`);
      assert.equal(state.visibleCount, 1, `${label}: expected exactly one visible architecture SVG`);
      assert.ok(state.activeMatches, `${label}: expected ${expectedClass} to be active`);
      assert.ok(state.width > 280, `${label}: architecture SVG width unexpectedly small (${state.width})`);
      assert.deepEqual(state.duplicateIds, [], `${label}: duplicate SVG IDs found`);
      assert.ok(state.links.length >= minLinks, `${label}: expected at least ${minLinks} architecture links, got ${state.links.length}`);
      for (const href of new Set(state.links)) {
        assert.ok(href && href.startsWith(`${basePath}/`), `${label}: unexpected link target ${href}`);
        if (checkedAnchors.has(href)) continue;
        const [targetPath, fragment] = href.split('#');
        const res = await fetch(`${origin}${targetPath}`);
        assert.equal(res.status, 200, `${label}: broken diagram link ${href} (${res.status})`);
        if (fragment) {
          const html = await res.text();
          assert.ok(
            html.includes(`id="${fragment}"`),
            `${label}: missing anchor #${fragment} in ${targetPath}`,
          );
        }
        checkedAnchors.set(href, true);
      }
    }
  });

  assert.deepEqual(failedRequests, []);
  assert.deepEqual(exceptions, []);
  passed = true;
} catch (error) {
  failure = error;
  if (chrome) {
    await report.saveArtifact('chrome-stderr.log', chrome.getStderr());
  }
  throw error;
} finally {
  if (chrome) await chrome.close();
  server.close();
  const summary = await report.finalize({ passed, error: failure });
  console.log(JSON.stringify({ passed: summary.passed, durationMs: summary.durationMs, steps: summary.steps.length }));
  await cleanupDir(profileDir);
}
