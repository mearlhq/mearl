// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createQuickDeviceChromeManager,
  readPhoneFrameBootstrap,
  type QuickDeviceChromeManager,
} from '../deviceChrome';
import { createDevicePreviewToolbar } from '../devicePreviewToolbar';

const iosConfig = {
  platform: 'ios',
  statusBarHeight: 47,
  bottomBarHeight: 34,
  safeAreaInsets: { top: 47, right: 0, bottom: 34, left: 0 },
  cutout: 'dynamic-island',
} as const;

const androidConfig = {
  platform: 'android',
  statusBarHeight: 24,
  bottomBarHeight: 24,
  safeAreaInsets: { top: 24, right: 0, bottom: 24, left: 0 },
  cutout: 'none',
} as const;

const chromeHosts = (): NodeListOf<HTMLElement> =>
  document.querySelectorAll<HTMLElement>('[data-mearl-quick-device-chrome]');
const layoutStyle = (): HTMLStyleElement | null =>
  document.querySelector<HTMLStyleElement>('[data-mearl-quick-device-layout]');
const devtoolsHidden = (listener: (visible: boolean) => void) => {
  listener(false);
  return () => {};
};

describe('Quick device chrome', () => {
  let manager: QuickDeviceChromeManager;

  beforeEach(() => {
    document.documentElement.innerHTML =
      '<head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><iframe data-mearl-root-webview></iframe></body>';
    manager = createQuickDeviceChromeManager();
  });

  afterEach(() => {
    manager.destroy();
    vi.restoreAllMocks();
  });

  it('renders iOS status indicators, Dynamic Island and gesture indicator in Shadow DOM', () => {
    manager.update(iosConfig);

    const host = chromeHosts()[0]!;
    const shadow = host.shadowRoot!;
    expect(chromeHosts()).toHaveLength(1);
    expect(host).not.toHaveAttribute('aria-hidden');
    expect(host).not.toHaveAttribute('inert');
    expect(shadow.getElementById('device-chrome')).toHaveAttribute('data-platform', 'ios');
    expect(shadow.getElementById('status-bar')).toBeTruthy();
    expect(shadow.getElementById('status-bar')).toHaveStyle({
      display: 'block',
      background: '#ffffff',
    });
    expect(shadow.getElementById('device-chrome')).toHaveStyle({ color: '#0f131a' });
    expect(shadow.getElementById('time')).toHaveTextContent(/^\d{2}:\d{2}$/);
    expect(shadow.getElementById('signal')).toBeTruthy();
    expect(shadow.getElementById('wifi')).toBeTruthy();
    expect(shadow.getElementById('battery')).toBeTruthy();
    expect(shadow.getElementById('device-cutout')).toHaveAttribute('data-kind', 'dynamic-island');
    expect(shadow.getElementById('device-cutout')?.tagName).toBe('BUTTON');
    expect(shadow.getElementById('gesture-indicator')).toBeTruthy();
    expect(shadow.querySelector('style')).toHaveTextContent('height: 47px');
    expect(shadow.querySelector('style')).toHaveTextContent('height: calc(47px + 1px)');
    expect(shadow.querySelector('style')).toHaveTextContent('height: 34px');
    expect(shadow.querySelector('style')).toHaveTextContent('background: transparent');
    expect(shadow.querySelector('style')).toHaveTextContent('backdrop-filter: none');
    expect(shadow.querySelector('style')).not.toHaveTextContent('prefers-color-scheme');
    expect(shadow.querySelector('style')).toHaveTextContent('--mearl-device-cutout-display');
  });

  it('点击动态岛通过截图回调捕获当前页面', async () => {
    const captureScreenshot = vi.fn().mockRejectedValue(new Error('capture unavailable'));
    manager.destroy();
    manager = createQuickDeviceChromeManager({ captureScreenshot });
    manager.update(iosConfig);

    chromeHosts()[0]!.shadowRoot!.getElementById('device-cutout')!.click();

    await vi.waitFor(() => expect(captureScreenshot).toHaveBeenCalledOnce());
  });

  it('reports a lost browser safe area while the phone frame is mounted', () => {
    const onSafeAreaMismatch = vi.fn();
    let resize: ResizeObserverCallback | undefined;
    let probe: Element | undefined;
    const disconnect = vi.fn();
    const observer = {
      observe: (element: Element) => {
        probe = element;
      },
      disconnect,
    };
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
          return observer;
        }
      },
    );
    const report = (width: number, height: number) =>
      resize?.(
        [{ target: probe, contentRect: { width, height } } as ResizeObserverEntry],
        observer as unknown as ResizeObserver,
      );

    try {
      manager.destroy();
      manager = createQuickDeviceChromeManager({ onSafeAreaMismatch });
      manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
      expect(probe?.isConnected).toBe(true);
      report(0, 81);
      expect(onSafeAreaMismatch).not.toHaveBeenCalled();
      report(0, 0);
      expect(onSafeAreaMismatch).toHaveBeenCalledOnce();

      manager.update({
        ...iosConfig,
        statusBarHeight: 0,
        sideBarWidth: 84,
        safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
        phoneFrame: { width: 874, height: 402 },
      });
      report(0, 34);
      expect(onSafeAreaMismatch).toHaveBeenCalledOnce();

      manager.update(null);
      expect(disconnect).toHaveBeenCalled();
      report(0, 0);
      expect(onSafeAreaMismatch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('App 档案提供桥配置时点击底部手势条打开配置', () => {
    const showBridgeConfig = vi.fn();
    manager.destroy();
    manager = createQuickDeviceChromeManager({ showBridgeConfig });
    manager.update(iosConfig);
    manager.updateAppState({
      statusBarBackground: '#fff',
      textColor: '#111',
      bridgeConfig: { profile: 'wallet', actions: { noop: [] }, language: 'zh-HK' },
    });

    const gestureSurface = chromeHosts()[0]!.shadowRoot!.getElementById(
      'gesture-surface',
    ) as HTMLButtonElement;
    expect(gestureSurface.disabled).toBe(false);
    gestureSurface.click();

    expect(showBridgeConfig).toHaveBeenCalledWith({
      profile: 'wallet',
      actions: { noop: [] },
      language: 'zh-HK',
    });
  });

  it('updates the existing host with Android system chrome and no cutout', () => {
    manager.update({ ...iosConfig, cutout: 'notch' });
    const host = chromeHosts()[0]!;
    expect(host.shadowRoot!.getElementById('device-cutout')).toHaveAttribute('data-kind', 'notch');

    manager.update(androidConfig);

    expect(chromeHosts()).toHaveLength(1);
    expect(chromeHosts()[0]).toBe(host);
    expect(host).toHaveAttribute('data-mearl-quick-device-chrome', 'android');
    expect(host.shadowRoot!.getElementById('device-chrome')).toHaveAttribute(
      'data-platform',
      'android',
    );
    expect(host.shadowRoot!.getElementById('device-cutout')).toBeNull();
    expect(host.shadowRoot!.querySelector('style')).toHaveTextContent(
      '#device-chrome[data-platform="android"] #gesture-indicator',
    );
  });

  it('removes the chrome for a null update and does not duplicate hosts', () => {
    manager.update(iosConfig);
    manager.update(iosConfig);
    manager.update(androidConfig);

    expect(chromeHosts()).toHaveLength(1);

    manager.update(null);

    expect(chromeHosts()).toHaveLength(0);
  });

  it('does not render device chrome without an App root WebView', async () => {
    document.querySelector('[data-mearl-root-webview]')?.remove();

    manager.update(iosConfig);

    expect(chromeHosts()).toHaveLength(0);
    expect(layoutStyle()).toBeNull();

    const rootWebView = document.createElement('iframe');
    rootWebView.setAttribute('data-mearl-root-webview', '');
    document.body.appendChild(rootWebView);

    await vi.waitFor(() => expect(chromeHosts()).toHaveLength(1));
    expect(layoutStyle()).not.toBeNull();
  });

  it('publishes App layout values without overriding page-owned safe-area variables', () => {
    manager.update({
      ...iosConfig,
      statusBarHeight: 24,
      bottomBarHeight: 21,
      safeAreaInsets: { top: 0, right: 62, bottom: 21, left: 62 },
      cutout: 'none',
    });

    expect(layoutStyle()).toHaveTextContent('--mearl-quick-device-status-bar-height: 24px');
    expect(layoutStyle()).not.toHaveTextContent('--safe-area-inset-');
    expect(layoutStyle()).toHaveTextContent(
      '[data-mearl-root-webview]:not([data-mearl-app-viewport-mode])',
    );
    expect(layoutStyle()).not.toHaveTextContent('--mearl-quick-device-bottom-bar-height');

    manager.update(null);

    expect(layoutStyle()).toBeNull();
  });

  it('App 只更新设备状态栏样式，不改变其显隐', () => {
    manager.updateAppState({
      statusBarBackground: 'transparent',
      textColor: 'rgb(240, 240, 240)',
      bridgeConfig: { profile: 'shop' },
    });
    manager.update(iosConfig);

    let shadow = chromeHosts()[0]!.shadowRoot!;
    expect(shadow.getElementById('status-bar')).toHaveStyle({
      display: 'block',
      background: 'transparent',
    });
    expect(shadow.getElementById('device-chrome')).toHaveStyle({
      color: 'rgb(240, 240, 240)',
    });

    manager.update(androidConfig);
    shadow = chromeHosts()[0]!.shadowRoot!;
    expect(shadow.getElementById('status-bar')).toHaveStyle({
      display: 'block',
      background: 'transparent',
    });
  });

  it('reattaches the same host after body and documentElement replacement', async () => {
    manager.update(iosConfig);
    const host = chromeHosts()[0]!;
    const nextBody = document.createElement('body');
    const nextRootWebView = document.createElement('iframe');
    nextRootWebView.setAttribute('data-mearl-root-webview', '');
    nextBody.appendChild(nextRootWebView);

    document.documentElement.replaceChild(nextBody, document.body);

    await vi.waitFor(
      () => expect(nextBody.querySelector(`[data-mearl-quick-device-chrome]`)).toBe(host),
      { timeout: 3_000 },
    );

    const nextRoot = document.createElement('html');
    const finalBody = document.createElement('body');
    const finalRootWebView = document.createElement('iframe');
    finalRootWebView.setAttribute('data-mearl-root-webview', '');
    finalBody.appendChild(finalRootWebView);
    nextRoot.append(document.createElement('head'), finalBody);
    document.removeChild(document.documentElement);
    document.appendChild(nextRoot);

    await vi.waitFor(
      () => expect(document.body.querySelector(`[data-mearl-quick-device-chrome]`)).toBe(host),
      { timeout: 3_000 },
    );
    expect(chromeHosts()).toHaveLength(1);
  });

  it('does not alter viewport metadata or document layout styles', () => {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!;
    document.documentElement.style.cssText = 'width: 82%; min-height: 91%;';
    document.body.style.cssText = 'width: 73%; height: 67%; padding: 13px;';
    const viewportContent = viewport.content;
    const rootStyle = document.documentElement.style.cssText;
    const bodyStyle = document.body.style.cssText;

    manager.update(iosConfig);
    manager.update(androidConfig);

    expect(viewport.content).toBe(viewportContent);
    expect(document.documentElement.style.cssText).toBe(rootStyle);
    expect(document.body.style.cssText).toBe(bodyStyle);
  });

  it('honors an explicit frame scale and still fits smaller windows', () => {
    let width = 1000;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => width);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(1200);
    manager.update({ ...iosConfig, phoneFrame: { width: 400, height: 800, maxScale: 0.5 } });
    const scale = () =>
      (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style.getPropertyValue(
        '--mearl-phone-frame-scale',
      );
    expect(scale()).toBe('0.5');

    width = 168;
    window.dispatchEvent(new Event('resize'));
    expect(scale()).toBe('0.3');
  });

  it.each(['mearl-document', 'mearl-device-shell-start'])(
    'applies the %s layout and waits for the viewport to settle',
    async marker => {
      const config = { ...iosConfig, phoneFrame: { width: 400, height: 800 } };
      const previewLayout = {
        width: 400,
        toolbarCollapsed: true,
        panelOpen: false,
        viewport: { width: 1200, height: 848 },
        toolbar: {
          profile: { id: 'shop', label: '商店' },
          preset: { id: 'iphone-17-pro', label: 'iPhone 17 Pro' },
          orientation: 'portrait',
        },
      };
      const bootstrap = readPhoneFrameBootstrap([
        { name: marker, description: marker === 'mearl-document' ? 'fixture-token' : '' },
        { name: 'mearl-device-shell', description: btoa(JSON.stringify({ version: 1, config })) },
        {
          name: 'mearl-device-shell',
          description: btoa(
            unescape(encodeURIComponent(JSON.stringify({ version: 1, config, previewLayout }))),
          ),
        },
      ]);
      expect(bootstrap).toEqual({ config, previewLayout });
      const { element } = createDevicePreviewToolbar(bootstrap?.previewLayout.toolbar);
      const labels = [...element.querySelectorAll('.device-select-trigger')].map(
        trigger => trigger.textContent,
      );
      expect(labels).toEqual(['商店', 'iPhone 17 Pro']);
      const selected = [...element.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')];
      expect(selected.map(option => option.textContent)).toEqual(labels);
      let height = 844;
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockImplementation(() => height);
      const requestToken = vi.fn().mockResolvedValue('preview-token');
      const loadLayout = vi.fn().mockResolvedValue({ width: 500, toolbarCollapsed: false });
      manager.destroy();
      manager = createQuickDeviceChromeManager({
        previewPanel: {
          label: 'Debug',
          resizeLabel: 'Resize',
          unavailableLabel: 'Unavailable',
          retryLabel: 'Retry',
          loadingLabel: 'Loading',
          toolbarLabel: 'Device toolbar',
          requestToken,
          initialLayout: bootstrap?.previewLayout,
          url: () => 'about:blank',
          subscribeReady: () => () => {},
          subscribeDevtoolsVisibility: devtoolsHidden,
          loadLayout,
          savePanelOpen: vi.fn(),
          saveWidth: vi.fn(),
          saveToolbarCollapsed: vi.fn(),
        },
      });
      manager.update(bootstrap!.config);

      const { style } = layoutStyle()!.sheet!.cssRules[0] as CSSStyleRule;
      expect(style.getPropertyValue('--mearl-phone-frame-left')).toBe('50%');
      expect(style.getPropertyValue('--mearl-phone-frame-top')).toBe('424px');
      expect(style.getPropertyValue('--mearl-phone-frame-scale')).toBe('1');
      expect(requestToken).toHaveBeenCalledExactlyOnceWith(false, false);
      expect(loadLayout).not.toHaveBeenCalled();

      height = 840;
      window.dispatchEvent(new Event('resize'));
      expect(style.getPropertyValue('--mearl-phone-frame-scale')).toBe('1');
      expect(style.getPropertyValue('--mearl-phone-frame-top')).toBe('424px');
      await vi.waitFor(() =>
        expect(style.getPropertyValue('--mearl-phone-frame-scale')).toBe('0.99'),
      );
      expect(style.getPropertyValue('--mearl-phone-frame-top')).toBe('50%');
    },
  );

  it('updates the open preview toolbar when the extension language changes', async () => {
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const previousRuntime = chrome.runtime;
    const sendMessage = vi.fn().mockResolvedValue({
      success: true,
      state: {
        profile: null,
        profiles: [{ id: 'shop', label: 'Shop' }],
        preset: 'iphone-duo-folded',
        presetGroups: [{ fixed: [{ id: 'iphone-duo-folded', label: 'iPhone Duo (Folded)' }] }],
        orientation: 'portrait',
        labels: {
          deviceSimulationApp: 'App',
          deviceSimulationNoApp: 'No app',
          deviceSimulationDisable: 'Turn off',
          devicePreviewToolbar: 'Device toolbar',
        },
      },
    });
    chrome.runtime = { ...previousRuntime, id: 'fixture', sendMessage };
    try {
      manager.destroy();
      manager = createQuickDeviceChromeManager({
        previewPanel: {
          label: 'Debug',
          resizeLabel: 'Resize',
          unavailableLabel: 'Unavailable',
          retryLabel: 'Retry',
          loadingLabel: 'Loading',
          toolbarLabel: '设备工具条',
          initialLayout: {
            panelOpen: false,
            toolbar: {
              profile: null,
              preset: { id: 'iphone-duo-folded', label: 'iPhone Duo（折叠）' },
              orientation: 'portrait',
            },
          },
          requestToken: vi.fn().mockResolvedValue(null),
          url: () => 'about:blank',
          subscribeReady: () => () => {},
          subscribeDevtoolsVisibility: devtoolsHidden,
          loadLayout: async () => ({}),
          savePanelOpen: vi.fn(),
          saveWidth: vi.fn(),
          saveToolbarCollapsed: vi.fn(),
        },
      });
      manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
      const previewRoot = attachShadow.mock.results
        .map(result => result.value as ShadowRoot)
        .find(root => root.querySelector('.toolbar-toggle'))!;
      const selector = previewRoot.querySelector('[aria-controls="device-preview-preset"]');
      expect(selector).toHaveTextContent('iPhone Duo（折叠）');
      await vi.waitFor(() => expect(selector).toHaveTextContent('iPhone Duo (Folded)'));

      sendMessage.mockResolvedValue({
        success: true,
        state: {
          profile: null,
          profiles: [{ id: 'shop', label: '商店' }],
          preset: 'iphone-duo-folded',
          presetGroups: [{ fixed: [{ id: 'iphone-duo-folded', label: 'iPhone Duo（折叠）' }] }],
          orientation: 'portrait',
          labels: {
            deviceSimulationApp: '客户端',
            deviceSimulationNoApp: '无客户端',
            deviceSimulationDisable: '关闭模拟',
            devicePreviewToolbar: '设备工具条',
          },
        },
      });
      const onLanguageChange = vi
        .mocked(chrome.storage.onChanged.addListener)
        .mock.calls.at(-1)![0];
      onLanguageChange({ language: { newValue: 'zh_CN', oldValue: 'en' } }, 'sync');

      await vi.waitFor(() => expect(selector).toHaveTextContent('iPhone Duo（折叠）'));
      expect(previewRoot.querySelector('[aria-controls="device-preview-app"]')).toHaveTextContent(
        '无客户端',
      );
      expect(
        previewRoot.querySelector('#device-preview-app .device-select-body button[value="shop"]'),
      ).toHaveTextContent('商店');
      expect(
        previewRoot.querySelector('#device-preview-app .device-select-footer button[value=""]'),
      ).toHaveTextContent('关闭模拟');
      expect(
        previewRoot.querySelector('#device-preview-preset .device-select-footer button[value=""]'),
      ).toHaveTextContent('关闭模拟');
      expect(previewRoot.querySelector('.toolbar-toggle')).toHaveAttribute(
        'aria-label',
        '设备工具条',
      );
    } finally {
      chrome.runtime = previousRuntime;
    }
  });

  it('opens the preview panel only in wide windows and reuses it after collapsing', async () => {
    let width = 639;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => width);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi.fn().mockResolvedValue('preview-token');
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        requestToken,
        url: () => 'about:blank',
        subscribeReady: () => () => {},
        subscribeDevtoolsVisibility: devtoolsHidden,
        loadLayout: async () => ({}),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
    const previewRoot = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .find(root => root.querySelector('.debug-toggle'))!;
    const debugToggle = previewRoot.querySelector<HTMLButtonElement>('.debug-toggle')!;
    const stageLeft = () =>
      (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style.getPropertyValue(
        '--mearl-phone-frame-left',
      );
    expect(stageLeft()).toBe('50%');
    expect(debugToggle.hidden).toBe(false);
    expect(requestToken).not.toHaveBeenCalled();

    width = 640;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(stageLeft()).toBe('128px'));
    expect(debugToggle.hidden).toBe(false);
    expect(requestToken).toHaveBeenCalledExactlyOnceWith(true, false);
    await vi.waitFor(() => expect(previewRoot.querySelector('iframe')).not.toBeNull());
    const panel = previewRoot.querySelector('iframe')!;
    expect(panel.hidden).toBe(false);

    width = 639;
    window.dispatchEvent(new Event('resize'));
    expect(stageLeft()).toBe('50%');
    expect(panel.hidden).toBe(true);

    width = 1200;
    window.dispatchEvent(new Event('resize'));
    expect(stageLeft()).toBe('240px');
    expect(debugToggle.hidden).toBe(false);
    expect(panel.hidden).toBe(false);
    expect(previewRoot.querySelector('iframe')).toBe(panel);
    expect(requestToken).toHaveBeenCalledOnce();
  });

  it('overlays the bottom-docked preview panel without resizing or shifting the phone frame', async () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(560);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(1000);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi.fn().mockResolvedValue('preview-token');
    const url = vi.fn().mockReturnValue('about:blank');
    let ready!: (viewer: string) => void;
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        initialLayout: { panelOpen: false, toolbarCollapsed: true },
        requestToken,
        url,
        subscribeReady: listener => {
          ready = listener;
          return () => {};
        },
        subscribeDevtoolsVisibility: devtoolsHidden,
        loadLayout: async () => ({}),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
    const previewRoot = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .find(root => root.querySelector('.debug-toggle'))!;
    const debugToggle = previewRoot.querySelector<HTMLButtonElement>('.debug-toggle')!;
    const backdrop = previewRoot.querySelector<HTMLElement>('.panel-backdrop')!;
    const frameVars = () => {
      const { style } = layoutStyle()!.sheet!.cssRules[0] as CSSStyleRule;
      return {
        left: style.getPropertyValue('--mearl-phone-frame-left'),
        top: style.getPropertyValue('--mearl-phone-frame-top'),
        scale: style.getPropertyValue('--mearl-phone-frame-scale'),
      };
    };

    const closedVars = frameVars();
    expect(closedVars).toEqual({ left: '50%', top: '50%', scale: '1' });
    expect(backdrop.hidden).toBe(true);

    await vi.waitFor(() => expect(debugToggle).toBeEnabled());
    const click = new MouseEvent('click');
    Object.defineProperty(click, 'isTrusted', { value: true });
    debugToggle.dispatchEvent(click);

    await vi.waitFor(() => expect(previewRoot.querySelector('iframe')).not.toBeNull());
    const panel = previewRoot.querySelector('iframe')!;
    expect(backdrop.hidden).toBe(false);
    expect(backdrop.dataset.dock).toBe('bottom');
    expect(backdrop.dataset.covering).toBe('true');
    expect(panel.hidden).toBe(false);
    expect(panel.dataset.dock).toBe('bottom');
    expect(panel.dataset.ready).toBe('false');
    expect(panel.style.width).toBe('100%');
    expect(panel.style.height).toBe('450px');
    expect(frameVars()).toEqual(closedVars);

    ready(url.mock.calls[0]![1]);
    expect(panel.dataset.ready).toBe('true');
    expect(backdrop.dataset.covering).toBe('false');
  });

  it('aligns the debug button vertically with the visible toolbar and animates toolbar toggles', () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(900);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        initialLayout: { panelOpen: false, toolbarCollapsed: false },
        requestToken: vi.fn().mockResolvedValue(null),
        url: () => 'about:blank',
        subscribeReady: () => () => {},
        subscribeDevtoolsVisibility: devtoolsHidden,
        loadLayout: async () => ({}),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
    const previewRoot = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .find(root => root.querySelector('.debug-toggle'))!;
    const debugToggle = previewRoot.querySelector<HTMLButtonElement>('.debug-toggle')!;
    const toolbarToggle = previewRoot.querySelector<HTMLButtonElement>('.toolbar-toggle')!;
    const collapseButton = previewRoot.querySelector<HTMLButtonElement>(
      '.device-toolbar .device-actions button:last-child',
    )!;

    expect(debugToggle.style.getPropertyValue('--debug-offset-y')).toBe('8px');
    expect(toolbarToggle.hidden).toBe(true);
    expect(previewRoot.host.hasAttribute('data-toolbar-transition')).toBe(false);

    const collapseClick = new MouseEvent('click');
    Object.defineProperty(collapseClick, 'isTrusted', { value: true });
    collapseButton.dispatchEvent(collapseClick);

    expect(previewRoot.host.hasAttribute('data-toolbar-transition')).toBe(true);
    expect(debugToggle.style.getPropertyValue('--debug-offset-y')).toBe('0px');
    expect(toolbarToggle.hidden).toBe(false);

    const expandClick = new MouseEvent('click');
    Object.defineProperty(expandClick, 'isTrusted', { value: true });
    toolbarToggle.dispatchEvent(expandClick);

    expect(debugToggle.style.getPropertyValue('--debug-offset-y')).toBe('8px');
    expect(toolbarToggle.hidden).toBe(true);
  });

  it('unmounts the embedded debug UI during DevTools takeover and restores its open preference', async () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi.fn().mockResolvedValue('preview-token');
    const url = vi.fn().mockReturnValue('about:blank');
    const savePanelOpen = vi.fn();
    const unsubscribe = vi.fn();
    let ready!: (viewer: string) => void;
    let devtoolsVisibility!: (visible: boolean) => void;
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        initialLayout: { panelOpen: true },
        requestToken,
        url,
        subscribeReady: listener => {
          ready = listener;
          return () => {};
        },
        subscribeDevtoolsVisibility: listener => {
          devtoolsVisibility = listener;
          return unsubscribe;
        },
        loadLayout: async () => ({}),
        savePanelOpen,
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });

    const root = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .find(shadow => shadow.querySelector('.debug-toggle'))!;
    const debug = root.querySelector<HTMLButtonElement>('.debug-toggle')!;
    const divider = root.querySelector<HTMLElement>('[role="separator"]')!;
    const stageLeft = () =>
      (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style.getPropertyValue(
        '--mearl-phone-frame-left',
      );

    expect(debug.hidden).toBe(true);
    expect(
      (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style.getPropertyValue(
        '--mearl-phone-frame-visibility',
      ),
    ).toBe('hidden');
    expect(root.host).toHaveAttribute('data-layout-pending');
    devtoolsVisibility(true);
    expect(
      (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style.getPropertyValue(
        '--mearl-phone-frame-visibility',
      ),
    ).toBe('visible');
    expect(root.host).not.toHaveAttribute('data-layout-pending');
    expect(debug.hidden).toBe(true);
    expect(divider.hidden).toBe(true);
    expect(stageLeft()).toBe('50%');
    expect(root.querySelector('iframe')).toBeNull();
    expect(requestToken).not.toHaveBeenCalled();

    devtoolsVisibility(false);
    await vi.waitFor(() => expect(root.querySelector('iframe')).not.toBeNull());
    const frame = root.querySelector('iframe')!;
    ready(url.mock.calls[0][1]);
    expect(debug.hidden).toBe(false);
    expect(frame.hidden).toBe(false);
    expect(divider.hidden).toBe(false);

    devtoolsVisibility(true);
    expect(debug.hidden).toBe(true);
    expect(root.querySelector('iframe')).toBeNull();
    expect(divider.hidden).toBe(true);
    expect(stageLeft()).toBe('50%');
    expect(root.querySelector('[aria-controls="device-preview-preset"]')).toBeInTheDocument();

    devtoolsVisibility(false);
    expect(debug.hidden).toBe(false);
    await vi.waitFor(() => expect(root.querySelector('iframe')).not.toBeNull());
    expect(root.querySelector('iframe')?.hidden).toBe(false);
    expect(requestToken.mock.calls).toEqual([
      [true, false],
      [true, false],
    ]);
    expect(savePanelOpen).not.toHaveBeenCalled();
    manager.destroy();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('positions the phone frame immediately when bootstrap includes devtools visibility and hides it while async layout resolves', async () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1200);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi.fn().mockResolvedValue('preview-token');
    let devtoolsVisibility!: (visible: boolean) => void;
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        initialLayout: { width: 700, panelOpen: true, devtoolsVisible: false },
        requestToken,
        url: () => 'about:blank',
        subscribeReady: () => () => {},
        subscribeDevtoolsVisibility: listener => {
          devtoolsVisibility = listener;
          return () => {};
        },
        loadLayout: vi.fn().mockResolvedValue({}),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });

    const bootstrapRoot = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .findLast(shadow => shadow.querySelector('.debug-toggle'))!;
    const frameStyle = () => (layoutStyle()?.sheet?.cssRules[0] as CSSStyleRule).style;
    expect(frameStyle().getPropertyValue('--mearl-phone-frame-visibility')).toBe('visible');
    expect(frameStyle().getPropertyValue('--mearl-phone-frame-left')).toBe('250px');
    expect(bootstrapRoot.host).not.toHaveAttribute('data-layout-pending');
    expect(requestToken).toHaveBeenCalledExactlyOnceWith(true, false);
    devtoolsVisibility(false);
    expect(requestToken).toHaveBeenCalledOnce();

    let resolveLayout!: (layout: { width?: number; panelOpen?: boolean }) => void;
    const asyncRequestToken = vi.fn().mockResolvedValue('preview-token');
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        requestToken: asyncRequestToken,
        url: () => 'about:blank',
        subscribeReady: () => () => {},
        subscribeDevtoolsVisibility: listener => {
          devtoolsVisibility = listener;
          return () => {};
        },
        loadLayout: () =>
          new Promise(resolve => {
            resolveLayout = resolve;
          }),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });

    const asyncRoot = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .findLast(shadow => shadow.querySelector('.debug-toggle'))!;
    expect(frameStyle().getPropertyValue('--mearl-phone-frame-visibility')).toBe('hidden');
    expect(asyncRoot.host).toHaveAttribute('data-layout-pending');
    expect(chromeHosts()[0]!.shadowRoot!.querySelectorAll('style')[1]?.textContent).toContain(
      'visibility: var(--mearl-phone-frame-visibility, visible) !important',
    );

    devtoolsVisibility(false);
    expect(frameStyle().getPropertyValue('--mearl-phone-frame-visibility')).toBe('hidden');
    expect(asyncRoot.host).toHaveAttribute('data-layout-pending');
    expect(chromeHosts()[0]!.shadowRoot!.querySelectorAll('style')[1]?.textContent).toContain(
      'visibility: var(--mearl-phone-frame-visibility, visible) !important',
    );

    resolveLayout({ width: 700, panelOpen: true });
    await vi.waitFor(() =>
      expect(frameStyle().getPropertyValue('--mearl-phone-frame-visibility')).toBe('visible'),
    );
    expect(frameStyle().getPropertyValue('--mearl-phone-frame-left')).toBe('250px');
    expect(asyncRoot.host).not.toHaveAttribute('data-layout-pending');
    expect(asyncRequestToken).toHaveBeenCalledExactlyOnceWith(true, false);
  });

  it('restores manual debug visibility and preserves it across viewport changes', async () => {
    let width = 1200;
    let panelOpen = false;
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => width);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi.fn().mockResolvedValue('preview-token');
    const loadLayout = vi.fn(async () => ({ panelOpen }));
    const savePanelOpen = vi.fn((open: boolean) => {
      panelOpen = open;
    });
    const createManager = () => {
      manager.destroy();
      manager = createQuickDeviceChromeManager({
        previewPanel: {
          label: 'Debug',
          resizeLabel: 'Resize',
          unavailableLabel: 'Unavailable',
          retryLabel: 'Retry',
          loadingLabel: 'Loading',
          toolbarLabel: 'Device toolbar',
          requestToken,
          url: () => 'about:blank',
          subscribeReady: () => () => {},
          subscribeDevtoolsVisibility: devtoolsHidden,
          loadLayout,
          savePanelOpen,
          saveWidth: vi.fn(),
          saveToolbarCollapsed: vi.fn(),
        },
      });
      manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
      return attachShadow.mock.results
        .map(result => result.value as ShadowRoot)
        .flatMap(root => [...root.querySelectorAll<HTMLButtonElement>('.debug-toggle')])
        .at(-1)!;
    };
    const click = (button: HTMLButtonElement) => {
      const event = new MouseEvent('click');
      Object.defineProperty(event, 'isTrusted', { value: true });
      button.dispatchEvent(event);
    };
    const resize = (nextWidth: number) => {
      width = nextWidth;
      window.dispatchEvent(new Event('resize'));
    };

    let toggle = createManager();
    await vi.waitFor(() => expect(requestToken).toHaveBeenCalledExactlyOnceWith(false, false));
    resize(550);
    resize(1200);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(requestToken).toHaveBeenCalledOnce();

    await vi.waitFor(() => expect(toggle).toBeEnabled());
    click(toggle);
    expect(panelOpen).toBe(true);
    expect(savePanelOpen).toHaveBeenCalledExactlyOnceWith(true);
    toggle = createManager();
    await vi.waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'true'));
    // Narrow bottom-docked mode defaults to closed independently of the right-docked preference.
    resize(550);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await vi.waitFor(() => expect(toggle).toBeEnabled());
    click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(savePanelOpen).toHaveBeenCalledOnce();
    resize(400);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    resize(550);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await vi.waitFor(() => expect(toggle).toBeEnabled());
    click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panelOpen).toBe(true);
    expect(savePanelOpen).toHaveBeenCalledOnce();
    expect(requestToken).toHaveBeenLastCalledWith(false, false);
    resize(1200);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Bottom-docked visibility is session-only and stays closed after loadLayout resolves.
    width = 550;
    const loadCallsBefore = loadLayout.mock.calls.length;
    toggle = createManager();
    await vi.waitFor(() => expect(loadLayout).toHaveBeenCalledTimes(loadCallsBefore + 1));
    await loadLayout.mock.results.at(-1)!.value;
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([true, false])('retries an uncommitted preview iframe early (%s)', async blank => {
    vi.useFakeTimers();
    try {
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
      vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(
        blank ? document : null,
      );
      vi.spyOn(document, 'URL', 'get').mockReturnValue('about:blank');
      const requestToken = vi.fn().mockResolvedValue('preview-token');
      const url = vi.fn().mockReturnValue('about:blank');
      manager.destroy();
      manager = createQuickDeviceChromeManager({
        previewPanel: {
          label: 'Debug',
          resizeLabel: 'Resize',
          unavailableLabel: 'Unavailable',
          retryLabel: 'Retry',
          loadingLabel: 'Loading',
          toolbarLabel: 'Device toolbar',
          requestToken,
          url,
          subscribeReady: () => () => {},
          subscribeDevtoolsVisibility: devtoolsHidden,
          loadLayout: async () => ({}),
          savePanelOpen: vi.fn(),
          saveWidth: vi.fn(),
          saveToolbarCollapsed: vi.fn(),
        },
      });
      manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
      await vi.advanceTimersByTimeAsync(300);
      expect(url).toHaveBeenCalledTimes(blank ? 2 : 1);
      expect(requestToken).toHaveBeenCalledOnce();
    } finally {
      manager.destroy();
      vi.useRealTimers();
    }
  });

  it('lets the user recover a preview that failed before its iframe was ready', async () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
    const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
    const requestToken = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue('preview-token');
    const url = vi.fn().mockReturnValue('about:blank');
    let ready!: (viewer: string) => void;
    manager.destroy();
    manager = createQuickDeviceChromeManager({
      previewPanel: {
        label: 'Debug',
        resizeLabel: 'Resize',
        unavailableLabel: 'Unavailable',
        retryLabel: 'Retry',
        loadingLabel: 'Loading',
        toolbarLabel: 'Device toolbar',
        requestToken,
        url,
        subscribeReady: listener => {
          ready = listener;
          return () => {};
        },
        subscribeDevtoolsVisibility: devtoolsHidden,
        loadLayout: async () => ({}),
        savePanelOpen: vi.fn(),
        saveWidth: vi.fn(),
        saveToolbarCollapsed: vi.fn(),
      },
    });
    manager.update({ ...iosConfig, phoneFrame: { width: 402, height: 874 } });
    const root = attachShadow.mock.results
      .map(result => result.value as ShadowRoot)
      .find(shadow => shadow.querySelector('.debug-toggle'))!;
    const status = root.querySelector<HTMLElement>('.panel-status')!;
    const retry = root.querySelector<HTMLButtonElement>('.panel-retry')!;
    await vi.waitFor(() => expect(retry.hidden).toBe(false));

    const click = new MouseEvent('click');
    Object.defineProperty(click, 'isTrusted', { value: true });
    retry.dispatchEvent(click);
    expect(retry.hidden).toBe(true);
    expect(status).toHaveTextContent('Loading');
    expect(requestToken).toHaveBeenLastCalledWith(true, true);
    await vi.waitFor(() => expect(root.querySelector('iframe')).not.toBeNull());

    ready(url.mock.calls[0]![1]);
    expect(status.hidden).toBe(true);
  });

  it('同步页面时间覆盖，并忽略较旧的状态', () => {
    const now = new Date(2026, 8, 5, 12, 34, 0);
    vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
    manager.update(iosConfig);
    const nativeTime = chromeHosts()[0]!.shadowRoot!.getElementById('time')!.textContent;
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);

    manager.updateTimeOverride(midnight.getTime() - now.getTime(), 2);
    expect(chromeHosts()[0]!.shadowRoot!.getElementById('time')).toHaveTextContent('00:00');

    manager.updateTimeOverride(null, 1);
    expect(chromeHosts()[0]!.shadowRoot!.getElementById('time')).toHaveTextContent('00:00');

    manager.updateTimeOverride(null, 3);
    expect(chromeHosts()[0]!.shadowRoot!.getElementById('time')).toHaveTextContent(nativeTime);
  });
  it('Duo 根半弹层只在外层避让侧栏，内部 WebView 填满弹层', () => {
    const frame = document.querySelector<HTMLElement>('[data-mearl-root-webview]')!;
    const overlay = document.createElement('div');
    const sheet = document.createElement('div');
    overlay.setAttribute('data-mearl-root-overlay', 'reader');
    sheet.setAttribute('data-mearl-root-overlay-sheet', '');
    sheet.style.cssText = 'width:100%;max-width:600px;height:80%;';
    overlay.appendChild(sheet);
    sheet.appendChild(frame);
    document.body.appendChild(overlay);
    manager.update({
      ...iosConfig,
      statusBarHeight: 0,
      sideBarWidth: 84,
      safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
      cutout: 'side-camera',
    });

    expect(getComputedStyle(overlay).right).toBe('84px');
    expect(getComputedStyle(overlay).width).toBe('calc(100% - 84px)');
    expect(getComputedStyle(sheet).maxWidth).toBe('600px');
    expect(getComputedStyle(frame).width).toBe('100%');
    expect(getComputedStyle(frame).right).toBe('0px');
    frame.setAttribute('data-mearl-app-viewport-mode', 'normal');
    expect(getComputedStyle(frame).height).toBe('100%');
    expect(getComputedStyle(frame).top).toBe('0px');
  });

  it('reserves the Duo side rail for root, pushed, and split-screen WebViews', () => {
    manager.update({
      ...iosConfig,
      statusBarHeight: 0,
      sideBarWidth: 84,
      safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
      cutout: 'side-camera',
    });

    expect(layoutStyle()).toHaveTextContent('--mearl-quick-device-side-bar-width: 84px');
    expect(layoutStyle()).toHaveTextContent('[data-mearl-layer]:not([data-mearl-split-pane])');
    expect(layoutStyle()).toHaveTextContent(
      '[data-mearl-root-webview][data-mearl-split-pane="left"]',
    );
    expect(layoutStyle()).toHaveTextContent('[data-mearl-layer][data-mearl-split-pane="right"]');
    expect(chromeHosts()[0]!.shadowRoot!.getElementById('device-chrome')).toHaveAttribute(
      'data-side-bar',
      'true',
    );
  });
});
