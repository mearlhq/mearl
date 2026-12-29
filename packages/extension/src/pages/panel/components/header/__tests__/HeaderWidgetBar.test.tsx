import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectedHeaderWidget } from '@mearl/preset/bundles';
import {
  HEADER_WIDGET_BADGE_CHANGED,
  readHeaderWidgetLabelCache,
  writeHeaderWidgetLabelCache,
  writeHeaderWidgetShellCache,
} from '../../../../../shared/headerWidgets';

const mocks = vi.hoisted(() => ({
  loaded: true,
  widgets: [] as SelectedHeaderWidget[],
  presetRevision: 'preset-1' as string | null,
  syncStorage: { accountsEnabled: true } as Record<string, unknown>,
  sessionStorage: {} as Record<string, unknown>,
  sendMessage: vi.fn(),
  runtimeListeners: new Set<(message: unknown) => void>(),
  onBadgeRefresh: undefined as (() => void) | undefined,
  onBadgeSet: undefined as ((patch: { loading?: boolean }) => void) | undefined,
  onMountedChange: undefined as ((mounted: boolean) => void) | undefined,
  onCall: undefined as ((method: string, input: unknown) => Promise<unknown>) | undefined,
  lastIsOpen: undefined as boolean | undefined,
}));

vi.mock('../../browser-view/headerWidgetState', () => ({
  useHeaderWidgets: () => ({
    loaded: mocks.loaded,
    widgets: mocks.widgets,
    presetRevision: mocks.presetRevision,
  }),
  refreshHeaderWidgets: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../utils/i18n', () => ({
  t: (key: string) => key,
  getCurrentLanguage: () => 'en',
}));

vi.mock('../../browser-view/BrowserView', () => ({
  BrowserView: (props: {
    selected: { bundleId: string; widgetId?: string };
    isOpen: boolean;
    presentation?: string;
    onBadgeRefresh?: () => void;
    onBadgeSet?: (patch: { loading?: boolean }) => void;
    onMountedChange?: (mounted: boolean) => void;
    onCall: (method: string, input: unknown) => Promise<unknown>;
  }) => {
    mocks.lastIsOpen = props.isOpen;
    mocks.onBadgeRefresh = props.onBadgeRefresh;
    mocks.onBadgeSet = props.onBadgeSet;
    mocks.onMountedChange = props.onMountedChange;
    mocks.onCall = props.onCall;
    return (
      <div
        data-testid="mock-browser-view"
        data-is-open={String(props.isOpen)}
        data-presentation={props.presentation}
        data-widget={`${props.selected.bundleId}/${props.selected.widgetId}`}
      />
    );
  },
}));

import { HeaderWidgetBar } from '../HeaderWidgetBar';

function makeWidget(
  id: string,
  overrides: Partial<SelectedHeaderWidget['definition']> = {},
  svgIcon?: string,
): SelectedHeaderWidget {
  return {
    key: `demo/${id}`,
    bundleId: 'demo',
    revision: 'rev-1',
    html: '<div>popover</div>',
    ...(svgIcon ? { svgIcon } : {}),
    definition: {
      schemaVersion: 2,
      id,
      title: { en: `Widget ${id}` },
      icon: svgIcon ? { resource: 'icon.svg' } : 'user',
      surfaces: ['popup', 'panel'],
      badge: {
        hook: `demo.${id}.badge`,
        placeholder: { en: 'Sign in' },
        cacheLabel: true,
      },
      popover: {
        entry: 'views/widget.bin',
        actions: {},
        width: 300,
        maxHeight: 400,
      },
      ...overrides,
    },
  };
}

describe('HeaderWidgetBar', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.loaded = true;
    mocks.widgets = [];
    mocks.presetRevision = 'preset-1';
    mocks.syncStorage = { accountsEnabled: true };
    mocks.sessionStorage = {
      'external-service-defaults': {
        services: { accountsEnabled: true, customWidgetEnabled: true },
      },
    };
    mocks.runtimeListeners.clear();
    mocks.onBadgeRefresh = undefined;
    mocks.onBadgeSet = undefined;
    mocks.onMountedChange = undefined;
    mocks.onCall = undefined;
    mocks.lastIsOpen = undefined;
    mocks.sendMessage.mockReset().mockResolvedValue({
      success: true,
      data: { state: { label: 'qa-user', tone: 'active' } },
    });
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: mocks.sendMessage,
        onMessage: {
          addListener: (fn: (message: unknown) => void) => mocks.runtimeListeners.add(fn),
          removeListener: (fn: (message: unknown) => void) => mocks.runtimeListeners.delete(fn),
        },
      },
      storage: {
        sync: {
          get: vi.fn(async (keys: string[]) =>
            Object.fromEntries(
              keys.filter(k => k in mocks.syncStorage).map(k => [k, mocks.syncStorage[k]]),
            ),
          ),
        },
        session: {
          get: vi.fn(async (key: string) =>
            key in mocks.sessionStorage ? { [key]: mocks.sessionStorage[key] } : {},
          ),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    };
  });

  it('renders native badge with cached first-paint label and clears cache when badge returns empty', async () => {
    const widget = makeWidget('accounts');
    const scope = JSON.stringify(['preset-1', 'demo', 'rev-1', 'accounts']);
    writeHeaderWidgetLabelCache(widget.key, scope, 'cached-user');
    mocks.widgets = [widget];
    let resolveBadge: ((value: unknown) => void) | undefined;
    mocks.sendMessage.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveBadge = resolve;
        }),
    );

    render(<HeaderWidgetBar surface="popup" />);
    expect(screen.getByText('cached-user')).toBeInTheDocument();

    resolveBadge?.({ success: true, data: { state: { label: '' } } });
    await waitFor(() => expect(screen.getByText('Sign in')).toBeInTheDocument());
    expect(readHeaderWidgetLabelCache(widget.key, scope)).toBe('');
  });

  it('opens an anchored popover BrowserView on click and supports close and outside click', async () => {
    mocks.widgets = [makeWidget('accounts')];
    render(<HeaderWidgetBar surface="popup" />);

    const trigger = await screen.findByTestId('header-widget-trigger');
    fireEvent.click(trigger);
    expect(screen.getByTestId('header-widget-popover')).toBeInTheDocument();
    expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-presentation', 'popover');

    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('header-widget-popover')).toBeNull();
  });

  it('collapses extra widgets into the overflow menu and filters by surface and setting', async () => {
    mocks.syncStorage = { accountsEnabled: false };
    mocks.widgets = [
      makeWidget('hidden', { settingRef: 'accountsEnabled' }),
      makeWidget('customEnabled', { settingRef: 'customWidgetEnabled' }),
      makeWidget('panelOnly', { surfaces: ['panel'] }),
      makeWidget('two'),
      makeWidget('three', {}, '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>'),
    ];
    render(<HeaderWidgetBar surface="popup" maxVisible={2} />);

    await waitFor(() => expect(screen.getAllByTestId('header-widget-trigger')).toHaveLength(2));
    expect(screen.getAllByTestId('header-widget-trigger')[0]).toHaveAttribute(
      'data-widget-key',
      'demo/customEnabled',
    );
    expect(screen.getByTestId('header-widget-overflow-trigger')).toHaveTextContent('+1');

    fireEvent.click(screen.getByTestId('header-widget-overflow-trigger'));
    const overflowItem = screen.getByTestId('header-widget-overflow-item');
    expect(overflowItem).toHaveAttribute('data-widget-key', 'demo/three');
    fireEvent.click(overflowItem);
    expect(screen.getByTestId('header-widget-popover')).toHaveAttribute(
      'data-widget-key',
      'demo/three',
    );
  });

  it('refreshes targeted widget badge on cookie change broadcast', async () => {
    mocks.widgets = [makeWidget('accounts')];
    render(<HeaderWidgetBar surface="panel" />);
    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledTimes(1));

    mocks.sendMessage.mockResolvedValueOnce({
      success: true,
      data: { state: { label: 'switched-user' } },
    });
    for (const listener of mocks.runtimeListeners) {
      listener({ action: HEADER_WIDGET_BADGE_CHANGED, widgetKeys: ['demo/accounts'] });
    }
    await waitFor(() => expect(screen.getByText('switched-user')).toBeInTheDocument());
  });

  it('pre-warms hover popover, opens after delay, and keeps BrowserView active while badge is loading', async () => {
    vi.useFakeTimers();
    try {
      mocks.widgets = [
        makeWidget('accounts', {
          popover: {
            entry: 'views/widget.bin',
            actions: {},
            trigger: 'hover',
            width: 288,
            maxHeight: 340,
          },
        }),
      ];
      render(<HeaderWidgetBar surface="popup" />);
      await act(async () => {
        await Promise.resolve();
      });

      const trigger = screen.getByTestId('header-widget-trigger');
      expect(trigger).toHaveAttribute('title', 'Widget accounts');
      fireEvent.mouseEnter(trigger.parentElement!);
      // Pre-warmed immediately while hidden (isOpen=false)
      expect(screen.getByTestId('header-widget-popover-hidden')).toBeInTheDocument();
      expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-is-open', 'false');

      await act(async () => {
        vi.advanceTimersByTime(220);
      });
      expect(screen.getByTestId('header-widget-popover')).toBeInTheDocument();
      expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-is-open', 'true');
      expect(trigger).not.toHaveAttribute('title');

      // Setting badge loading hides the dropdown visually while keeping BrowserView active for in-flight SSO
      act(() => {
        mocks.onBadgeSet?.({ loading: true });
      });
      expect(screen.queryByTestId('header-widget-popover')).toBeNull();
      expect(screen.getByTestId('header-widget-popover-hidden')).toBeInTheDocument();
      expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-is-open', 'true');
      expect(trigger).toHaveAttribute('title', 'Widget accounts');
      expect(trigger).toHaveAttribute('aria-label', 'Widget accounts');

      act(() => {
        mocks.onBadgeSet?.({ loading: false });
      });
      expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-is-open', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('idle pre-warms primary hover widgets without pre-warming click widgets', async () => {
    vi.useFakeTimers();
    try {
      mocks.widgets = [
        makeWidget('accounts', {
          popover: {
            entry: 'views/widget.bin',
            actions: {},
            trigger: 'hover',
            width: 288,
            maxHeight: 340,
          },
        }),
        makeWidget('tools', {
          popover: {
            entry: 'views/tools.bin',
            actions: {},
            trigger: 'click',
            width: 288,
            maxHeight: 340,
          },
        }),
      ];
      render(<HeaderWidgetBar surface="popup" />);
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.queryByTestId('header-widget-popover-hidden')).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(160);
      });

      const hiddenPopovers = screen.getAllByTestId('header-widget-popover-hidden');
      expect(hiddenPopovers).toHaveLength(1);
      expect(hiddenPopovers[0]).toHaveAttribute('data-widget-key', 'demo/accounts');
      expect(screen.getByTestId('mock-browser-view')).toHaveAttribute('data-is-open', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders cached first-paint shell before async widget catalog finishes loading', () => {
    mocks.loaded = false;
    writeHeaderWidgetShellCache('popup', [
      {
        key: 'demo/accounts',
        bundleId: 'demo',
        revision: 'rev-1',
        id: 'accounts',
        title: 'Accounts',
        icon: 'user-round',
        hasBadge: true,
        trigger: 'hover',
        label: 'cached-shell-user',
      },
    ]);
    render(<HeaderWidgetBar surface="popup" />);
    expect(screen.getByText('cached-shell-user')).toBeInTheDocument();
  });
});
