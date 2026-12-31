import { type FC, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  Database,
  Flame,
  Globe,
  Info,
  Key,
  Layers,
  Link,
  LoaderCircle,
  Plug,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Terminal,
  User,
  UserRound,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';
import type { JsonObject } from '@mearl/preset';
import {
  browserUiText,
  HEADER_WIDGET_DEFAULT_HEIGHT,
  HEADER_WIDGET_DEFAULT_WIDTH,
  HEADER_WIDGET_MAX_HEIGHT,
  HEADER_WIDGET_MAX_WIDTH,
  HEADER_WIDGET_MIN_WIDTH,
  type HeaderWidgetBadgeState,
  type HeaderWidgetIcon,
  type HeaderWidgetIconName,
  type HeaderWidgetSurface,
  type SelectedHeaderWidget,
} from '@mearl/preset/bundles';
import {
  HEADER_WIDGET_BADGE_CHANGED,
  HEADER_WIDGET_POPOVER_SLOT,
  readHeaderWidgetHeightCache,
  readHeaderWidgetLabelCache,
  readHeaderWidgetShellCache,
  writeHeaderWidgetHeightCache,
  writeHeaderWidgetLabelCache,
  writeHeaderWidgetShellCache,
  type HeaderWidgetShellCacheEntry,
} from '../../../../shared/headerWidgets';
import {
  isValidServiceDefaultsCache,
  readServiceDefaultsCache,
  SERVICE_DEFAULTS_CACHE_KEY,
  SERVICE_DEFAULTS_REFRESH_ACTION,
} from '../../../../shared/externalServices';
import { getCurrentLanguage, t } from '../../utils/i18n';
import { BrowserView, type BrowserViewSelection } from '../browser-view/BrowserView';
import { refreshHeaderWidgets, useHeaderWidgets } from '../browser-view/headerWidgetState';

const ICON_MAP: Record<HeaderWidgetIconName, LucideIcon> = {
  user: User,
  'user-round': UserRound,
  users: Users,
  key: Key,
  shield: Shield,
  globe: Globe,
  sparkles: Sparkles,
  sliders: SlidersHorizontal,
  layers: Layers,
  zap: Zap,
  bell: Bell,
  plug: Plug,
  wrench: Wrench,
  terminal: Terminal,
  tag: Tag,
  bookmark: Bookmark,
  link: Link,
  database: Database,
  activity: Activity,
  'check-circle': CheckCircle2,
  info: Info,
  flame: Flame,
};

const POPOVER_MIN_HEIGHT = 84;
const HOVER_DELAY_MS = 200;
const HOVER_CLICK_GRACE_MS = 300;
const HOVER_PREWARM_IDLE_MS = 150;

interface HeaderWidgetBarProps {
  surface: HeaderWidgetSurface;
  align?: 'start' | 'end';
  extraContext?: JsonObject;
  inspectedTabId?: number;
  maxVisible?: number;
  className?: string;
}

const WidgetIcon: FC<{ icon: HeaderWidgetIcon; svgIcon?: string; size: number }> = ({
  icon,
  svgIcon,
  size,
}) => {
  if (typeof icon === 'string') {
    const Icon = ICON_MAP[icon] ?? Plug;
    return <Icon size={size} className="shrink-0" />;
  }
  if (!svgIcon) return <Plug size={size} className="shrink-0" />;
  const encoded = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgIcon)}")`;
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 bg-current"
      style={{
        width: size,
        height: size,
        maskImage: encoded,
        WebkitMaskImage: encoded,
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
      }}
    />
  );
};

function badgeScope(widget: SelectedHeaderWidget, presetRevision: string | null) {
  return JSON.stringify([
    presetRevision ?? '',
    widget.bundleId,
    widget.revision,
    widget.definition.id,
  ]);
}

function toneDotClass(tone?: HeaderWidgetBadgeState['tone']) {
  if (tone === 'active') return 'bg-emerald-500';
  if (tone === 'warning') return 'bg-amber-500';
  if (tone === 'error') return 'bg-red-500';
  return '';
}

export const HeaderWidgetBar: FC<HeaderWidgetBarProps> = ({
  surface,
  align = 'end',
  extraContext,
  inspectedTabId,
  maxVisible = surface === 'popup' ? 2 : 3,
  className,
}) => {
  const [pageNavigationSeq, setPageNavigationSeq] = useState(0);
  useEffect(() => {
    const onNavigated = () => setPageNavigationSeq(seq => seq + 1);
    window.addEventListener('mearl-panel-page-navigated', onNavigated);
    return () => window.removeEventListener('mearl-panel-page-navigated', onNavigated);
  }, []);
  const { loaded: widgetsLoaded, widgets, presetRevision } = useHeaderWidgets();
  const locale = getCurrentLanguage();
  const [cachedShells] = useState<HeaderWidgetShellCacheEntry[]>(() =>
    readHeaderWidgetShellCache(surface),
  );
  const [serviceConfig, setServiceConfig] = useState<Record<string, boolean>>({});
  const [configLoaded, setConfigLoaded] = useState(false);
  const [badgeStates, setBadgeStates] = useState<Record<string, HeaderWidgetBadgeState>>({});
  const [badgeLoadingMap, setBadgeLoadingMap] = useState<Record<string, boolean>>({});
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [warmKeys, setWarmKeys] = useState<string[]>([]);
  const [mountedMap, setMountedMap] = useState<Record<string, boolean>>({});
  const [popoverSizes, setPopoverSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [loginActiveKey, setLoginActiveKey] = useState<string | null>(null);
  const [keepOpenKey, setKeepOpenKey] = useState<string | null>(null);
  const [popoverOffsets, setPopoverOffsets] = useState<Record<string, number>>({});
  const loginActive = loginActiveKey !== null;
  const holdOpen = loginActive || keepOpenKey !== null;
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerWrapperRefs = useRef(new Map<string, HTMLDivElement>());
  const badgeRequestSeq = useRef(new Map<string, number>());
  const configRequestSeq = useRef(0);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOpenedAtRef = useRef(new Map<string, number>());
  const suppressHoverUntilLeaveRef = useRef<string | null>(null);
  const holdOpenRef = useRef(holdOpen);
  holdOpenRef.current = holdOpen;

  const cancelHoverTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => cancelHoverTimers, [cancelHoverTimers]);

  const declaredSettingKeys = useMemo(
    () =>
      [
        ...new Set(
          widgets
            .map(widget => widget.definition.settingRef)
            .filter((key): key is string => typeof key === 'string' && Boolean(key)),
        ),
      ].sort(),
    [widgets],
  );
  const settingKeysSignature = declaredSettingKeys.join(',');

  const loadConfig = useCallback(async () => {
    if (!widgetsLoaded) return;
    const seq = ++configRequestSeq.current;
    const keys = settingKeysSignature ? settingKeysSignature.split(',') : [];
    if (!keys.length) {
      setConfigLoaded(true);
      return;
    }
    try {
      const [stored, cached] = await Promise.all([
        chrome.storage?.sync?.get(keys).catch(() => ({}) as Record<string, unknown>) ??
          Promise.resolve({} as Record<string, unknown>),
        readServiceDefaultsCache(),
      ]);
      const defaults = isValidServiceDefaultsCache(cached)
        ? cached.services
        : await chrome.runtime
            ?.sendMessage({ action: SERVICE_DEFAULTS_REFRESH_ACTION })
            .then(response =>
              isValidServiceDefaultsCache(response?.data) ? response.data.services : {},
            )
            .catch(() => ({}) as Record<string, boolean>);
      if (seq !== configRequestSeq.current) return;
      const resolved: Record<string, boolean> = {};
      for (const key of keys) {
        resolved[key] =
          typeof stored[key] === 'boolean' ? (stored[key] as boolean) : defaults[key] === true;
      }
      setServiceConfig(resolved);
    } catch {
      /* Keep previous config when storage read fails. */
    } finally {
      if (seq === configRequestSeq.current) setConfigLoaded(true);
    }
  }, [widgetsLoaded, settingKeysSignature]);

  useEffect(() => {
    void loadConfig();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (
        area === 'sync' ||
        (area === 'session' && Object.hasOwn(changes, SERVICE_DEFAULTS_CACHE_KEY))
      ) {
        void loadConfig();
      }
    };
    chrome.storage?.onChanged?.addListener(onChanged);
    return () => chrome.storage?.onChanged?.removeListener(onChanged);
  }, [loadConfig]);

  const ready = widgetsLoaded && configLoaded;

  const visibleWidgets = useMemo(() => {
    if (!ready) return [];
    return widgets.filter(widget => {
      const surfaces = widget.definition.surfaces ?? ['popup', 'panel'];
      if (!surfaces.includes(surface)) return false;
      const setting = widget.definition.settingRef;
      if (!setting) return true;
      return serviceConfig[setting] === true;
    });
  }, [ready, widgets, surface, serviceConfig]);

  const primaryWidgets = useMemo(
    () => visibleWidgets.slice(0, maxVisible),
    [visibleWidgets, maxVisible],
  );
  const overflowWidgets = useMemo(
    () => visibleWidgets.slice(maxVisible),
    [visibleWidgets, maxVisible],
  );

  const fetchBadge = useCallback(
    async (widget: SelectedHeaderWidget) => {
      if (!widget.definition.badge) return;
      const nextSeq = (badgeRequestSeq.current.get(widget.key) ?? 0) + 1;
      badgeRequestSeq.current.set(widget.key, nextSeq);
      const scope = badgeScope(widget, presetRevision);
      try {
        const response = await chrome.runtime.sendMessage({
          action: 'headerWidgetBadge',
          data: {
            bundleId: widget.bundleId,
            revision: widget.revision,
            widgetId: widget.definition.id,
          },
        });
        if (badgeRequestSeq.current.get(widget.key) !== nextSeq) return;
        if (!response?.success || response.data?.disabled) return;
        const state = (response.data?.state ?? {}) as HeaderWidgetBadgeState;
        setBadgeStates(previous => ({ ...previous, [widget.key]: state }));
        if (widget.definition.badge.cacheLabel && state.label !== undefined) {
          writeHeaderWidgetLabelCache(widget.key, scope, state.label);
        }
      } catch {
        /* Badge read failures leave the trigger usable so the popover can surface details. */
      }
    },
    [presetRevision],
  );

  const visibleWidgetsKey = visibleWidgets
    .map(widget => `${widget.key}:${widget.revision}`)
    .join('|');
  const visibleWidgetsRef = useRef(visibleWidgets);
  visibleWidgetsRef.current = visibleWidgets;

  useEffect(() => {
    if (!ready) return;
    for (const widget of visibleWidgetsRef.current) {
      if (widget.definition.badge) void fetchBadge(widget);
    }
  }, [ready, visibleWidgetsKey, fetchBadge]);

  const resolveLabel = useCallback(
    (widget: SelectedHeaderWidget) => {
      const state = badgeStates[widget.key];
      if (state?.label !== undefined) {
        if (state.label) return state.label;
        return widget.definition.badge?.placeholder
          ? browserUiText(widget.definition.badge.placeholder, locale)
          : '';
      }
      if (widget.definition.badge?.cacheLabel) {
        const cached = readHeaderWidgetLabelCache(widget.key, badgeScope(widget, presetRevision));
        if (cached) return cached;
      }
      return widget.definition.badge?.placeholder
        ? browserUiText(widget.definition.badge.placeholder, locale)
        : '';
    },
    [badgeStates, locale, presetRevision],
  );

  // Keep synchronous first-paint shell snapshot aligned with live state.
  useEffect(() => {
    if (!ready) return;
    const shells: HeaderWidgetShellCacheEntry[] = primaryWidgets.map(widget => {
      const state = badgeStates[widget.key];
      return {
        key: widget.key,
        bundleId: widget.bundleId,
        revision: widget.revision,
        id: widget.definition.id,
        title: browserUiText(widget.definition.title, locale),
        icon: widget.definition.icon,
        ...(widget.svgIcon ? { svgIcon: widget.svgIcon } : {}),
        hasBadge: Boolean(widget.definition.badge),
        trigger: widget.definition.popover.trigger ?? 'click',
        label: resolveLabel(widget),
        ...(state?.tooltip ? { tooltip: state.tooltip } : {}),
        ...(state?.tone ? { tone: state.tone } : {}),
      };
    });
    writeHeaderWidgetShellCache(surface, shells);
  }, [ready, primaryWidgets, badgeStates, locale, surface, resolveLabel]);

  useEffect(() => {
    const onMessage = (message: { action?: string; widgetKeys?: unknown }) => {
      if (message?.action !== HEADER_WIDGET_BADGE_CHANGED || !Array.isArray(message.widgetKeys))
        return;
      const keys = new Set(
        message.widgetKeys.filter((value): value is string => typeof value === 'string'),
      );
      for (const widget of visibleWidgetsRef.current) {
        if (keys.has(widget.key)) void fetchBadge(widget);
      }
    };
    chrome.runtime?.onMessage?.addListener(onMessage);
    return () => chrome.runtime?.onMessage?.removeListener(onMessage);
  }, [fetchBadge]);

  useEffect(() => {
    if (!ready) return;
    const activeKeys = new Set(visibleWidgets.map(widget => widget.key));
    if (openKey && !activeKeys.has(openKey)) {
      setOpenKey(null);
    }
    if (loginActiveKey && !activeKeys.has(loginActiveKey)) {
      setLoginActiveKey(null);
    }
    if (keepOpenKey && !activeKeys.has(keepOpenKey)) {
      setKeepOpenKey(null);
    }
    setWarmKeys(prev => {
      const next = prev.filter(key => activeKeys.has(key));
      return next.length === prev.length ? prev : next;
    });
    setBadgeLoadingMap(prev => {
      const entries = Object.entries(prev).filter(([key]) => activeKeys.has(key));
      return entries.length === Object.keys(prev).length ? prev : Object.fromEntries(entries);
    });
    setMountedMap(prev => {
      const entries = Object.entries(prev).filter(([key]) => activeKeys.has(key));
      return entries.length === Object.keys(prev).length ? prev : Object.fromEntries(entries);
    });
  }, [ready, visibleWidgets, openKey, loginActiveKey, keepOpenKey]);

  useEffect(() => {
    if (!openKey && !overflowOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (holdOpen) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (target.closest('[role="dialog"]')) return;
      setOpenKey(null);
      setOverflowOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || loginActive) return;
      setOpenKey(null);
      setOverflowOpen(false);
      setKeepOpenKey(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openKey, overflowOpen, holdOpen, loginActive]);

  const computePopoverOffset = useCallback(
    (widgetKey: string, width: number) => {
      const wrapper = triggerWrapperRefs.current.get(widgetKey);
      if (!wrapper || typeof window === 'undefined') return undefined;
      const rect = wrapper.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const idealLeft = align === 'start' ? rect.left : rect.right - width;
      const clampedLeft = Math.max(8, Math.min(idealLeft, viewportWidth - width - 8));
      return Math.round(clampedLeft - rect.left);
    },
    [align],
  );

  useLayoutEffect(() => {
    if (!openKey) return;
    const syncOffset = () => {
      const widget = visibleWidgetsRef.current.find(item => item.key === openKey);
      if (!widget) return;
      const defaultWidth = widget.definition.popover.width ?? HEADER_WIDGET_DEFAULT_WIDTH;
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 680;
      const rawWidth = popoverSizes[openKey]?.width ?? defaultWidth;
      const width = Math.min(rawWidth, Math.max(HEADER_WIDGET_MIN_WIDTH, viewportWidth - 16));
      const offset = computePopoverOffset(openKey, width);
      if (offset === undefined) return;
      setPopoverOffsets(prev => (prev[openKey] === offset ? prev : { ...prev, [openKey]: offset }));
    };
    syncOffset();
    window.addEventListener('resize', syncOffset);
    return () => window.removeEventListener('resize', syncOffset);
  }, [openKey, popoverSizes, computePopoverOffset]);

  const ensureWarm = useCallback((widgetKey: string) => {
    setWarmKeys(prev => (prev.includes(widgetKey) ? prev : [...prev, widgetKey]));
  }, []);

  const primaryHoverKeys = useMemo(
    () =>
      JSON.stringify(
        primaryWidgets
          .filter(widget => widget.definition.popover.trigger === 'hover')
          .map(widget => widget.key),
      ),
    [primaryWidgets],
  );

  useEffect(() => {
    if (!ready) return;
    const keys = JSON.parse(primaryHoverKeys) as string[];
    if (!keys.length) return;
    const timer = setTimeout(() => {
      setWarmKeys(prev => {
        const missing = keys.filter(key => !prev.includes(key));
        return missing.length ? [...prev, ...missing] : prev;
      });
    }, HOVER_PREWARM_IDLE_MS);
    return () => clearTimeout(timer);
  }, [ready, primaryHoverKeys]);

  const handleToggleWidget = (widget: SelectedHeaderWidget) => {
    cancelHoverTimers();
    setOverflowOpen(false);
    if (openKey === widget.key) {
      const openedAt = hoverOpenedAtRef.current.get(widget.key);
      if (
        widget.definition.popover.trigger === 'hover' &&
        openedAt !== undefined &&
        Date.now() - openedAt < HOVER_CLICK_GRACE_MS
      ) {
        hoverOpenedAtRef.current.delete(widget.key);
        return;
      }
      hoverOpenedAtRef.current.delete(widget.key);
      suppressHoverUntilLeaveRef.current = widget.key;
      setKeepOpenKey(current => (current === widget.key ? null : current));
      setOpenKey(null);
      return;
    }
    suppressHoverUntilLeaveRef.current = null;
    hoverOpenedAtRef.current.delete(widget.key);
    ensureWarm(widget.key);
    setOpenKey(widget.key);
  };

  const handleWidgetMouseEnter = (widget: SelectedHeaderWidget) => {
    if (
      widget.definition.popover.trigger !== 'hover' ||
      (Boolean(widget.definition.badge) && badgeLoadingMap[widget.key])
    )
      return;
    // Pre-warm the sandboxed popover during the 200ms hover delay so it opens without flashing.
    ensureWarm(widget.key);
    if (hoverCloseTimerRef.current !== null) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (suppressHoverUntilLeaveRef.current === widget.key) return;
    if (openKey === widget.key) return;
    if (hoverOpenTimerRef.current !== null) clearTimeout(hoverOpenTimerRef.current);
    hoverOpenTimerRef.current = setTimeout(() => {
      hoverOpenTimerRef.current = null;
      setOverflowOpen(false);
      hoverOpenedAtRef.current.set(widget.key, Date.now());
      setOpenKey(widget.key);
    }, HOVER_DELAY_MS);
  };

  const handleWidgetMouseLeave = (widget: SelectedHeaderWidget) => {
    if (suppressHoverUntilLeaveRef.current === widget.key) {
      suppressHoverUntilLeaveRef.current = null;
    }
    if (widget.definition.popover.trigger !== 'hover') return;
    if (hoverOpenTimerRef.current !== null) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (holdOpenRef.current) return;
    if (hoverCloseTimerRef.current !== null) clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = setTimeout(() => {
      hoverCloseTimerRef.current = null;
      if (!holdOpenRef.current) {
        hoverOpenedAtRef.current.delete(widget.key);
        setOpenKey(current => (current === widget.key ? null : current));
      }
    }, HOVER_DELAY_MS);
  };

  const handlePopoverMouseEnter = () => {
    if (hoverCloseTimerRef.current !== null) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  };

  const handlePopoverResize = useCallback(
    (widget: SelectedHeaderWidget, next: { width?: number; height?: number }) => {
      const maxHeight = widget.definition.popover.maxHeight ?? HEADER_WIDGET_DEFAULT_HEIGHT;
      const defaultWidth = widget.definition.popover.width ?? HEADER_WIDGET_DEFAULT_WIDTH;
      setPopoverSizes(previous => {
        const current = previous[widget.key];
        const baseWidth = current?.width ?? defaultWidth;
        const baseHeight = current?.height ?? readHeaderWidgetHeightCache(widget.key) ?? 108;
        const clampedWidth =
          next.width !== undefined
            ? Math.min(
                HEADER_WIDGET_MAX_WIDTH,
                Math.max(HEADER_WIDGET_MIN_WIDTH, Math.ceil(next.width)),
              )
            : baseWidth;
        const clampedHeight =
          next.height !== undefined
            ? Math.min(
                Math.min(HEADER_WIDGET_MAX_HEIGHT, maxHeight),
                Math.max(POPOVER_MIN_HEIGHT, Math.ceil(next.height)),
              )
            : baseHeight;
        if (clampedWidth === current?.width && clampedHeight === current?.height) return previous;
        writeHeaderWidgetHeightCache(widget.key, clampedHeight);
        return { ...previous, [widget.key]: { width: clampedWidth, height: clampedHeight } };
      });
    },
    [],
  );

  const handleViewCall = useCallback(
    async (widgetKey: string, method: string, input?: JsonObject) => {
      if (method === 'close') {
        setKeepOpenKey(current => (current === widgetKey ? null : current));
        setOpenKey(current => (current === widgetKey ? null : current));
        return null;
      }
      if (method === 'popover.keepOpen') {
        const active = input?.active === true;
        setKeepOpenKey(current => (active ? widgetKey : current === widgetKey ? null : current));
        return null;
      }
      return null;
    },
    [],
  );

  const iconSize = surface === 'popup' ? 12 : 14;

  // Frame-0 synchronous shell render before IndexedDB/storage resolves: eliminates header layout flash.
  if (!ready) {
    if (!cachedShells.length) return null;
    return (
      <div ref={containerRef} className={clsx('relative flex items-center gap-1', className)}>
        {cachedShells.slice(0, maxVisible).map(shell => {
          const isHover = shell.trigger === 'hover';
          const dotClass = toneDotClass(shell.tone);
          return (
            <span
              key={shell.key}
              aria-hidden="true"
              className={clsx(
                'flex h-6 items-center justify-center gap-1 rounded text-xs select-none',
                shell.hasBadge ? 'px-1.5 py-0.5' : 'p-1',
                shell.hasBadge
                  ? isHover
                    ? 'bg-bg-secondary text-text-secondary @[640px]:w-28'
                    : 'border border-transparent text-text-secondary'
                  : 'text-text-secondary',
              )}
            >
              <span className="relative inline-flex items-center">
                <WidgetIcon icon={shell.icon} svgIcon={shell.svgIcon} size={iconSize} />
                {dotClass && shell.hasBadge && (
                  <span
                    className={clsx(
                      'absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ring-1 ring-toolbar',
                      dotClass,
                    )}
                  />
                )}
              </span>
              {shell.label && (
                <span
                  className={clsx(
                    'min-w-0 truncate',
                    isHover ? 'hidden @[640px]:inline' : 'max-w-28',
                  )}
                >
                  {shell.label}
                </span>
              )}
            </span>
          );
        })}
      </div>
    );
  }

  if (!visibleWidgets.length) return null;

  const renderPopover = (widget: SelectedHeaderWidget) => {
    const isWarm = warmKeys.includes(widget.key);
    const isBadgeLoading = Boolean(badgeLoadingMap[widget.key]);
    const hidePopoverWhileLoading = Boolean(widget.definition.badge) && isBadgeLoading;
    const isLoginActive = loginActiveKey === widget.key;
    const popoverVisible = openKey === widget.key && !hidePopoverWhileLoading;
    const viewActive = openKey === widget.key || isBadgeLoading || isLoginActive;
    if (!isWarm && !viewActive) return null;
    const isHover = widget.definition.popover.trigger === 'hover';
    const isMounted = Boolean(mountedMap[widget.key]);
    const defaultWidth = widget.definition.popover.width ?? HEADER_WIDGET_DEFAULT_WIDTH;
    const maxHeight = widget.definition.popover.maxHeight ?? HEADER_WIDGET_DEFAULT_HEIGHT;
    const cachedHeight = readHeaderWidgetHeightCache(widget.key);
    const size = popoverSizes[widget.key] ?? {
      width: defaultWidth,
      height: Math.min(maxHeight, cachedHeight ?? 108),
    };
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 680;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 560;
    const width = Math.min(size.width, Math.max(HEADER_WIDGET_MIN_WIDTH, viewportWidth - 16));
    const height = Math.min(size.height, Math.max(POPOVER_MIN_HEIGHT, viewportHeight - 52));
    const selectedView: BrowserViewSelection = {
      bundleId: widget.bundleId,
      revision: widget.revision,
      slot: HEADER_WIDGET_POPOVER_SLOT,
      widgetId: widget.definition.id,
      definition: widget.definition.popover,
      html: widget.html,
    };
    const state = badgeStates[widget.key];
    const context: JsonObject = {
      ...(extraContext ?? {}),
      isOpen: viewActive,
      surface,
      pageNavigationSeq,
      widgetId: widget.definition.id,
      badge: {
        ...(state?.label !== undefined ? { label: state.label } : {}),
        ...(state?.tooltip !== undefined ? { tooltip: state.tooltip } : {}),
        ...(state?.tone !== undefined ? { tone: state.tone } : {}),
      },
    };
    const offsetLeft = popoverOffsets[widget.key];
    return (
      <div
        key={`popover:${widget.key}`}
        onMouseEnter={handlePopoverMouseEnter}
        onMouseLeave={() => handleWidgetMouseLeave(widget)}
        style={{
          width,
          ...(offsetLeft !== undefined ? { left: offsetLeft } : {}),
        }}
        className={clsx(
          'absolute top-full z-50',
          offsetLeft === undefined && (align === 'start' ? 'left-0' : 'right-0'),
          isHover ? 'pt-1' : 'pt-2',
          popoverVisible ? 'visible pointer-events-auto' : 'invisible pointer-events-none',
        )}
      >
        <div
          data-testid={popoverVisible ? 'header-widget-popover' : 'header-widget-popover-hidden'}
          data-widget-key={widget.key}
          data-mounted={isMounted ? 'true' : 'false'}
          style={{ height }}
          className="relative w-full overflow-hidden rounded border border-border bg-bg-primary shadow-lg"
        >
          {!isMounted && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-bg-primary text-text-secondary">
              <LoaderCircle size={14} className="animate-spin" />
            </div>
          )}
          <BrowserView
            key={`${widget.bundleId}:${widget.revision}:${widget.definition.id}`}
            selected={selectedView}
            isOpen={viewActive}
            presentation="popover"
            inspectedTabId={inspectedTabId}
            context={context}
            onAccepted={() => {}}
            onRefresh={refreshHeaderWidgets}
            onCall={(method, input) => handleViewCall(widget.key, method, input)}
            onPopoverResize={next => handlePopoverResize(widget, next)}
            onBadgeRefresh={() => fetchBadge(widget)}
            onBadgeSet={patch => {
              if (patch.loading !== undefined) {
                setBadgeLoadingMap(prev =>
                  prev[widget.key] === patch.loading
                    ? prev
                    : { ...prev, [widget.key]: patch.loading! },
                );
                if (patch.loading && isHover && widget.definition.badge) {
                  cancelHoverTimers();
                  setOpenKey(current => (current === widget.key ? null : current));
                }
              }
              if (patch.tone !== undefined) {
                setBadgeStates(prev => ({
                  ...prev,
                  [widget.key]: { ...prev[widget.key], tone: patch.tone },
                }));
              }
            }}
            onLoginActiveChange={active =>
              setLoginActiveKey(current =>
                active ? widget.key : current === widget.key ? null : current,
              )
            }
            onMountedChange={mounted =>
              setMountedMap(prev =>
                prev[widget.key] === mounted ? prev : { ...prev, [widget.key]: mounted },
              )
            }
          />
        </div>
      </div>
    );
  };

  return (
    <div ref={containerRef} className={clsx('relative flex items-center gap-1', className)}>
      {primaryWidgets.map(widget => {
        const state = badgeStates[widget.key];
        const title = state?.tooltip || browserUiText(widget.definition.title, locale);
        const label = resolveLabel(widget);
        const active = openKey === widget.key;
        const dotClass = toneDotClass(state?.tone);
        const isHover = widget.definition.popover.trigger === 'hover';
        const isBadgeLoading = Boolean(badgeLoadingMap[widget.key]);
        const hasBadge = Boolean(widget.definition.badge);
        const hidePopoverWhileLoading = hasBadge && isBadgeLoading;
        const iconToneClass =
          !hasBadge && state?.tone === 'warning'
            ? 'bg-orange-500/20 text-orange-600 hover:bg-orange-500/30 dark:text-orange-400'
            : !hasBadge && state?.tone === 'active'
              ? 'bg-emerald-500/20 text-emerald-600 hover:bg-emerald-500/30 dark:text-emerald-400'
              : !hasBadge && state?.tone === 'error'
                ? 'bg-red-500/15 text-red-600 hover:bg-red-500/25 dark:text-red-400'
                : '';
        return (
          <div
            key={widget.key}
            ref={node => {
              if (node) triggerWrapperRefs.current.set(widget.key, node);
              else triggerWrapperRefs.current.delete(widget.key);
            }}
            className="relative shrink-0"
            onMouseEnter={() => handleWidgetMouseEnter(widget)}
            onMouseLeave={() => handleWidgetMouseLeave(widget)}
          >
            <button
              type="button"
              data-testid="header-widget-trigger"
              data-widget-key={widget.key}
              aria-expanded={active && !hidePopoverWhileLoading}
              aria-haspopup="dialog"
              aria-label={title}
              title={active && !hidePopoverWhileLoading ? undefined : title}
              onClick={() => !hidePopoverWhileLoading && handleToggleWidget(widget)}
              className={clsx(
                'relative flex h-6 items-center justify-center gap-1 rounded transition-colors cursor-pointer select-none text-xs',
                hasBadge ? 'px-1.5 py-0.5' : 'p-1',
                isBadgeLoading
                  ? clsx(
                      hasBadge
                        ? 'bg-bg-secondary text-transparent'
                        : 'bg-orange-500/20 text-orange-600 dark:text-orange-400',
                      isHover && hasBadge && '@[640px]:w-28',
                    )
                  : hasBadge
                    ? isHover
                      ? clsx(
                          '@[640px]:w-28',
                          active
                            ? 'bg-bg-hover text-text-primary'
                            : 'bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                        )
                      : active
                        ? 'border border-border bg-bg-primary text-text-primary shadow-2xs'
                        : 'border border-transparent text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                    : iconToneClass ||
                      (active
                        ? 'bg-bg-hover text-text-primary'
                        : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'),
              )}
            >
              <span className="relative inline-flex items-center">
                {!hasBadge && isBadgeLoading ? (
                  <LoaderCircle size={iconSize} className="animate-spin shrink-0" />
                ) : (
                  <WidgetIcon
                    icon={widget.definition.icon}
                    svgIcon={widget.svgIcon}
                    size={iconSize}
                  />
                )}
                {hasBadge && dotClass && !isBadgeLoading && (
                  <span
                    className={clsx(
                      'absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ring-1',
                      active && !isHover ? 'ring-bg-primary' : 'ring-toolbar',
                      dotClass,
                    )}
                  />
                )}
              </span>
              {label && (
                <span
                  className={clsx(
                    'min-w-0 truncate',
                    isHover ? 'hidden @[640px]:inline' : 'max-w-28',
                  )}
                >
                  {label}
                </span>
              )}
              {hasBadge && isBadgeLoading && (
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <LoaderCircle size={12} className="animate-spin text-blue-500" />
                </span>
              )}
            </button>
            {renderPopover(widget)}
          </div>
        );
      })}

      {overflowWidgets.length > 0 && (
        <div className="relative shrink-0">
          <button
            type="button"
            data-testid="header-widget-overflow-trigger"
            aria-expanded={overflowOpen}
            aria-label={t('headerWidgetsMore')}
            title={t('headerWidgetsMore')}
            onClick={() => {
              setOpenKey(null);
              setOverflowOpen(open => !open);
            }}
            className={clsx(
              'flex h-6 items-center gap-0.5 rounded px-1 transition-colors cursor-pointer text-2xs',
              overflowOpen
                ? 'bg-bg-hover text-text-primary'
                : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
            )}
          >
            <ChevronDown size={12} />
            <span>+{overflowWidgets.length}</span>
          </button>
          {overflowOpen && (
            <div
              role="menu"
              data-testid="header-widget-overflow-menu"
              className="absolute right-0 top-full z-50 mt-1 min-w-44 rounded-lg border border-border bg-bg-primary p-1 shadow-lg"
            >
              {overflowWidgets.map(widget => {
                const label = resolveLabel(widget);
                const title = browserUiText(widget.definition.title, locale);
                return (
                  <button
                    key={widget.key}
                    type="button"
                    role="menuitem"
                    data-testid="header-widget-overflow-item"
                    data-widget-key={widget.key}
                    onClick={() => handleToggleWidget(widget)}
                    className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs text-text-primary hover:bg-bg-hover cursor-pointer"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <WidgetIcon
                        icon={widget.definition.icon}
                        svgIcon={widget.svgIcon}
                        size={13}
                      />
                      <span className="truncate">{title}</span>
                    </span>
                    {label && (
                      <span className="max-w-24 shrink-0 truncate text-2xs text-text-secondary">
                        {label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {overflowWidgets.map(renderPopover)}
        </div>
      )}
    </div>
  );
};
