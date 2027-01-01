import { executePipeline } from './pipeline.mjs';
import { Strategy, SUPPORTED_STRATEGIES } from './shim.mjs';

const UNSUPPORTED_SELECTOR_RE =
  /(?:^xpath=|^text=|^role=|^css=|^id=|>>|:has-text\(|:text\(|:text-is\(|:visible\b|:nth-match\()/i;

function assertSupportedSelector(selector) {
  if (typeof selector !== 'string' || !selector.trim()) {
    throw new Error('CSS selector must be a non-empty string');
  }
  if (UNSUPPORTED_SELECTOR_RE.test(selector.trim())) {
    throw new Error(
      `Unsupported Playwright selector syntax in mearl-opencli: ${selector} (only standard CSS selectors are supported)`,
    );
  }
  return selector.trim();
}

function parseStrictNumber(rawValue) {
  if (typeof rawValue === 'number') return rawValue;
  if (typeof rawValue === 'string' && rawValue.trim() !== '') return Number(rawValue);
  return Number.NaN;
}

function coerceAdapterArg(def, rawValue) {
  const type = String(def.type || 'string').toLowerCase();
  if (type === 'int' || type === 'integer') {
    const num = parseStrictNumber(rawValue);
    if (!Number.isInteger(num)) throw new Error(`参数 ${def.name} 必须是整数`);
    return num;
  }
  if (type === 'float' || type === 'number') {
    const num = parseStrictNumber(rawValue);
    if (!Number.isFinite(num)) throw new Error(`参数 ${def.name} 必须是数字`);
    return num;
  }
  if (type === 'bool' || type === 'boolean') {
    if (typeof rawValue === 'boolean') return rawValue;
    const lowered = String(rawValue).trim().toLowerCase();
    if (lowered === 'true' || lowered === '1') return true;
    if (lowered === 'false' || lowered === '0') return false;
    throw new Error(`参数 ${def.name} 必须是布尔值`);
  }
  return String(rawValue);
}

export function resolveAdapterArguments(adapter, positional = [], named = {}) {
  if (!Array.isArray(positional) || positional.some(value => typeof value !== 'string')) {
    throw new Error('位置参数必须是字符串数组');
  }
  if (!named || typeof named !== 'object' || Array.isArray(named)) {
    throw new Error('args 必须是参数对象');
  }
  const defs = Array.isArray(adapter.args) ? adapter.args : [];
  const byName = new Map(defs.map(def => [def.name, def]));
  const result = Object.create(null);

  for (const [key, value] of Object.entries(named)) {
    if (defs.length > 0 && !byName.has(key)) {
      throw new Error(`未知适配器参数: ${key}`);
    }
    result[key] = byName.has(key) ? coerceAdapterArg(byName.get(key), value) : value;
  }

  const remaining = defs.filter(def => !Object.hasOwn(result, def.name));
  if (positional.length > remaining.length && defs.length > 0) {
    throw new Error(`适配器 ${adapter.id} 的位置参数过多`);
  }
  positional.forEach((value, index) => {
    const def = remaining[index];
    if (def) result[def.name] = coerceAdapterArg(def, value);
  });

  for (const def of defs) {
    if (!Object.hasOwn(result, def.name) && def.default !== undefined) {
      result[def.name] = def.default;
    }
    const value = result[def.name];
    if (def.required && (value === undefined || value === null || value === '')) {
      throw new Error(`缺少必填参数: ${def.name}`);
    }
    if (value !== undefined && Array.isArray(def.choices) && !def.choices.includes(value)) {
      throw new Error(`参数 ${def.name} 必须是以下值之一: ${def.choices.join(', ')}`);
    }
  }
  return result;
}

function createLocator(tab, selector, index = null) {
  assertSupportedSelector(selector);
  const pickNodeExpr = `(sel, idx) => {
    const nodes = Array.from(document.querySelectorAll(sel));
    return idx === null ? nodes[0] ?? null : nodes[idx] ?? null;
  }`;
  return {
    first() {
      return createLocator(tab, selector, 0);
    },
    nth(n) {
      if (!Number.isInteger(n) || n < 0) throw new Error('locator.nth requires a non-negative integer');
      return createLocator(tab, selector, n);
    },
    count() {
      return tab.eval('(sel) => document.querySelectorAll(sel).length', selector);
    },
    textContent() {
      return tab.eval(
        `(sel, idx) => { const el = (${pickNodeExpr})(sel, idx); return el ? el.textContent : null; }`,
        selector,
        index,
      );
    },
    innerText() {
      return tab.eval(
        `(sel, idx) => { const el = (${pickNodeExpr})(sel, idx); return el ? el.innerText : null; }`,
        selector,
        index,
      );
    },
    getAttribute(attr) {
      return tab.eval(
        `(sel, idx, name) => { const el = (${pickNodeExpr})(sel, idx); return el ? el.getAttribute(name) : null; }`,
        selector,
        index,
        attr,
      );
    },
    inputValue() {
      return tab.eval(
        `(sel, idx) => { const el = (${pickNodeExpr})(sel, idx); return el && 'value' in el ? el.value : null; }`,
        selector,
        index,
      );
    },
    async click() {
      if (index === null || index === 0) {
        return tab.invoke('page_click', { selector });
      }
      return tab.eval(
        `(sel, idx) => { const el = (${pickNodeExpr})(sel, idx); if (!el) throw new Error('Element not found'); el.click(); }`,
        selector,
        index,
      );
    },
    async fill(value) {
      if (index === null || index === 0) {
        return tab.invoke('page_type', { selector, text: String(value), clearFirst: true });
      }
      return tab.eval(
        `(sel, idx, val) => { const el = (${pickNodeExpr})(sel, idx); if (!el) throw new Error('Element not found'); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }`,
        selector,
        index,
        String(value),
      );
    },
    evaluateAll(fn, arg) {
      const fnSrc = typeof fn === 'function' ? fn.toString() : String(fn);
      return tab.eval(
        `(sel, extra) => (${fnSrc})(Array.from(document.querySelectorAll(sel)), extra)`,
        selector,
        arg,
      );
    },
  };
}

function matchesPattern(url, pattern) {
  if (!pattern) return true;
  if (pattern instanceof RegExp) return pattern.test(url);
  return String(url).includes(String(pattern));
}

function normalizeInterceptedRequest(req) {
  const rawBody = req?.responseBody ?? req?.body ?? '';
  const bodyText = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? '');
  const status = req?.status ?? req?.statusCode ?? 0;
  const headers = req?.responseHeaders ?? req?.headers ?? {};
  return {
    url: req?.url ?? '',
    method: req?.method ?? 'GET',
    status,
    headers,
    body: rawBody,
    response: {
      status,
      headers,
      text: async () => bodyText,
      json: async () => (typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody),
    },
  };
}

export function createMearlPage(tab) {
  const interceptors = [];

  return {
    url() {
      return tab.url;
    },
    async getCurrentUrl() {
      return tab.url;
    },
    async goto(url, options = {}) {
      const result = await tab.invoke('page_navigate', { url });
      if (typeof options?.waitMs === 'number' && options.waitMs > 0) {
        await tab.invoke('page_wait', { time: options.waitMs });
      }
      return result;
    },
    evaluate(fnOrExpr, ...args) {
      if (typeof fnOrExpr === 'function') {
        const src = fnOrExpr.toString();
        if (args.length === 0) {
          return tab.eval(`(${src})()`);
        }
        return tab.eval(src, ...args);
      }
      return tab.eval(String(fnOrExpr), ...args);
    },
    evaluateOnce(fnOrExpr, ...args) {
      return this.evaluate(fnOrExpr, ...args);
    },
    evaluateWithArgs(fnOrExpr, ...args) {
      return this.evaluate(fnOrExpr, ...args);
    },
    click(selector) {
      return tab.invoke('page_click', { selector: assertSupportedSelector(selector) });
    },
    nativeClick(selector) {
      return tab.invoke('page_click', { selector: assertSupportedSelector(selector) });
    },
    fill(selector, value) {
      return tab.invoke('page_type', {
        selector: assertSupportedSelector(selector),
        text: String(value),
        clearFirst: true,
      });
    },
    async fillText(selector, value) {
      await tab.invoke('page_type', {
        selector: assertSupportedSelector(selector),
        text: String(value),
        clearFirst: true,
      });
      return { ok: true };
    },
    type(selector, value) {
      return tab.invoke('page_type', {
        selector: assertSupportedSelector(selector),
        text: String(value),
        clearFirst: false,
      });
    },
    nativeType(selector, value) {
      return tab.invoke('page_type', {
        selector: assertSupportedSelector(selector),
        text: String(value),
        clearFirst: false,
      });
    },
    insertText(text) {
      return tab.invoke('page_type', { text: String(text), clearFirst: false });
    },
    async press(selectorOrKey, maybeKey) {
      if (maybeKey !== undefined) {
        await tab.invoke('page_click', { selector: assertSupportedSelector(selectorOrKey) });
        return tab.invoke('page_press', { key: String(maybeKey) });
      }
      return tab.invoke('page_press', { key: String(selectorOrKey) });
    },
    pressKey(key) {
      return tab.invoke('page_press', { key: String(key) });
    },
    nativeKeyPress(key) {
      return tab.invoke('page_press', { key: String(key) });
    },
    waitForSelector(selector, options = {}) {
      return tab.invoke('page_wait', {
        selector: assertSupportedSelector(selector),
        state: options?.state ?? 'visible',
        ...(typeof options?.timeout === 'number' ? { timeout: options.timeout } : {}),
      });
    },
    wait(secondsOrOptions) {
      if (secondsOrOptions && typeof secondsOrOptions === 'object') {
        const opts = secondsOrOptions;
        return tab.invoke('page_wait', {
          ...(opts.selector ? { selector: assertSupportedSelector(opts.selector) } : {}),
          ...(opts.text ? { text: String(opts.text) } : {}),
          ...(opts.state ? { state: opts.state } : {}),
          ...(typeof opts.timeout === 'number' ? { timeout: opts.timeout } : {}),
          ...(typeof opts.time === 'number' ? { time: opts.time } : {}),
        });
      }
      const ms = Math.max(0, Math.round(Number(secondsOrOptions) * 1000));
      return tab.invoke('page_wait', { time: ms });
    },
    sleep(seconds) {
      const ms = Math.max(0, Math.round(Number(seconds) * 1000));
      return tab.invoke('page_wait', { time: ms });
    },
    waitForTimeout(ms) {
      return tab.invoke('page_wait', { time: Math.max(0, Math.round(Number(ms))) });
    },
    async autoScroll(options = {}) {
      const times = Math.max(1, Math.min(20, Number(options?.times ?? 3)));
      const delayMs = Math.max(100, Number(options?.delayMs ?? 500));
      for (let i = 0; i < times; i++) {
        await tab.eval('window.scrollBy(0, window.innerHeight || 800)');
        await tab.invoke('page_wait', { time: delayMs });
      }
    },
    screenshot(options = {}) {
      return tab.invoke('page_screenshot', options);
    },
    setFileInput(selector, files) {
      return tab.invoke('page_upload', {
        selector: assertSupportedSelector(selector),
        files: Array.isArray(files) ? files : [files],
      });
    },
    uploadFiles(selector, files) {
      return this.setFileInput(selector, files);
    },
    title() {
      return tab.eval('document.title');
    },
    content() {
      return tab.eval('document.documentElement.outerHTML');
    },
    locator(selector) {
      return createLocator(tab, selector);
    },
    async installInterceptor(pattern) {
      const checkpoint = await tab.invoke('tab_checkpoint', {});
      const checkpointId =
        checkpoint?.cursor ??
        checkpoint?.checkpointId ??
        checkpoint?.id ??
        checkpoint?.checkpoint;
      interceptors.push({ pattern, checkpointId });
    },
    startNetworkCapture(pattern) {
      return this.installInterceptor(pattern);
    },
    async getInterceptedRequests(patternOverride) {
      const earliest = interceptors.find(item => item.checkpointId !== undefined);
      const response = await tab.invoke('get_requests', {
        ...(earliest?.checkpointId !== undefined ? { after: earliest.checkpointId } : {}),
        count: 100,
        includeBody: true,
        includeHeaders: true,
      });
      const list = Array.isArray(response?.requests)
        ? response.requests
        : Array.isArray(response)
          ? response
          : [];
      const activePatterns = patternOverride
        ? [patternOverride]
        : interceptors.map(item => item.pattern).filter(Boolean);
      const filtered = activePatterns.length
        ? list.filter(req => activePatterns.some(pattern => matchesPattern(req?.url ?? '', pattern)))
        : list;
      return filtered.map(normalizeInterceptedRequest);
    },
    readNetworkCapture(pattern) {
      return this.getInterceptedRequests(pattern);
    },
    async waitForCapture(pattern, timeoutSec = 10) {
      const deadline = Date.now() + Math.max(1, Number(timeoutSec)) * 1000;
      while (Date.now() < deadline) {
        const matched = await this.getInterceptedRequests(pattern);
        if (matched.length > 0) return matched;
        await tab.invoke('page_wait', { time: 400 });
      }
      return [];
    },
    request(url, options) {
      return tab.request(url, options);
    },
    async fetchJson(url, options = {}) {
      const res = await tab.request(url, { ...options, expectJson: true });
      return res.body;
    },
    async getCookies(url) {
      const targetUrl = url || tab.url;
      if (!targetUrl) return [];
      const res = await tab.invoke('get_cookie', { url: targetUrl });
      return Array.isArray(res?.cookies) ? res.cookies : Array.isArray(res) ? res : [];
    },
  };
}

export async function executeOpenCliAdapter(loadedAdapter, kwargs, context, { tabId } = {}) {
  if (!SUPPORTED_STRATEGIES.has(loadedAdapter.strategy)) {
    throw new Error(
      `mearl-opencli 仅支持网页/接口类适配器 (${[...SUPPORTED_STRATEGIES].join('/')})，不支持 strategy=${loadedAdapter.strategy}；桌面或 Electron 应用请使用 Mearl desktop Provider 或 CDP`,
    );
  }
  const runBody = page => {
    if (Array.isArray(loadedAdapter.pipeline)) {
      return executePipeline(loadedAdapter.pipeline, page, kwargs);
    }
    if (page === null && loadedAdapter.func.length <= 1) {
      return loadedAdapter.func(kwargs);
    }
    return loadedAdapter.func(page, kwargs);
  };

  if (loadedAdapter.strategy === Strategy.PUBLIC && !loadedAdapter.browser) {
    const result = await runBody(null);
    return { result };
  }
  const target = {
    ...(loadedAdapter.domain ? { domain: loadedAdapter.domain } : {}),
    ...(tabId !== undefined ? { tabId } : {}),
    reuse: 'prefer',
  };
  return context.withTab(target, async tab => {
    const page = createMearlPage(tab);
    const result = await runBody(page);
    return {
      result,
      ...(tab.sessionId
        ? { session: { sessionId: tab.sessionId, ...(tab.browserId ? { browserId: tab.browserId } : {}) } }
        : {}),
    };
  });
}
