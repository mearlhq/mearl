import { sendBrowserDocumentMessage } from '../../../../shared/browserDocument';
import { createBrowserViewTransports } from './transports';
import {
  PROXY_PERMISSION_STORAGE_KEY,
  DISABLED_BUILTIN_ORIGINS_STORAGE_KEY,
  AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY,
} from '../../../../shared/proxyPermissions';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  buildBrowserViewPage,
  browserUiText,
  validateBrowserViewOpenUrl,
  type BrowserUiText,
  type BrowserViewSlot,
  type HeaderWidgetPopover,
  type HeaderWidgetTone,
  type SelectedView,
  type ViewDefinition,
} from '@mearl/preset/bundles';
import type { JsonObject } from '@mearl/preset';
import { HEADER_WIDGET_POPOVER_SLOT } from '../../../../shared/headerWidgets';
import { browserViewPreferenceKey } from '../../../../shared/browserViewPreferences';
import { createBrowserLoginLease } from '../../utils/browserLoginLease';
import { LoginModal } from '../LoginModal';
import { QRCodePopup } from '../QRCodePopup';
import { t, getCurrentLanguage } from '../../utils/i18n';
import { showToast } from '../../utils/toast';
import { trackEvent } from '../../../../shared/analytics';
import { copyToClipboard, readFromClipboard } from '../../utils/clipboard';

export interface BrowserViewSelection {
  bundleId: string;
  revision: string;
  slot: BrowserViewSlot | typeof HEADER_WIDGET_POPOVER_SLOT;
  widgetId?: string;
  definition: ViewDefinition | HeaderWidgetPopover;
  html: string;
}

interface BrowserViewProps<T extends SelectedView | BrowserViewSelection = SelectedView> {
  selected: T;
  isOpen: boolean;
  context: JsonObject;
  presentation?: 'fullscreen' | 'popover';
  inspectedTabId?: number;
  keyboardActive?: boolean;
  onAccepted(selected: T): void;
  onRefresh(): Promise<void>;
  onCall(method: string, input: any): Promise<unknown>;
  onPopoverResize?: (size: { width?: number; height?: number }) => void;
  onBadgeRefresh?: () => void | Promise<void>;
  onBadgeSet?: (patch: { loading?: boolean; tone?: HeaderWidgetTone }) => void;
  onLoginActiveChange?: (active: boolean) => void;
  onMountedChange?: (mounted: boolean) => void;
}
interface LoginLease {
  id: string;
  close(): Promise<void>;
  definition: { url: string; title: BrowserUiText; size?: 'default' | 'fullscreen' };
}
interface LoginBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}
function loginBounds(input: unknown): LoginBounds | undefined {
  if (input === undefined || input === null) return;
  const value = input as LoginBounds;
  if (
    !value ||
    ![value.left, value.top, value.width, value.height].every(
      number => typeof number === 'number' && Number.isFinite(number),
    ) ||
    value.left < 0 ||
    value.top < 0 ||
    value.width <= 0 ||
    value.height <= 0 ||
    value.left + value.width > innerWidth + 1 ||
    value.top + value.height > innerHeight + 1
  )
    throw new Error('Invalid browser view login bounds');
  return { left: value.left, top: value.top, width: value.width, height: value.height };
}

function browserViewAppearance() {
  const root = document.documentElement,
    computed = getComputedStyle(root);
  return {
    className: root.className,
    fontSize: computed.fontSize,
    colorScheme: computed.colorScheme,
    variables: Object.fromEntries(
      Array.from(computed)
        .filter(name => name.startsWith('--'))
        .map(name => [name, computed.getPropertyValue(name)]),
    ),
  };
}

export function BrowserView<T extends SelectedView | BrowserViewSelection = SelectedView>({
  selected,
  isOpen,
  context,
  presentation = 'fullscreen',
  inspectedTabId,
  keyboardActive = true,
  onAccepted,
  onRefresh,
  onCall,
  onPopoverResize,
  onBadgeRefresh,
  onBadgeSet,
  onLoginActiveChange,
  onMountedChange,
}: BrowserViewProps<T>) {
  const widgetId = 'widgetId' in selected ? selected.widgetId : undefined;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const channelRef = useRef<MessageChannel | null>(null);
  const contextRef = useRef(context);
  contextRef.current = context;
  const callbackRef = useRef(onCall);
  callbackRef.current = onCall;
  const acceptedRef = useRef(onAccepted);
  acceptedRef.current = onAccepted;
  const resizeRef = useRef(onPopoverResize);
  resizeRef.current = onPopoverResize;
  const badgeRefreshRef = useRef(onBadgeRefresh);
  badgeRefreshRef.current = onBadgeRefresh;
  const badgeSetRef = useRef(onBadgeSet);
  badgeSetRef.current = onBadgeSet;
  const loginActiveRef = useRef(onLoginActiveChange);
  loginActiveRef.current = onLoginActiveChange;
  const mountedChangeRef = useRef(onMountedChange);
  mountedChangeRef.current = onMountedChange;
  const inspectedTabIdRef = useRef(inspectedTabId);
  inspectedTabIdRef.current = inspectedTabId;
  const cleanupTransportsRef = useRef<() => void>(() => {});
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const keyboardActiveRef = useRef(keyboardActive);
  keyboardActiveRef.current = keyboardActive;
  const cleanupLoginRef = useRef<() => void>(() => {});
  const instanceId = useMemo(
    () => crypto.randomUUID(),
    [selected.bundleId, selected.revision, selected.slot, widgetId],
  );
  const [visible, setVisible] = useState(isOpen);
  const [login, setLogin] = useState<{
    name: string;
    lease: LoginLease;
    bounds?: LoginBounds;
  } | null>(null);
  const activeLogins = useRef(new Map<string, LoginLease>());
  const loginClosed = useRef(new Map<string, () => void>());
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [permissionPrompt, setPermissionPrompt] = useState<{
    origins: string[];
    resolve: (result: { granted: boolean }) => void;
    grant: () => Promise<{ granted: boolean }>;
  } | null>(null);
  const [permissionRequesting, setPermissionRequesting] = useState(false);
  const permissionPromptRef = useRef(permissionPrompt);
  permissionPromptRef.current = permissionPrompt;
  const [qrPopup, setQrPopup] = useState<{
    url: string;
    alternateUrl?: string;
    anchorRect: {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
    size?: number;
  } | null>(null);
  const qrPopupRef = useRef(qrPopup);
  qrPopupRef.current = qrPopup;
  const releaseLoginRef = useRef<(name: string) => Promise<void>>(async () => {});
  const locale = getCurrentLanguage();

  useEffect(() => {
    if (isOpen) {
      setVisible(true);
      return;
    }
    cleanupLoginRef.current();
    cleanupTransportsRef.current();
    if (permissionPromptRef.current) {
      const pending = permissionPromptRef.current;
      permissionPromptRef.current = null;
      setPermissionPrompt(null);
      setPermissionRequesting(false);
      pending.resolve({ granted: false });
    }
    setQrPopup(null);
    const timer = setTimeout(() => setVisible(false), 200);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    const frame = frameRef.current!;
    const channel = new MessageChannel();
    channelRef.current = channel;
    let disposed = false,
      connected = false,
      mounted = false;
    setFailed('');
    mountedChangeRef.current?.(false);
    const startupTimeout = setTimeout(() => {
      if (!disposed && !mounted) {
        console.warn('[BrowserView] Startup timed out', { slot: selected.slot, connected });
        setFailed('Browser view startup timed out');
      }
    }, 15000);
    const preparing = new Map<string, Promise<LoginLease>>();
    const loginPlacements = new Map<string, LoginBounds | undefined>();
    const silentLogins = new Set<() => void>();
    const documentToken = crypto.randomUUID();
    const request = async (operation: string, input: Record<string, unknown> = {}) => {
      const result = await sendBrowserDocumentMessage({
        action: 'browserView',
        data: {
          ...input,
          operation,
          instanceId,
          bundleId: selected.bundleId,
          revision: selected.revision,
          slot: selected.slot,
          ...(widgetId ? { widgetId } : {}),
        },
      });
      if (!result?.success) throw new Error(result?.error || 'Browser view request failed');
      return result.data;
    };
    const transports = createBrowserViewTransports(
      async input => {
        if (!isOpenRef.current) throw new Error('Browser view is closed');
        const policy = await request('transport', { name: input.name, url: input.url });
        if (!isOpenRef.current) throw new Error('Browser view closed while preparing transport');
        return policy;
      },
      event => {
        if (!disposed)
          channel.port1.postMessage({
            type: 'view-event',
            event: { ...event, source: 'transport' },
          });
      },
      selected.definition.transports ?? {},
    );
    const invalidateTransports = () => transports.invalidate();
    cleanupTransportsRef.current = invalidateTransports;
    const transportSettings = new Set(
      Object.values(selected.definition.transports ?? {}).map(value => value.settingRef),
    );
    const onTransportSettings = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (
        area === 'sync' &&
        Object.keys(changes).some(
          key =>
            transportSettings.has(key) ||
            [
              PROXY_PERMISSION_STORAGE_KEY,
              DISABLED_BUILTIN_ORIGINS_STORAGE_KEY,
              AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY,
            ].includes(key),
        )
      )
        invalidateTransports();
    };
    chrome.storage.onChanged?.addListener(onTransportSettings);
    chrome.permissions?.onRemoved?.addListener(invalidateTransports);
    const sendContext = () => {
      if (connected && !disposed)
        channel.port1.postMessage({
          type: 'view-context',
          context: { ...contextRef.current, appearance: browserViewAppearance() },
        });
    };
    const closeLease = async (name: string) => {
      const lease = activeLogins.current.get(name);
      if (!lease) return;
      activeLogins.current.delete(name);
      await lease.close();
    };
    releaseLoginRef.current = closeLease;
    const prepareLogin = async (name: string): Promise<LoginLease> => {
      const inFlight = preparing.get(name);
      if (inFlight) return inFlight;
      const existing = activeLogins.current.get(name);
      if (existing) return existing;
      const authRef = selected.definition.authRefs?.[name];
      if (!authRef || disposed || contextRef.current.isOpen !== true)
        throw new Error('Browser view login is unavailable');
      const opening = (async () => {
        const id = crypto.randomUUID();
        let resolvedDefinition: LoginLease['definition'] | undefined;
        const connection = createBrowserLoginLease(
          id,
          async () => {
            const opened = (await request('loginOpen', { login: name, id })) as {
              id: string;
              definition: LoginLease['definition'];
            };
            resolvedDefinition = opened.definition;
          },
          async () => {
            await request('loginClose', { id });
          },
        );
        const lease: LoginLease = {
          id,
          close: connection.close,
          definition: { url: '', title: { en: '' } },
        };
        activeLogins.current.set(name, lease);
        try {
          await connection.connect();
          if (
            !resolvedDefinition ||
            disposed ||
            activeLogins.current.get(name) !== lease ||
            contextRef.current.isOpen !== true
          )
            throw new Error('Browser view closed');
          lease.definition = resolvedDefinition;
          return lease;
        } catch (error) {
          if (activeLogins.current.get(name) === lease) activeLogins.current.delete(name);
          await connection.close().catch(() => {});
          throw error;
        }
      })().finally(() => preparing.delete(name));
      preparing.set(name, opening);
      return opening;
    };
    const handleCall = async (method: string, input: any) => {
      if (method === 'mounted') {
        mounted = true;
        clearTimeout(startupTimeout);
        setFailed('');
        mountedChangeRef.current?.(true);
        return null;
      }
      if (method === 'transport.open') return transports.open(input);
      if (method === 'transport.close') {
        transports.close(input.id);
        return null;
      }
      if (method === 'invoke')
        return request('invoke', { action: input.action, input: input.input });
      if (method === 'badge.refresh') {
        await badgeRefreshRef.current?.();
        return null;
      }
      if (method === 'badge.set') {
        const loading = typeof input?.loading === 'boolean' ? input.loading : undefined;
        const tone =
          typeof input?.tone === 'string' &&
          ['default', 'active', 'warning', 'error'].includes(input.tone)
            ? (input.tone as HeaderWidgetTone)
            : undefined;
        badgeSetRef.current?.({
          ...(loading !== undefined ? { loading } : {}),
          ...(tone !== undefined ? { tone } : {}),
        });
        return null;
      }
      if (method === 'qrcode.show') {
        if (disposed || !isOpenRef.current) return null;
        if (typeof input?.url !== 'string' || !input.url) throw new Error('Expected a QR URL');
        const parsed = new URL(input.url);
        if (!['https:', 'http:'].includes(parsed.protocol))
          throw new Error('Expected an HTTP(S) QR URL');
        let alternateUrl: string | undefined;
        if (typeof input.alternateUrl === 'string' && input.alternateUrl) {
          const alt = new URL(input.alternateUrl);
          if (['https:', 'http:'].includes(alt.protocol)) alternateUrl = alt.href;
        }
        const frameRect = frameRef.current?.getBoundingClientRect();
        const raw = input.anchorRect as
          { left?: number; top?: number; width?: number; height?: number } | undefined;
        const rawLeft = typeof raw?.left === 'number' && Number.isFinite(raw.left) ? raw.left : 0;
        const rawTop = typeof raw?.top === 'number' && Number.isFinite(raw.top) ? raw.top : 0;
        const left = (frameRect?.left ?? 0) + rawLeft;
        const top = (frameRect?.top ?? 0) + rawTop;
        const width =
          typeof raw?.width === 'number' && Number.isFinite(raw.width) && raw.width > 0
            ? raw.width
            : 20;
        const height =
          typeof raw?.height === 'number' && Number.isFinite(raw.height) && raw.height > 0
            ? raw.height
            : 20;
        const size =
          typeof input.size === 'number' && Number.isFinite(input.size)
            ? Math.min(240, Math.max(120, Math.round(input.size)))
            : undefined;
        setQrPopup({
          url: parsed.href,
          alternateUrl,
          anchorRect: { left, top, right: left + width, bottom: top + height, width, height },
          size,
        });
        return null;
      }
      if (method === 'qrcode.hide') {
        setQrPopup(null);
        return null;
      }
      if (method === 'popover.resize') {
        const width =
          typeof input.width === 'number' && Number.isFinite(input.width) ? input.width : undefined;
        const height =
          typeof input.height === 'number' && Number.isFinite(input.height)
            ? input.height
            : undefined;
        resizeRef.current?.({ width, height });
        return null;
      }
      if (method === 'permissions.check') return request('permissionsCheck');
      if (method === 'permissions.request') {
        const status = (await request('permissionsCheck')) as {
          origins: string[];
          granted: boolean;
        };
        if (status.granted || !status.origins.length) return { granted: true };
        if (disposed || !isOpenRef.current) return { granted: false };
        return new Promise<{ granted: boolean }>(resolve => {
          permissionPromptRef.current?.resolve({ granted: false });
          setPermissionPrompt({
            origins: status.origins,
            resolve,
            grant: async () => (await request('permissionsGrant')) as { granted: boolean },
          });
        });
      }
      if (method === 'activeTab.inspect') {
        const tabId = inspectedTabIdRef.current ?? chrome.devtools?.inspectedWindow?.tabId;
        return request('activeTabInspect', typeof tabId === 'number' ? { tabId } : {});
      }
      if (method === 'activeTab.navigate') {
        const tabId = inspectedTabIdRef.current ?? chrome.devtools?.inspectedWindow?.tabId;
        return request('activeTabNavigate', {
          url: input.url,
          ...(typeof tabId === 'number' ? { tabId } : {}),
        });
      }
      if (method === 'hiddenNavigate') {
        const authorized = (await request('authorizeHiddenNavigate', { url: input.url })) as {
          url: string;
        };
        if (disposed || !isOpenRef.current) return false;
        const iframe = document.createElement('iframe');
        iframe.src = authorized.url;
        iframe.style.cssText =
          'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;';
        iframe.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-forms');
        try {
          return await new Promise<boolean>(resolve => {
            let settled = false;
            const cancel = () => finish(false);
            const finish = (loaded: boolean) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              silentLogins.delete(cancel);
              iframe.remove();
              resolve(loaded);
            };
            const timer = setTimeout(
              () => finish(false),
              Math.min(15000, Math.max(1000, Number(input.timeoutMs) || 10000)),
            );
            silentLogins.add(cancel);
            iframe.addEventListener('load', () => finish(true), { once: true });
            document.body.append(iframe);
          });
        } finally {
          iframe.remove();
        }
      }
      if (method === 'preference') {
        const declaration = selected.definition.preferences?.[input.key];
        if (!declaration) throw new Error('Unknown browser view preference');
        if (declaration.area === 'session') {
          sessionStorage.setItem(
            browserViewPreferenceKey(selected, input.key),
            JSON.stringify(input.value),
          );
          return null;
        }
        return request('preferences', { key: input.key, value: input.value });
      }
      if (method === 'toast') {
        showToast(
          String(input.message),
          input.type,
          typeof input.duration === 'number' &&
            Number.isFinite(input.duration) &&
            input.duration >= 0
            ? input.duration
            : undefined,
        );
        return null;
      }
      if (method === 'analytics') {
        if (typeof input.name === 'string') {
          await trackEvent(input.name, input.params);
        }
        return null;
      }
      if (method === 'clipboard.writeText') return copyToClipboard(String(input.text));
      if (method === 'clipboard.readText') return readFromClipboard();
      if (method === 'openUrl') {
        const allowedSchemes =
          'allowedUrlSchemes' in selected.definition
            ? selected.definition.allowedUrlSchemes
            : undefined;
        const href = validateBrowserViewOpenUrl(input.url, allowedSchemes);
        await chrome.tabs.create({ url: href, active: input.background !== true });
        return null;
      }
      if (method === 'controller.call') {
        return request('controllerCall', {
          controllerSlot: input.slot,
          method: input.method,
          input: input.input,
        });
      }
      if (method === 'page.queryDom') {
        const tabId = inspectedTabIdRef.current ?? chrome.devtools?.inspectedWindow?.tabId;
        return request('pageQueryDom', {
          queries: input.queries,
          ...(typeof tabId === 'number' ? { tabId } : {}),
        });
      }
      if (method === 'pageOverlay.renderHeatmap') {
        const tabId = inspectedTabIdRef.current ?? chrome.devtools?.inspectedWindow?.tabId;
        return request('pageOverlayRenderHeatmap', {
          payload: input.payload,
          ...(typeof tabId === 'number' ? { tabId } : {}),
        });
      }
      if (method === 'pageOverlay.clear') {
        const tabId = inspectedTabIdRef.current ?? chrome.devtools?.inspectedWindow?.tabId;
        return request('pageOverlayClear', {
          ...(typeof tabId === 'number' ? { tabId } : {}),
        });
      }
      if (method === 'login.prepare') {
        await prepareLogin(input.name);
        return null;
      }
      if (method === 'login.release') {
        await closeLease(input.name);
        return null;
      }
      if (method === 'login.show') {
        const bounds = loginBounds(input.bounds);
        if (
          typeof input.name !== 'string' ||
          !Object.hasOwn(selected.definition.authRefs ?? {}, input.name)
        )
          throw new Error('Unknown browser view login');
        loginPlacements.set(input.name, bounds);
        const lease = await prepareLogin(input.name);
        if (
          disposed ||
          contextRef.current.isOpen !== true ||
          activeLogins.current.get(input.name) !== lease
        )
          throw new Error('Browser view login closed');
        return new Promise(resolve => {
          loginClosed.current.set(input.name, () => resolve(null));
          setLogin({ name: input.name, lease, bounds: loginPlacements.get(input.name) });
        });
      }
      if (method === 'login.bounds') {
        const bounds = loginBounds(input.bounds);
        if (
          typeof input.name !== 'string' ||
          !Object.hasOwn(selected.definition.authRefs ?? {}, input.name)
        )
          throw new Error('Unknown browser view login');
        loginPlacements.set(input.name, bounds);
        setLogin(current =>
          current && current.name === input.name ? { ...current, bounds } : current,
        );
        return null;
      }
      if (method === 'login.hide') {
        loginPlacements.delete(input.name);
        setLogin(null);
        loginClosed.current.get(input.name)?.();
        loginClosed.current.delete(input.name);
        await closeLease(input.name);
        return null;
      }
      if (method === 'login.silent') {
        const lease = await prepareLogin(input.name);
        const iframe = document.createElement('iframe');
        iframe.src = lease.definition.url;
        iframe.style.cssText =
          'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;';
        iframe.sandbox.add(
          'allow-scripts',
          'allow-same-origin',
          'allow-forms',
          'allow-popups',
          'allow-popups-to-escape-sandbox',
        );
        try {
          return await new Promise<boolean>(resolve => {
            let settled = false;
            const cancel = () => finish(false);
            const finish = (loaded: boolean) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              silentLogins.delete(cancel);
              iframe.remove();
              resolve(loaded);
            };
            const timer = setTimeout(
              () => finish(false),
              Math.min(10000, Math.max(1, Number(input.timeoutMs) || 10000)),
            );
            silentLogins.add(cancel);
            iframe.addEventListener('load', () => finish(true), { once: true });
            document.body.append(iframe);
          });
        } finally {
          iframe.remove();
          await closeLease(input.name);
        }
      }
      return callbackRef.current(method, input);
    };
    channel.port1.onmessage = event => {
      const value = event.data;
      if (value?.type === 'view-ready') {
        void request('open')
          .then(() => {
            if (disposed) throw new Error('Browser view closed');
            acceptedRef.current(selected);
            return request('preferences');
          })
          .then(preferences => {
            for (const [key, declaration] of Object.entries(
              selected.definition.preferences ?? {},
            )) {
              if (declaration.area !== 'session') continue;
              const value = sessionStorage.getItem(browserViewPreferenceKey(selected, key));
              if (value !== null) {
                try {
                  preferences[key] = JSON.parse(value);
                } catch {
                  /* Invalid old preferences use the view's default. */
                }
              }
            }
            if (!disposed)
              channel.port1.postMessage({
                type: 'view-init',
                bootstrap: {
                  locale,
                  context: { ...contextRef.current, appearance: browserViewAppearance() },
                  preferences,
                },
              });
          })
          .catch(error => {
            if (!disposed) {
              console.warn('[BrowserView] Initialization failed', selected.slot, error);
              setFailed(error.message);
            }
          });
        return;
      }
      if (
        value?.type !== 'view-call' ||
        !Number.isSafeInteger(value.id) ||
        typeof value.method !== 'string'
      )
        return;
      void handleCall(value.method, value.input ?? {}).then(
        result => {
          if (!disposed)
            channel.port1.postMessage({
              type: 'view-result',
              id: value.id,
              success: true,
              value: result,
            });
        },
        error => {
          if (!disposed)
            channel.port1.postMessage({
              type: 'view-result',
              id: value.id,
              success: false,
              error: error instanceof Error ? error.message : String(error),
            });
        },
      );
    };
    channel.port1.start();
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.type === 'mearl-plugin-host-ready' && event.data.context === documentToken)
        frame.contentWindow?.postMessage(
          { type: 'mearl-plugin-load', html: buildBrowserViewPage(selected.html) },
          '*',
        );
      if (event.data?.type === 'mearl-plugin-ready' && !connected) {
        connected = true;
        frame.contentWindow?.postMessage({ type: 'mearl-plugin-connect' }, '*', [channel.port2]);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        !keyboardActiveRef.current ||
        !contextRef.current.isOpen ||
        loginClosed.current.size
      )
        return;
      if (permissionPromptRef.current) {
        const pending = permissionPromptRef.current;
        permissionPromptRef.current = null;
        setPermissionPrompt(null);
        setPermissionRequesting(false);
        pending.resolve({ granted: false });
        return;
      }
      if (qrPopupRef.current) {
        return;
      }
      if (mounted) channel.port1.postMessage({ type: 'view-key', key: 'Escape' });
      else void callbackRef.current('close', {});
    };
    const observer = new MutationObserver(sendContext);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    });
    const cleanupLogins = () => {
      loginPlacements.clear();
      for (const cancel of silentLogins) cancel();
      setLogin(null);
      for (const name of activeLogins.current.keys()) void closeLease(name).catch(() => {});
      for (const resolve of loginClosed.current.values()) resolve();
      loginClosed.current.clear();
    };
    cleanupLoginRef.current = cleanupLogins;
    window.addEventListener('message', onMessage);
    document.addEventListener('keydown', onEscape);
    frame.src = chrome.runtime.getURL('plugin/sandbox.html') + '?context=' + documentToken;
    return () => {
      disposed = true;
      clearTimeout(startupTimeout);
      transports.dispose();
      chrome.storage.onChanged?.removeListener(onTransportSettings);
      chrome.permissions?.onRemoved?.removeListener(invalidateTransports);
      observer.disconnect();
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onEscape);
      cleanupLogins();
      if (permissionPromptRef.current) {
        const pending = permissionPromptRef.current;
        permissionPromptRef.current = null;
        pending.resolve({ granted: false });
        setPermissionPrompt(null);
        setPermissionRequesting(false);
      }
      setQrPopup(null);
      badgeSetRef.current?.({ loading: false });
      loginActiveRef.current?.(false);
      channel.port1.postMessage({ type: 'view-close' });
      channel.port1.close();
      channel.port2.close();
      channelRef.current = null;
    };
  }, [selected.bundleId, selected.revision, selected.slot, widgetId, locale, attempt]);

  useEffect(() => {
    loginActiveRef.current?.(Boolean(login || permissionPrompt || qrPopup));
  }, [login, permissionPrompt, qrPopup]);

  useEffect(
    () => () => {
      void sendBrowserDocumentMessage({
        action: 'browserView',
        data: {
          operation: 'close',
          instanceId,
          bundleId: selected.bundleId,
          revision: selected.revision,
          slot: selected.slot,
          ...(widgetId ? { widgetId } : {}),
        },
      }).catch(() => {});
    },
    [instanceId],
  );

  useEffect(() => {
    channelRef.current?.port1.postMessage({
      type: 'view-context',
      context: { ...context, appearance: browserViewAppearance() },
    });
  }, [context]);
  const closeLogin = () => {
    const current = login;
    setLogin(null);
    if (current) {
      loginClosed.current.get(current.name)?.();
      loginClosed.current.delete(current.name);
      void releaseLoginRef.current(current.name).catch(() => {});
    }
  };
  const isPopover = presentation === 'popover';
  return (
    <>
      <iframe
        ref={frameRef}
        title={widgetId ? `${selected.bundleId}/${widgetId}` : selected.slot}
        className={
          isPopover
            ? 'block h-full w-full border-0 bg-transparent'
            : 'fixed inset-0 w-full h-full border-0 z-50'
        }
        style={isPopover ? undefined : { display: visible ? undefined : 'none' }}
      />
      {visible && failed && (
        <div
          role="alert"
          className={
            isPopover
              ? 'absolute inset-0 z-10 flex flex-col gap-2 items-center justify-center bg-bg-primary p-3 text-center text-xs text-text-primary'
              : 'fixed inset-0 z-50 flex flex-col gap-3 items-center justify-center bg-bg-primary text-text-primary'
          }
        >
          <p>{t('browserViewUnavailable')}</p>
          <div className="flex gap-2">
            <button
              className="h-7 px-2.5 rounded border border-border text-xs text-text-primary cursor-pointer"
              onClick={() => {
                void callbackRef.current('close', {});
              }}
            >
              {t('close')}
            </button>
            <button
              className="h-7 px-2.5 rounded bg-blue-600 text-xs text-white cursor-pointer"
              onClick={() => {
                void onRefresh().then(() => setAttempt(value => value + 1));
              }}
            >
              {t('retry')}
            </button>
          </div>
        </div>
      )}
      {permissionPrompt &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 text-xs text-text-primary"
          >
            <div className="flex max-h-[85vh] w-full max-w-xs flex-col gap-3 rounded-lg border border-border bg-bg-primary p-3.5 shadow-xl">
              <div className="flex flex-col gap-1.5 overflow-y-auto">
                <p className="font-medium">{t('headerWidgetPermissionPrompt')}</p>
                <ul className="space-y-1 rounded border border-border bg-bg-secondary p-2 font-mono text-3xs text-text-secondary">
                  {permissionPrompt.origins.map(origin => (
                    <li key={origin} className="truncate">
                      {origin}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  disabled={permissionRequesting}
                  className="h-7 cursor-pointer rounded border border-border px-2.5 text-2xs text-text-secondary hover:bg-bg-hover hover:text-text-primary disabled:opacity-50"
                  onClick={() => {
                    const current = permissionPrompt;
                    permissionPromptRef.current = null;
                    setPermissionPrompt(null);
                    setPermissionRequesting(false);
                    current.resolve({ granted: false });
                  }}
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  disabled={permissionRequesting}
                  className="h-7 cursor-pointer rounded bg-blue-600 px-2.5 text-2xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  onClick={() => {
                    if (permissionRequesting) return;
                    const current = permissionPrompt;
                    setPermissionRequesting(true);
                    // Call chrome.permissions.request synchronously in the native extension click gesture.
                    const grantedPromise = chrome.permissions.request({ origins: current.origins });
                    void grantedPromise
                      .then(async granted => {
                        if (!granted) return { granted: false };
                        return current.grant();
                      })
                      .catch(() => ({ granted: false }))
                      .then(result => {
                        if (permissionPromptRef.current === current) {
                          permissionPromptRef.current = null;
                          setPermissionPrompt(null);
                        }
                        setPermissionRequesting(false);
                        current.resolve(result);
                      });
                  }}
                >
                  {t('headerWidgetGrantPermission')}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {qrPopup && (
        <QRCodePopup
          url={qrPopup.url}
          harmonyUrl={qrPopup.alternateUrl}
          anchorRect={qrPopup.anchorRect}
          size={qrPopup.size}
          onClose={() => {
            setQrPopup(null);
            channelRef.current?.port1.postMessage({
              type: 'view-event',
              event: { source: 'qrcode', type: 'closed' },
            });
          }}
        />
      )}
      {login &&
        createPortal(
          <div
            style={
              login.bounds
                ? { position: 'fixed', ...login.bounds, transform: 'translateZ(0)', zIndex: 60 }
                : { display: 'contents' }
            }
          >
            <LoginModal
              isOpen
              onClose={closeLogin}
              url={login.lease.definition.url}
              title={browserUiText(login.lease.definition.title, locale)}
              size={login.lease.definition.size}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
