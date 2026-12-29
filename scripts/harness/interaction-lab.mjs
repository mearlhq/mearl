import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export function createAccountMenuFixture(origin) {
  const packageId = 'smoke-accounts';
  const prefix = '/mearl-smoke-accounts/';
  let commitGate;
  const calls = [];
  const popoverHtml = `<style>
    :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; color: var(--color-text-primary, #111827); font-size: 12px; }
    .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-weight: 600; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--color-border, #e5e7eb); margin-bottom: 6px; }
    .muted { color: var(--color-text-secondary, #6b7280); font-size: 11px; }
    .btn { padding: 4px 8px; border-radius: 5px; border: 1px solid var(--color-border, #d1d5db); background: var(--color-bg-secondary, #f3f4f6); color: inherit; cursor: pointer; font-size: 11px; }
    .btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  </style>
  <div id="app">Loading...</div>
  <script>
    (async () => {
      const root = document.getElementById('app');
      const applyTheme = ctx => {
        const appearance = ctx && ctx.appearance;
        if (!appearance) return;
        document.documentElement.className = appearance.className || '';
        document.documentElement.style.colorScheme = appearance.colorScheme || '';
        for (const [k, v] of Object.entries(appearance.variables || {})) {
          document.documentElement.style.setProperty(k, v);
        }
      };
      const boot = await window.mearlView.ready();
      applyTheme(boot.context);
      window.mearlView.onContext(applyTheme);
      const render = state => {
        root.innerHTML =
          '<div class="header"><span>Header Widget</span><span class="muted" id="active">' + (state.active || 'none') + '</span></div>' +
          '<div class="row"><div><div>qa-east</div><div class="muted">Revision-pinned popover</div></div>' +
          '<button class="btn btn-primary" id="switch-east">Activate East</button></div>' +
          '<div class="row"><div><div>qa-west</div><div class="muted">Saved count: ' + (state.saves || 0) + '</div></div>' +
          '<button class="btn" id="switch-west">Activate West</button></div>';
        const bind = (id, label) => {
          document.getElementById(id).addEventListener('click', async () => {
            const next = await window.mearlView.call('invoke', { action: 'activate', input: { label } });
            render(next);
            await window.mearlView.call('badge.refresh');
          });
        };
        bind('switch-east', 'qa-east');
        bind('switch-west', 'qa-west');
        void window.mearlView.call('popover.resize', { width: 280, height: Math.max(130, document.body.scrollHeight + 4) });
      };
      const initial = await window.mearlView.call('invoke', { action: 'read', input: {} });
      render(initial);
      await window.mearlView.call('mounted');
    })();
  </script>`;
  const widgetDefinition = JSON.stringify({
    schemaVersion: 2,
    id: 'accounts',
    title: { en: 'Test Accounts', zh_CN: '测试账号' },
    icon: 'user',
    surfaces: ['popup', 'panel'],
    settingRef: 'accountsEnabled',
    badge: {
      hook: 'widget.badge',
      placeholder: { en: 'Accounts', zh_CN: '账号' },
      cacheLabel: true,
    },
    popover: {
      entry: 'views/header-widget.bin',
      actions: {
        read: { hook: 'widget.read', settingRef: 'accountsEnabled', disabledResult: { active: '', saves: 0 } },
        activate: { hook: 'widget.activate', settingRef: 'accountsEnabled', disabledResult: { active: '', saves: 0 } },
      },
      width: 280,
      maxHeight: 360,
    },
  });
  const secondWidgetDefinition = JSON.stringify({
    schemaVersion: 2,
    id: 'env-status',
    title: { en: 'Env Status', zh_CN: '环境状态' },
    icon: 'globe',
    surfaces: ['popup', 'panel'],
    badge: {
      hook: 'widget.envBadge',
      placeholder: { en: 'Env', zh_CN: '环境' },
    },
    popover: {
      entry: 'views/header-widget.bin',
      actions: {
        read: { hook: 'widget.read' },
        activate: { hook: 'widget.activate' },
      },
      width: 260,
      maxHeight: 280,
    },
  });
  const resources = {
    'widgets/accounts.json': widgetDefinition,
    'widgets/env.json': secondWidgetDefinition,
    'views/header-widget.bin': popoverHtml,
    'runtime.cjs': `module.exports = host => ({
      badge: async () => {
        const state = (await host.storage.get('state')) || { active: '', saves: 0 };
        return { label: state.active || '', tone: state.active ? 'active' : 'default' };
      },
      envBadge: async () => ({ label: 'QA', tone: 'active' }),
      read: async () => (await host.storage.get('state')) || { active: '', saves: 0 },
      activate: async input => {
        const url = new URL(${JSON.stringify(origin + prefix + 'operation')});
        url.searchParams.set('command', 'activate');
        url.searchParams.set('label', String(input.label || ''));
        await host.request({ url: url.href });
        const previous = (await host.storage.get('state')) || { active: '', saves: 0 };
        const next = { active: String(input.label || ''), saves: (previous.saves || 0) + 1 };
        await host.storage.set('state', next);
        return next;
      }
    });`,
  };
  const manifest = {
    schemaVersion: 2,
    id: packageId,
    version: '2.0.0',
    resources: Object.fromEntries(Object.entries(resources).map(([name, bytes]) => [
      name, { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: Buffer.byteLength(bytes) },
    ])),
    contributions: {
      settings: {
        accountsEnabled: { type: 'boolean', label: { en: 'Accounts', zh_CN: '账号' }, default: true },
      },
      ui: {
        headerWidgets: ['widgets/accounts.json', 'widgets/env.json'],
      },
      runtimes: {
        browser: {
          extension: {
            entry: 'runtime.cjs',
            bindings: {
              'widget.badge': 'badge',
              'widget.envBadge': 'envBadge',
              'widget.read': 'read',
              'widget.activate': 'activate',
            },
          },
        },
      },
    },
  };
  return {
    packages: { [packageId]: { source: origin + prefix + 'bundle.json', targets: ['browser'] } },
    calls,
    holdNextCommit() {
      const { promise, resolve } = Promise.withResolvers();
      commitGate = promise;
      return resolve;
    },
    respond(url, response) {
      if (url.origin !== origin || !url.pathname.startsWith(prefix)) return false;
      const name = url.pathname.slice(prefix.length);
      response.setHeader('content-type', 'application/json');
      if (name === 'bundle.json') response.end(JSON.stringify(manifest));
      else if (Object.hasOwn(resources, name)) response.end(resources[name]);
      else if (name === 'operation') {
        const input = Object.fromEntries(url.searchParams);
        calls.push(input);
        if (commitGate) {
          const pending = commitGate;
          commitGate = undefined;
          void pending.then(() => {
            response.end(JSON.stringify({ success: true, label: input.label }));
          });
          return true;
        }
        response.end(JSON.stringify({ success: true, label: input.label }));
      } else {
        response.writeHead(404).end();
      }
      return true;
    },
  };
}

const FRAME_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Interaction Lab Frame</title></head>
<body>
  <h2>Embedded Frame</h2>
  <button id="frame-btn" type="button">Frame Action</button>
  <p id="frame-status">frame-idle</p>
  <script>
    document.getElementById('frame-btn').addEventListener('click', () => {
      document.getElementById('frame-status').textContent = 'frame-clicked';
    });
  </script>
</body>
</html>`;

const LAB_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Mearl Interaction Lab</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 20px; color: #111; background: #fff; }
    section { border: 1px solid #d4d4d8; border-radius: 8px; padding: 12px; margin-bottom: 12px; }
    #multiline-editor {
      min-height: 72px; border: 1px solid #71717a; border-radius: 6px; padding: 8px;
      white-space: pre-wrap; outline: none;
    }
    .overlay-backdrop {
      position: fixed; inset: 0; background: rgba(0,0,0,0.15);
      display: flex; align-items: center; justify-content: center; z-index: 9999;
    }
    .overlay-card {
      background: #fff; border: 1px solid #52525b; border-radius: 8px; padding: 12px; min-width: 220px;
    }
    [role="menuitem"] {
      display: block; width: 100%; text-align: left; padding: 6px 10px;
      margin: 4px 0; border: 1px solid #d4d4d8; border-radius: 4px; background: #fafafa; cursor: pointer;
    }
  </style>
</head>
<body>
  <h1>Mearl Interaction Lab</h1>

  <section id="form-section">
    <h2>Controlled Form</h2>
    <form id="lab-form">
      <label for="search-input">Search Query</label>
      <input id="search-input" name="query" type="text" placeholder="Enter query" />
      <label for="priority-select">Priority</label>
      <select id="priority-select" name="priority">
        <option value="low">Low</option>
        <option value="high">High</option>
      </select>
      <button id="submit-form" type="submit">Submit Query</button>
    </form>
    <p id="form-status">form-idle</p>
  </section>

  <section id="editor-section">
    <h2>Multiline ContentEditable</h2>
    <div id="multiline-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Release Notes"></div>
    <button id="save-note" type="button">Save Note</button>
    <button id="copy-share-link" type="button">Copy Share Link</button>
    <p id="editor-submit-guard">no-premature-enter</p>
    <pre id="note-output"></pre>
  </section>

  <section id="overlay-section">
    <h2>Deep Overlay ARIA Menu</h2>
    <button id="open-menu" type="button" aria-haspopup="menu" aria-expanded="false">Open Actions Menu</button>
    <p id="menu-result">menu-idle</p>
  </section>

  <section id="shadow-section">
    <h2>Shadow DOM</h2>
    <div id="shadow-host"></div>
  </section>

  <section id="frame-section">
    <h2>Same-Origin Frame</h2>
    <iframe id="lab-iframe" title="Lab Frame" src="/frame.html" width="320" height="110"></iframe>
  </section>

  <section id="network-section">
    <h2>SPA &amp; Network Mock</h2>
    <button id="fetch-data" type="button">Load Items</button>
    <button id="spa-nav" type="button">Open SPA Detail</button>
    <p id="spa-status">route:/</p>
    <pre id="api-output">api-idle</pre>
  </section>

  <section id="upload-section">
    <h2>File Upload</h2>
    <label for="file-upload">Attachment</label>
    <input id="file-upload" type="file" />
    <p id="upload-status">upload-idle</p>
  </section>

  <section id="keyboard-section">
    <h2>Keyboard Press</h2>
    <input id="shortcut-input" type="text" aria-label="Shortcut Box" placeholder="Press Enter" />
    <p id="shortcut-status">key-idle</p>
  </section>

  <script>
    // 1. Controlled Form
    document.getElementById('lab-form').addEventListener('submit', event => {
      event.preventDefault();
      const q = document.getElementById('search-input').value;
      const p = document.getElementById('priority-select').value;
      document.getElementById('form-status').textContent = 'submitted:' + q + ':' + p;
    });

    // 2. Multiline contenteditable with bare-Enter submit trap (like chat/comment inputs)
    const editor = document.getElementById('multiline-editor');
    editor.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        document.getElementById('editor-submit-guard').textContent = 'premature-enter';
      }
    });
    document.getElementById('save-note').addEventListener('click', () => {
      const normalized = editor.innerText.replace(/\\r\\n/g, '\\n').trim();
      document.getElementById('note-output').textContent = normalized;
    });
    document.getElementById('copy-share-link').addEventListener('click', () => {
      void navigator.clipboard?.writeText('https://lab.example/shared/release-42');
    });

    // 3. Deep Overlay / Portal ARIA Menu
    const openMenuBtn = document.getElementById('open-menu');
    openMenuBtn.addEventListener('click', () => {
      document.getElementById('overlay-portal')?.remove();
      openMenuBtn.setAttribute('aria-expanded', 'true');
      const portal = document.createElement('div');
      portal.id = 'overlay-portal';
      portal.innerHTML =
        '<div class="overlay-backdrop"><div class="layer-a"><div class="layer-b">' +
        '<div class="overlay-card" role="menu" aria-label="Release Actions">' +
        '<div role="menuitem" tabindex="0" data-action="canary">Deploy Canary</div>' +
        '<div role="menuitem" tabindex="0" data-action="archive">Archive Item</div>' +
        '</div></div></div></div>';
      portal.querySelectorAll('[role="menuitem"]').forEach(item => {
        item.addEventListener('click', () => {
          document.getElementById('menu-result').textContent = 'selected:' + item.dataset.action;
          openMenuBtn.setAttribute('aria-expanded', 'false');
          portal.remove();
        });
      });
      document.body.appendChild(portal);
    });

    // 4. Shadow DOM
    const shadow = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
    shadow.innerHTML =
      '<button id="shadow-btn" type="button">Shadow Ping</button>' +
      '<span id="shadow-status">shadow-idle</span>';
    shadow.getElementById('shadow-btn').addEventListener('click', () => {
      shadow.getElementById('shadow-status').textContent = 'shadow-pong';
    });

    // 6. SPA Navigation & Fetch
    async function loadItems(query = '') {
      const res = await fetch('/api/items' + query);
      const data = await res.json();
      document.getElementById('api-output').textContent = JSON.stringify(data);
    }
    document.getElementById('fetch-data').addEventListener('click', () => {
      void loadItems('');
    });
    document.getElementById('spa-nav').addEventListener('click', () => {
      history.pushState({ view: 'detail' }, '', '/spa/detail');
      document.getElementById('spa-status').textContent = 'route:/spa/detail';
      void loadItems('?view=detail');
    });

    // 7. File Upload
    document.getElementById('file-upload').addEventListener('change', event => {
      const file = event.target.files?.[0];
      document.getElementById('upload-status').textContent = file
        ? 'uploaded:' + file.name + ':' + file.size + ':' + file.type
        : 'upload-idle';
    });

    // 8. Keyboard Press
    document.getElementById('shortcut-input').addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        document.getElementById('shortcut-status').textContent =
          'enter:' + event.target.value;
      }
    });
  </script>
</body>
</html>`;

export async function startInteractionLab() {
  const requests = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    requests.push({ method: request.method, pathname: url.pathname, search: url.search });

    if (url.pathname === '/' || url.pathname === '/spa/detail') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(LAB_HTML);
      return;
    }
    if (url.pathname === '/frame.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(FRAME_HTML);
      return;
    }
    if (url.pathname === '/api/items') {
      if (url.searchParams.get('view') === 'detail') {
        await delay(120);
      }
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ source: 'live', view: url.searchParams.get('view') ?? 'list', count: 2 }));
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not Found');
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    requests,
    close: () =>
      new Promise(resolveClose => {
        server.closeAllConnections?.();
        server.close(() => resolveClose());
      }),
  };
}
