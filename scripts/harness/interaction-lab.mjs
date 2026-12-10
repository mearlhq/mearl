import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export function createAccountMenuFixture(origin) {
  const packageId = 'smoke-accounts';
  const prefix = '/mearl-smoke-accounts/';
  const records = ['west', 'east'].map((site, index) => ({
    id: index + 1,
    principalId: 10001 + index,
    loginId: 'qa-account',
    site,
    reborrowSelector: `qa/${site}/${index + 1}`,
  }));
  const [west, east] = records;
  let active = [...records];
  let reborrowGate;
  const calls = [];
  const resources = {
    'extension.json': JSON.stringify({
      schemaVersion: 1,
      operations: {
        accounts: { hook: 'accounts.fixture', setting: 'accountsEnabled' },
        accountIdentity: { hook: 'accounts.identity' },
      },
      logins: { accounts: { url: origin + prefix + 'login', title: { en: 'Accounts' } } },
    }),
    'runtime.cjs': `module.exports = host => ({
      identity: () => ({ success: true, data: { value: '', watch: [] } }),
      accounts: async input => {
        if (input.command === 'normalize') return { success: true, data: input.accounts };
        const url = new URL(${JSON.stringify(origin + prefix + 'operation')});
        for (const [key, value] of Object.entries(input)) url.searchParams.set(key, String(value));
        const response = await host.request({ url: url.href });
        return JSON.parse(response.body);
      }
    });`,
  };
  const manifest = {
    schemaVersion: 1,
    id: packageId,
    version: '1.0.0',
    resources: Object.fromEntries(Object.entries(resources).map(([name, bytes]) => [
      name, { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: Buffer.byteLength(bytes) },
    ])),
    contributions: {
      extension: 'extension.json',
      browserRuntimes: {
        extension: { entry: 'runtime.cjs', bindings: { 'accounts.fixture': 'accounts', 'accounts.identity': 'identity' } },
      },
    },
  };
  return {
    packages: { [packageId]: { source: origin + prefix + 'bundle.json', targets: ['browser'] } },
    calls,
    expireEast() { active = [west]; },
    holdNextReborrow() {
      const { promise, resolve } = Promise.withResolvers();
      reborrowGate = promise;
      return resolve;
    },
    respond(url, response) {
      if (url.origin !== origin || !url.pathname.startsWith(prefix)) return false;
      const name = url.pathname.slice(prefix.length);
      response.setHeader('content-type', 'application/json');
      if (name === 'bundle.json') response.end(JSON.stringify(manifest));
      else if (Object.hasOwn(resources, name)) response.end(resources[name]);
      else if (name === 'login' || name === 'ticket') {
        response.setHeader('content-type', 'text/html');
        response.end('<!doctype html><title>Account login fixture</title>');
      } else if (name === 'operation') {
        const input = Object.fromEntries(url.searchParams);
        calls.push(input);
        let data;
        switch (input.command) {
          case 'list':
            data = { accountList: active, totalNum: active.length, pagedNum: 10 };
            break;
          case 'borrow':
            if (input.input === 'east-test-account') data = east;
            break;
          case 'reborrow':
            data = records.find(account => account.reborrowSelector === input.selector);
            if (data && reborrowGate) {
              const pending = reborrowGate;
              reborrowGate = undefined;
              void pending.then(() => {
                active = records.filter(account => account === west || account === data);
                response.end(JSON.stringify({ success: true, data }));
              });
              return true;
            }
            if (data) active = records.filter(account => account === west || account === data);
            break;
          case 'sso':
            data = origin + prefix + 'ticket';
            break;
          case 'qr':
            data = { url: origin + prefix + 'ticket' };
            break;
          case 'loginContext':
            data = { supported: false };
            break;
        }
        response.end(JSON.stringify(data === undefined
          ? { success: false, error: 'Unexpected fixture account operation' }
          : { success: true, data }));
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
        ? 'uploaded:' + file.name + ':' + file.size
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
