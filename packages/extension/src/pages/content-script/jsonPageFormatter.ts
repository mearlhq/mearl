/**
 * Lightweight detector for raw JSON webpages.
 * When a top-level document renders raw JSON, mounts the extension's JsonViewer iframe
 * while keeping the original <pre> intact for instant raw/formatted toggling.
 */

const MAX_JSON_BYTES = 16 * 1024 * 1024;
const VIEWER_PATH = 'src/pages/popup/index.html?mode=json-page';
const MOUNTED_ATTR = 'data-mearl-json-viewer-mounted';

function isJsonContentType(contentType: string): boolean {
  const normalized = contentType.toLowerCase().split(';', 1)[0].trim();
  return (
    normalized === 'application/json' || normalized === 'text/json' || normalized.endsWith('+json')
  );
}

function extractRawJsonElement(): HTMLElement | null {
  if (window.top !== window) return null;
  if (!document.body) return null;
  const contentType = document.contentType || '';
  const jsonMime = isJsonContentType(contentType);
  const plainMime = contentType.toLowerCase().startsWith('text/plain');
  if (!jsonMime && !plainMime) return null;

  const elements = Array.from(document.body.children).filter(
    el =>
      el.tagName !== 'SCRIPT' &&
      el.tagName !== 'STYLE' &&
      !(el.tagName === 'DIV' && el.classList.contains('json-formatter-container')),
  );
  if (elements.length === 1 && elements[0].tagName === 'PRE') {
    return elements[0] as HTMLElement;
  }
  if (jsonMime && elements.length === 0) {
    return document.body;
  }
  return null;
}

function tryReadJsonDocument(): { element: HTMLElement; raw: string } | null {
  const element = extractRawJsonElement();
  if (!element) return null;
  const raw = (element.textContent ?? '').trim();
  if (!raw || raw.length > MAX_JSON_BYTES) return null;
  const first = raw[0];
  if (first !== '{' && first !== '[') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return { element, raw };
  } catch {
    return null;
  }
}

async function readAutoFormatPreference(): Promise<boolean> {
  try {
    const stored = await chrome.storage?.sync?.get?.({ jsonPageAutoFormatEnabled: true });
    return stored?.jsonPageAutoFormatEnabled !== false;
  } catch {
    return true;
  }
}

function writeAutoFormatPreference(enabled: boolean): void {
  try {
    void chrome.storage?.sync?.set?.({ jsonPageAutoFormatEnabled: enabled });
  } catch {
    // 忽略存储不可用，维持当前页面切换状态
  }
}

async function mountJsonViewer(): Promise<void> {
  if (document.documentElement.hasAttribute(MOUNTED_ATTR)) return;
  const found = tryReadJsonDocument();
  if (!found) return;

  document.documentElement.setAttribute(MOUNTED_ATTR, 'true');
  const { element, raw } = found;
  const nativeToolbar = document.body.querySelector<HTMLElement>('div.json-formatter-container');
  const originalNativeToolbarDisplay = nativeToolbar?.style.display ?? '';
  const viewerUrl = chrome.runtime.getURL(VIEWER_PATH);
  const extensionOrigin = new URL(viewerUrl).origin;

  const originalDisplay = element.style.display;
  const originalBodyMargin = document.body.style.margin;
  const originalBodyOverflow = document.body.style.overflow;

  let iframe: HTMLIFrameElement | null = null;
  const ensureIframe = (): HTMLIFrameElement => {
    if (iframe) return iframe;
    const next = document.createElement('iframe');
    next.src = viewerUrl;
    next.title = 'Mearl JSON Viewer';
    next.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483646;display:block;';
    document.body.appendChild(next);
    iframe = next;
    return next;
  };

  const rawBanner = document.createElement('button');
  rawBanner.type = 'button';
  rawBanner.textContent = 'Mearl JSON';
  const hasBar = Boolean(nativeToolbar);
  rawBanner.style.cssText =
    `position:fixed;top:${hasBar ? '0' : '6px'};right:6px;z-index:2147483647;display:none;` +
    `align-items:center;height:${hasBar ? '18px' : '22px'};padding:0 6px;border-radius:3px;` +
    'border:0;background:transparent;color:inherit;' +
    'font:11px/1 system-ui,-apple-system,sans-serif;opacity:0.68;cursor:pointer;' +
    'transition:opacity 120ms,background-color 120ms;';
  rawBanner.addEventListener('mouseenter', () => {
    rawBanner.style.opacity = '1';
    rawBanner.style.background = 'rgba(128,128,128,0.16)';
  });
  rawBanner.addEventListener('mouseleave', () => {
    rawBanner.style.opacity = '0.68';
    rawBanner.style.background = 'transparent';
  });

  const setRawMode = (rawMode: boolean, persist = false) => {
    if (persist) {
      writeAutoFormatPreference(!rawMode);
    }
    if (rawMode) {
      if (iframe) iframe.style.display = 'none';
      element.style.display = originalDisplay;
      if (nativeToolbar) nativeToolbar.style.display = originalNativeToolbarDisplay;
      document.body.style.margin = originalBodyMargin;
      document.body.style.overflow = originalBodyOverflow;
      rawBanner.style.display = 'inline-flex';
    } else {
      element.style.display = 'none';
      if (nativeToolbar) nativeToolbar.style.display = 'none';
      document.body.style.margin = '0';
      document.body.style.overflow = 'hidden';
      ensureIframe().style.display = 'block';
      rawBanner.style.display = 'none';
    }
  };

  rawBanner.addEventListener('click', () => setRawMode(false, true));

  window.addEventListener('message', event => {
    if (!iframe || event.source !== iframe.contentWindow || event.origin !== extensionOrigin) {
      return;
    }
    const message = event.data as { type?: string; rawMode?: boolean } | undefined;
    if (message?.type === 'mearl-json-viewer-ready') {
      iframe.contentWindow?.postMessage(
        { type: 'mearl-json-viewer-data', raw, url: window.location.href },
        extensionOrigin,
      );
    } else if (message?.type === 'mearl-json-viewer-toggle-raw') {
      setRawMode(Boolean(message.rawMode), true);
    }
  });

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'sync' || !('jsonPageAutoFormatEnabled' in changes)) return;
    const enabled = changes.jsonPageAutoFormatEnabled?.newValue !== false;
    setRawMode(!enabled, false);
  });

  document.body.appendChild(rawBanner);
  const autoFormatEnabled = await readAutoFormatPreference();
  setRawMode(!autoFormatEnabled, false);
}

void mountJsonViewer();
