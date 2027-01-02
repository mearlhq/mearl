import { invokeToolboxCommand, invokeToolboxHostCapability } from './toolboxHostCapabilities';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowLeft,
  Bot,
  LoaderCircle,
  Maximize2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  isToolboxUiComponent,
  type PluginPermission,
  type ToolboxAgentConfig,
  type ToolboxPluginPermissions,
  type ToolboxSkillUpdate,
  type ToolboxToolPage,
} from '@mearl/browser-core';
import { isValidHostedToolUrl } from '../../shared/toolboxCatalog';
import { getCurrentLanguage, t } from '../panel/utils/i18n';
import { useFontSize } from '../../shared/hooks/useFontSize';
import { Modal, ModalContent, ModalHeader } from '../panel/components/modal/Modal';
import { showToast } from '../panel/utils/toast';
import { requestToolbox } from '../popup/toolboxRequest';
import { requestNativeHost } from '../sidepanel/nativeHostRequest';
import type { AgentChatGuide } from '../sidepanel/SidepanelChat';
import { loadToolboxPageBundle, removeCachedToolboxTool } from '../../shared/toolboxPageBundle';
import {
  canUseToolboxPageHtmlDirectly,
  prepareToolboxPageHtml,
} from '../../shared/toolboxUiRuntime';
import {
  applyHostComponentAction,
  createHostComponentState,
  getHostComponent,
  MAX_HOST_COMPONENTS,
  mergeHostComponentProps,
  type HostComponentAction,
  type HostComponentBounds,
  type MountedHostComponentState,
} from './toolboxHostComponents';
import { TOOLBOX_SANDBOX_PERMISSIONS } from './toolboxSandboxPermissions';

const ToolboxHostComponentOverlay = lazy(() => import('./ToolboxHostComponentOverlay'));
const SidepanelChat = lazy(() =>
  import('../sidepanel/SidepanelChat').then(module => ({
    default: module.SidepanelChat,
  })),
);

function AgentPanelFallback() {
  return (
    <div
      role="status"
      aria-label={t('loading')}
      className="flex h-full w-full items-center justify-center text-text-secondary"
    >
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
    </div>
  );
}

const LOADING_INDICATOR_DELAY_MS = 300;
const HOSTED_LOAD_TIMEOUT_MS = 10_000;
const HOSTED_ALLOWED_CAPABILITIES = new Set([
  'host.toast',
  'host.clipboard.read',
  'host.clipboard.writeText',
  'host.clipboard.writeImage',
  'host.link.open',
]);
const HOSTED_ALLOWED_MESSAGE_TYPES = new Set(['ready', 'invoke', 'page-header']);

interface SandboxToolPageProps {
  agent?: ToolboxAgentConfig;
  embedded?: boolean;
  onBack?: () => void;
  onOpenInTab?: () => void;
  headerActions?: ReactNode;
  onQueryChange?: (query: Record<string, string>) => void;
  page: ToolboxToolPage;
  permissions?: ToolboxPluginPermissions;
  initialHtml?: string;
  query?: Record<string, string>;
  skillUpdate?: ToolboxSkillUpdate;
  title: string;
  toolId: string;
}

interface PluginHeaderAction {
  id: string;
  label?: string;
  title?: string;
  icon?: 'refresh' | 'plus';
  variant?: 'icon' | 'primary' | 'secondary';
  disabled?: boolean;
  loading?: boolean;
}

interface PluginPageHeader {
  subtitle?: string;
  actions: PluginHeaderAction[];
}

interface PluginPageHeaderMessage {
  type: 'page-header';
  header?: {
    subtitle?: unknown;
    actions?: unknown;
  };
}

function normalizePageHeader(input: PluginPageHeaderMessage['header']): PluginPageHeader {
  const subtitle =
    typeof input?.subtitle === 'string' && input.subtitle.trim()
      ? input.subtitle.trim().slice(0, 200)
      : undefined;
  const actions: PluginHeaderAction[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(input?.actions)) {
    for (const raw of input.actions.slice(0, 4)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      if (typeof item.id !== 'string' || !item.id.trim()) continue;
      const id = item.id.trim().slice(0, 64);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const icon = item.icon === 'refresh' || item.icon === 'plus' ? item.icon : undefined;
      const variant =
        item.variant === 'primary' || item.variant === 'secondary' || item.variant === 'icon'
          ? item.variant
          : icon && !item.label
            ? 'icon'
            : 'secondary';
      actions.push({
        id,
        label: typeof item.label === 'string' ? item.label.trim().slice(0, 40) : undefined,
        title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : undefined,
        icon,
        variant,
        disabled: Boolean(item.disabled),
        loading: Boolean(item.loading),
      });
    }
  }
  return { subtitle, actions };
}

interface PluginInvokeMessage {
  type: 'invoke';
  requestId: string;
  command: string;
  input?: Record<string, unknown>;
}

interface PageModalRect extends HostComponentBounds {
  radius?: number;
}

interface PluginPageModalMessage {
  type: 'page-modal';
  open: boolean;
  closing?: boolean;
  modalRect?: PageModalRect;
  positions?: { key: string; bounds: AgentPanelBounds }[];
  componentPositions?: { key: string; bounds: HostComponentBounds }[];
}

type AgentPanelLayout = 'drawer' | 'workspace' | 'inline';

interface AgentPanelBounds {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface InlineAgentPanelState {
  key: string;
  cwd: string | null;
  context: string | null;
  bounds: AgentPanelBounds;
}

interface PluginAgentPanelMessage {
  type: 'agent-panel';
  requestId: string;
  visible: boolean;
  layout?: AgentPanelLayout;
  key?: string;
  cwd?: string;
  context?: string;
  bounds?: AgentPanelBounds;
}

interface PluginAgentPanelPositionMessage {
  type: 'agent-panel-position';
  key: string;
  bounds: AgentPanelBounds;
}

interface PluginAgentGuidesMessage {
  type: 'agent-guides';
  requestId: string;
  guides: unknown;
}

interface PluginAgentTaskMessage {
  type: 'agent-task';
  requestId: string;
  prompt: string;
  cwd?: string;
  ephemeral?: boolean;
  layout?: AgentPanelLayout;
  key?: string;
  bounds?: AgentPanelBounds;
}

interface PluginQueryParamMessage {
  type: 'query-param';
  requestId: string;
  name: string;
  value: string | null;
}

interface PluginHostComponentMountMessage {
  type: 'host-component-mount';
  requestId: string;
  kind: unknown;
  key: unknown;
  bounds: unknown;
  props?: unknown;
}

interface PluginHostComponentUpdateMessage {
  type: 'host-component-update';
  requestId: string;
  key: unknown;
  props: unknown;
}

interface PluginHostComponentActionMessage {
  type: 'host-component-action';
  requestId: string;
  key: unknown;
  action: unknown;
}

interface PluginHostComponentPositionMessage {
  type: 'host-component-position';
  key: unknown;
  bounds: unknown;
}

interface PluginHostComponentUnmountMessage {
  type: 'host-component-unmount';
  requestId: string;
  key: unknown;
}

interface PluginHostComponentEventResultMessage {
  type: 'host-component-event-result';
  key: unknown;
  callbackId: unknown;
  ok: unknown;
  result?: unknown;
  error?: unknown;
}

type PluginHostMessage =
  | PluginPageHeaderMessage
  | PluginInvokeMessage
  | PluginPageModalMessage
  | PluginAgentGuidesMessage
  | PluginAgentPanelMessage
  | PluginAgentPanelPositionMessage
  | PluginAgentTaskMessage
  | PluginQueryParamMessage
  | PluginHostComponentMountMessage
  | PluginHostComponentUpdateMessage
  | PluginHostComponentActionMessage
  | PluginHostComponentPositionMessage
  | PluginHostComponentUnmountMessage
  | PluginHostComponentEventResultMessage;

export interface EmbeddedAgentTask {
  id: string;
  prompt: string;
  providerId: 'codex';
  cwd?: string;
  panelKey?: string;
}

export interface EmbeddedAgentTaskResult {
  ok: boolean;
  error?: string;
}

function currentQuery(): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(window.location.search));
}

function currentTheme(): 'dark' | 'light' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function agentGuideText(value: unknown, label: string, maximumLength: number): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > maximumLength) {
    throw new Error(
      `${label} must be a non-empty string no longer than ${maximumLength} characters`,
    );
  }
  return normalized;
}

function normalizeAgentGuides(value: unknown): AgentChatGuide[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 6) {
    throw new Error('Agent guides must contain between 1 and 6 items');
  }
  return value.map((guide, index) => {
    if (!guide || typeof guide !== 'object' || Array.isArray(guide)) {
      throw new Error(`Agent guide ${index} must be an object`);
    }
    const candidate = guide as Record<string, unknown>;
    const icon =
      candidate.icon === undefined
        ? undefined
        : agentGuideText(candidate.icon, 'Agent guide icon', 40);
    if (icon && !/^[a-z][a-z0-9-]*$/.test(icon)) {
      throw new Error('Agent guide icon must use kebab-case');
    }
    return {
      title: agentGuideText(candidate.title, 'Agent guide title', 80),
      description: agentGuideText(candidate.description, 'Agent guide description', 160),
      prompt: agentGuideText(candidate.prompt, 'Agent guide prompt', 4000),
      ...(icon ? { icon } : {}),
    };
  });
}

function isAgentPanelBounds(value: unknown): value is AgentPanelBounds {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const bounds = value as Partial<AgentPanelBounds>;
  return [bounds.top, bounds.left, bounds.width, bounds.height].every(
    part => typeof part === 'number' && Number.isFinite(part),
  );
}

function normalizePageModalRect(value: unknown): PageModalRect | null {
  if (!isAgentPanelBounds(value)) return null;
  if (value.width <= 0 || value.height <= 0) return null;
  const candidate = value as Partial<PageModalRect>;
  const radius =
    typeof candidate.radius === 'number' &&
    Number.isFinite(candidate.radius) &&
    candidate.radius > 0
      ? candidate.radius
      : 0;
  return {
    top: value.top,
    left: value.left,
    width: value.width,
    height: value.height,
    radius,
  };
}

function buildModalCutoutClipPath(
  overlay: HostComponentBounds,
  modal: PageModalRect,
): string | undefined {
  const width = overlay.width;
  const height = overlay.height;
  if (width <= 0 || height <= 0) return undefined;
  const x1 = Math.max(0, Math.min(width, modal.left - overlay.left));
  const y1 = Math.max(0, Math.min(height, modal.top - overlay.top));
  const x2 = Math.max(0, Math.min(width, modal.left + modal.width - overlay.left));
  const y2 = Math.max(0, Math.min(height, modal.top + modal.height - overlay.top));
  const cutW = x2 - x1;
  const cutH = y2 - y1;
  if (cutW <= 0 || cutH <= 0) return undefined;
  const r = Math.max(0, Math.min(modal.radius ?? 0, cutW / 2, cutH / 2));
  const outer = `M 0 0 H ${width} V ${height} H 0 Z`;
  const hole =
    r > 0
      ? `M ${x1 + r} ${y1} H ${x2 - r} A ${r} ${r} 0 0 1 ${x2} ${y1 + r} V ${y2 - r} A ${r} ${r} 0 0 1 ${x2 - r} ${y2} H ${x1 + r} A ${r} ${r} 0 0 1 ${x1} ${y2 - r} V ${y1 + r} A ${r} ${r} 0 0 1 ${x1 + r} ${y1} Z`
      : `M ${x1} ${y1} H ${x2} V ${y2} H ${x1} Z`;
  return `path(evenodd, "${outer} ${hole}")`;
}

function hasAgentPresentation(
  message: {
    layout?: AgentPanelLayout;
    key?: string;
    bounds?: AgentPanelBounds;
  },
  defaultLayout: AgentPanelLayout,
): boolean {
  const layout = message.layout ?? defaultLayout;
  if (layout !== 'inline') {
    return (
      message.bounds === undefined || (layout === 'workspace' && isAgentPanelBounds(message.bounds))
    );
  }
  return (
    typeof message.key === 'string' &&
    Boolean(message.key.trim()) &&
    message.key.length <= 128 &&
    isAgentPanelBounds(message.bounds)
  );
}

function isAgentPanelKey(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 128;
}

function isAgentPanelCwd(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Boolean(value.trim()) &&
    value.length <= 4096 &&
    /^(?:\/|[a-zA-Z]:[\\/])/.test(value.trim())
  );
}

function isAgentPanelContext(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 65_536;
}

function canConsumeWheel(
  target: EventTarget | null,
  boundary: HTMLElement,
  axis: 'x' | 'y',
  delta: number,
): boolean {
  let element = target instanceof Element ? target : null;
  while (element && boundary.contains(element)) {
    if (element instanceof HTMLElement) {
      const style = window.getComputedStyle(element);
      const overflow = axis === 'x' ? style.overflowX : style.overflowY;
      const scrollPosition = axis === 'x' ? element.scrollLeft : element.scrollTop;
      const scrollSize = axis === 'x' ? element.scrollWidth : element.scrollHeight;
      const clientSize = axis === 'x' ? element.clientWidth : element.clientHeight;
      if (/^(auto|scroll|overlay)$/.test(overflow) && scrollSize > clientSize) {
        const maximum = scrollSize - clientSize;
        if ((delta < 0 && scrollPosition > 0) || (delta > 0 && scrollPosition < maximum - 1)) {
          return true;
        }
      }
    }
    element = element.parentElement;
  }
  return false;
}

function wheelDeltaPixels(event: ReactWheelEvent<HTMLElement>): { x: number; y: number } {
  const multiplier =
    event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? event.currentTarget.clientHeight : 1;
  const clamp = (value: number) => Math.max(-2000, Math.min(2000, value * multiplier));
  return { x: clamp(event.deltaX), y: clamp(event.deltaY) };
}

export function SandboxToolPage({
  agent,
  embedded = false,
  onBack,
  onOpenInTab,
  headerActions,
  onQueryChange,
  page,
  permissions,
  initialHtml,
  query,
  skillUpdate,
  title,
  toolId,
}: SandboxToolPageProps) {
  const isHosted = page.type === 'hosted';
  const pageIdentity = page.type === 'hosted' ? page.url : page.hash;
  const pageComponents = page.type === 'sandbox' ? page.components : undefined;
  const pageRef = useRef(page);
  pageRef.current = page;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const portRef = useRef<MessagePort | null>(null);
  const loadingTimerRef = useRef<number | null>(null);
  const hostedTimeoutRef = useRef<number | null>(null);
  const [hostedReady, setHostedReady] = useState(false);
  const [pageHeader, setPageHeader] = useState<PluginPageHeader>({ actions: [] });

  useEffect(() => {
    setPageHeader({ actions: [] });
  }, [toolId, pageIdentity]);
  const agentTaskSequenceRef = useRef(0);
  // Port requests can arrive before React commits the latest panel key.
  const activeAgentPanelKeyRef = useRef<string | null>(null);
  const pendingAgentTaskRequestsRef = useRef(
    new Map<string, { port: MessagePort; requestId: string }>(),
  );
  const hostComponentsRef = useRef<Record<string, MountedHostComponentState>>(
    Object.create(null) as Record<string, MountedHostComponentState>,
  );
  const hostMountSequenceRef = useRef(0);
  const hostCallbackSequenceRef = useRef(0);
  const pendingHostCallbacksRef = useRef(
    new Map<
      string,
      { key: string; resolve: (value: unknown) => void; reject: (error: Error) => void }
    >(),
  );
  const queryRef = useRef(query);
  const onQueryChangeRef = useRef(onQueryChange);
  queryRef.current = query;
  onQueryChangeRef.current = onQueryChange;
  const defaultAgentPanelLayout = agent?.layout ?? 'drawer';
  const configuredWorkspaceAgent = defaultAgentPanelLayout === 'workspace';
  const [html, setHtml] = useState<string | null>(() =>
    page.type === 'sandbox' &&
    initialHtml !== undefined &&
    canUseToolboxPageHtmlDirectly(page.runtime)
      ? initialHtml
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [needsUserScripts, setNeedsUserScripts] = useState(false);
  const [pageRevision, setPageRevision] = useState(0);
  const [toolPermissions, setToolPermissions] = useState<ToolboxPluginPermissions | undefined>(
    permissions,
  );
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [updatingPermission, setUpdatingPermission] = useState<PluginPermission | null>(null);

  const permissionsKey = permissions
    ? `${permissions.requested.join(',')}|${permissions.granted.join(',')}`
    : '';
  useEffect(() => {
    setToolPermissions(permissions);
    setPermissionsOpen(false);
  }, [toolId, permissionsKey]);

  useEffect(() => {
    if (!toolPermissions?.requested.length) return;
    let active = true;
    const syncPermissions = () => {
      void requestToolbox('toolbox_tool_permissions', { id: toolId })
        .then(updated => {
          if (active) setToolPermissions(updated);
        })
        .catch(() => {});
    };
    window.addEventListener('focus', syncPermissions);
    return () => {
      active = false;
      window.removeEventListener('focus', syncPermissions);
    };
  }, [toolId, toolPermissions?.requested.length]);

  const togglePermission = async (permission: PluginPermission) => {
    if (!toolPermissions || updatingPermission) return;
    setUpdatingPermission(permission);
    const has = toolPermissions.granted.includes(permission);
    const nextGranted = has
      ? toolPermissions.granted.filter(item => item !== permission)
      : [...toolPermissions.granted, permission];
    try {
      const updated = await requestToolbox('toolbox_tool_permissions', {
        id: toolId,
        granted: nextGranted,
      });
      setToolPermissions(updated);
      showToast(t('toolboxPermissionUpdated'), 'success');
    } catch (permissionError) {
      showToast(
        permissionError instanceof Error ? permissionError.message : String(permissionError),
        'error',
      );
    } finally {
      setUpdatingPermission(null);
    }
  };
  const [showLoading, setShowLoading] = useState(false);
  const [agentPanelVisible, setAgentPanelVisible] = useState(false);
  const [pageModalOpen, setPageModalOpen] = useState(false);
  const [pageModalClosing, setPageModalClosing] = useState(false);
  const [pageModalRect, setPageModalRect] = useState<PageModalRect | null>(null);
  const [pageModalScrimVisible, setPageModalScrimVisible] = useState(false);

  useEffect(() => {
    if (pageModalOpen && pageModalRect && !pageModalClosing) {
      let enterFrame: number | undefined;
      const renderFrame = requestAnimationFrame(() => {
        enterFrame = requestAnimationFrame(() => setPageModalScrimVisible(true));
      });
      return () => {
        cancelAnimationFrame(renderFrame);
        if (enterFrame !== undefined) cancelAnimationFrame(enterFrame);
      };
    }
    setPageModalScrimVisible(false);
  }, [pageModalOpen, pageModalRect, pageModalClosing]);
  const [agentPanelMounted, setAgentPanelMounted] = useState(false);
  const [agentPanelLayout, setAgentPanelLayout] =
    useState<AgentPanelLayout>(defaultAgentPanelLayout);
  const [agentPanelKey, setAgentPanelKey] = useState<string | null>(null);
  const [agentPanelCwd, setAgentPanelCwd] = useState<string | null>(null);
  const [agentPanelContext, setAgentPanelContext] = useState<string | null>(null);
  const [workspaceAgentAnchor, setWorkspaceAgentAnchor] = useState<{
    key: string;
    bounds: AgentPanelBounds;
  } | null>(null);
  const [inlineAgentPanels, setInlineAgentPanels] = useState<Record<string, InlineAgentPanelState>>(
    {},
  );
  const [hostComponents, setHostComponents] = useState<Record<string, MountedHostComponentState>>(
    () => Object.create(null) as Record<string, MountedHostComponentState>,
  );
  const [agentGuides, setAgentGuides] = useState<AgentChatGuide[] | undefined>();
  const [agentTasks, setAgentTasks] = useState<EmbeddedAgentTask[]>([]);
  const [windowId, setWindowId] = useState<number | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(currentTheme);
  const { currentSize: rootFontSize } = useFontSize();
  const fontSize = `${rootFontSize}px`;
  const locale = getCurrentLanguage();
  const [skillUpdateState, setSkillUpdateState] = useState<
    'none' | 'available' | 'updating' | 'updated' | 'refreshing'
  >('none');

  useEffect(() => {
    if (!skillUpdate) {
      setSkillUpdateState('none');
      return;
    }
    let active = true;
    setSkillUpdateState('none');
    void requestNativeHost('agent_skills_check_updates', { providerId: 'codex' })
      .then(result => {
        if (
          active &&
          result.updates.some(
            update => update.name === skillUpdate.name && update.scope === skillUpdate.scope,
          )
        ) {
          setSkillUpdateState('available');
        }
      })
      .catch(() => {
        // 更新检查不影响工具页面的正常使用。
      });
    return () => {
      active = false;
    };
  }, [skillUpdate?.name, skillUpdate?.scope]);

  const refreshUpdatedSkill = async () => {
    if (skillUpdateState !== 'updated') return;
    setSkillUpdateState('refreshing');
    try {
      await removeCachedToolboxTool(toolId);
      window.location.reload();
    } catch (refreshError) {
      setSkillUpdateState('updated');
      showToast(
        t(
          'toolboxRefreshFailed',
          refreshError instanceof Error ? refreshError.message : String(refreshError),
        ),
        'error',
      );
    }
  };

  const updateSkill = async () => {
    if (!skillUpdate || skillUpdateState !== 'available') return;
    setSkillUpdateState('updating');
    try {
      await requestNativeHost('agent_skills_update', {
        providerId: 'codex',
        name: skillUpdate.name,
        scope: skillUpdate.scope,
      });
      setSkillUpdateState('updated');
      showToast(t('toolboxSkillRefreshToApply'), 'success');
    } catch (updateError) {
      setSkillUpdateState('available');
      showToast(
        t(
          'toolboxSkillUpdateFailed',
          updateError instanceof Error ? updateError.message : String(updateError),
        ),
        'error',
      );
    }
  };

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setTheme(mediaQuery.matches ? 'dark' : 'light');
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    portRef.current?.postMessage({ type: 'context', context: { theme, locale, title, fontSize } });
  }, [theme, locale, title, fontSize]);

  useEffect(() => {
    let active = true;
    const loadCurrentWindow = async () => {
      try {
        const currentWindow = await chrome.windows.getCurrent();
        if (active) setWindowId(typeof currentWindow.id === 'number' ? currentWindow.id : null);
      } catch {
        if (active) setWindowId(null);
      }
    };
    void loadCurrentWindow();
    return () => {
      active = false;
    };
  }, []);

  const rejectPendingHostCallbacks = useCallback((reason: string, filterKey?: string) => {
    for (const [callbackId, pending] of pendingHostCallbacksRef.current.entries()) {
      if (filterKey !== undefined && pending.key !== filterKey) continue;
      pendingHostCallbacksRef.current.delete(callbackId);
      pending.reject(Object.assign(new Error(reason), { cancelled: true }));
    }
  }, []);

  const updateHostComponents = useCallback(
    (
      updater: (
        current: Record<string, MountedHostComponentState>,
      ) => Record<string, MountedHostComponentState>,
    ) => {
      const next = updater(hostComponentsRef.current);
      if (next === hostComponentsRef.current) return;
      hostComponentsRef.current = next;
      setHostComponents(next);
    },
    [],
  );

  const emitHostComponentEvent = useCallback((key: string, event: Record<string, unknown>) => {
    portRef.current?.postMessage({
      type: 'host-component-event',
      key,
      event,
    });
  }, []);

  const invokeHostComponentCallback = useCallback(
    (key: string, event: Record<string, unknown>): Promise<unknown> => {
      const port = portRef.current;
      if (!port) {
        return Promise.reject(
          Object.assign(new Error('Toolbox page is disconnected'), { cancelled: true }),
        );
      }
      const callbackId = String(++hostCallbackSequenceRef.current);
      return new Promise((resolve, reject) => {
        pendingHostCallbacksRef.current.set(callbackId, { key, resolve, reject });
        try {
          port.postMessage({
            type: 'host-component-event',
            key,
            callbackId,
            event,
          });
        } catch (postError) {
          pendingHostCallbacksRef.current.delete(callbackId);
          reject(postError instanceof Error ? postError : new Error(String(postError)));
        }
      });
    },
    [],
  );

  const clearHostComponentRequests = useCallback(
    (key: string) => {
      updateHostComponents(current => {
        const existing = getHostComponent(current, key);
        if (!existing || existing.kind !== 'request-inspector') return current;
        const { next } = applyHostComponentAction(existing, { type: 'clearRequests' });
        const copy = Object.assign(
          Object.create(null) as Record<string, MountedHostComponentState>,
          current,
        );
        copy[key] = next;
        return copy;
      });
    },
    [updateHostComponents],
  );

  const updateHostComponentCode = useCallback(
    (key: string, code: string) => {
      updateHostComponents(current => {
        const existing = getHostComponent(current, key);
        if (!existing || existing.kind !== 'code-editor') return current;
        const { next } = applyHostComponentAction(existing, { type: 'setCode', code });
        const copy = Object.assign(
          Object.create(null) as Record<string, MountedHostComponentState>,
          current,
        );
        copy[key] = next;
        return copy;
      });
    },
    [updateHostComponents],
  );

  useLayoutEffect(() => {
    let active = true;
    setNeedsUserScripts(false);
    setAgentPanelVisible(false);
    setAgentPanelMounted(false);
    setPageModalOpen(false);
    setPageModalRect(null);
    setAgentPanelLayout(defaultAgentPanelLayout);
    setAgentPanelKey(null);
    activeAgentPanelKeyRef.current = null;
    setAgentPanelCwd(null);
    setAgentPanelContext(null);
    setWorkspaceAgentAnchor(null);
    setInlineAgentPanels({});
    rejectPendingHostCallbacks('Toolbox page reset');
    const emptyHostComponents = Object.create(null) as Record<string, MountedHostComponentState>;
    hostComponentsRef.current = emptyHostComponents;
    setHostComponents(emptyHostComponents);
    setAgentGuides(undefined);
    setAgentTasks([]);
    const currentPage = pageRef.current;
    if (loadingTimerRef.current !== null) {
      window.clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
    if (hostedTimeoutRef.current !== null) {
      window.clearTimeout(hostedTimeoutRef.current);
      hostedTimeoutRef.current = null;
    }
    setError(null);
    setHostedReady(false);
    if (currentPage.type === 'hosted') {
      setHtml(null);
      if (!isValidHostedToolUrl(currentPage.url)) {
        setError(t('toolboxHostedLoadFailed'));
        setShowLoading(false);
      } else {
        loadingTimerRef.current = window.setTimeout(
          () => setShowLoading(true),
          LOADING_INDICATOR_DELAY_MS,
        );
        hostedTimeoutRef.current = window.setTimeout(() => {
          if (active) {
            setShowLoading(false);
            setError(t('toolboxHostedLoadFailed'));
          }
        }, HOSTED_LOAD_TIMEOUT_MS);
      }
    } else if (initialHtml !== undefined && canUseToolboxPageHtmlDirectly(currentPage.runtime)) {
      setHtml(initialHtml);
      setShowLoading(false);
    } else {
      loadingTimerRef.current = window.setTimeout(
        () => setShowLoading(true),
        LOADING_INDICATOR_DELAY_MS,
      );
      const load = async () => {
        try {
          const content = initialHtml ?? (await loadToolboxPageBundle(toolId, currentPage));
          const preparedContent = await prepareToolboxPageHtml(content, currentPage.runtime);
          if (active) setHtml(preparedContent);
        } catch (loadError) {
          if (active) setError(loadError instanceof Error ? loadError.message : String(loadError));
        } finally {
          if (loadingTimerRef.current !== null) {
            window.clearTimeout(loadingTimerRef.current);
            loadingTimerRef.current = null;
          }
          if (active) setShowLoading(false);
        }
      };
      void load();
    }
    return () => {
      active = false;
      if (loadingTimerRef.current !== null) {
        window.clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      if (hostedTimeoutRef.current !== null) {
        window.clearTimeout(hostedTimeoutRef.current);
        hostedTimeoutRef.current = null;
      }
      rejectPendingHostCallbacks('Toolbox page closed');
      hostComponentsRef.current = Object.create(null) as Record<string, MountedHostComponentState>;
      portRef.current?.close();
      portRef.current = null;
    };
  }, [
    defaultAgentPanelLayout,
    initialHtml,
    page.type,
    pageIdentity,
    pageRevision,
    rejectPendingHostCallbacks,
    toolId,
  ]);

  useEffect(() => {
    if (!agentPanelVisible || agentPanelLayout !== 'drawer') return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setAgentPanelVisible(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [agentPanelLayout, agentPanelVisible]);

  const handleAnchoredOverlayWheel = useCallback(
    (
      messageType: 'agent-panel-wheel' | 'host-component-wheel',
      key: string,
      event: ReactWheelEvent<HTMLElement>,
    ) => {
      if (event.ctrlKey) return;
      const delta = wheelDeltaPixels(event);
      const axis = Math.abs(delta.y) >= Math.abs(delta.x) ? 'y' : 'x';
      const dominantDelta = axis === 'y' ? delta.y : delta.x;
      if (
        !dominantDelta ||
        canConsumeWheel(event.target, event.currentTarget, axis, dominantDelta)
      ) {
        return;
      }
      event.preventDefault();
      portRef.current?.postMessage({
        type: messageType,
        key,
        deltaX: axis === 'x' ? dominantDelta : 0,
        deltaY: axis === 'y' ? dominantDelta : 0,
      });
    },
    [],
  );

  const loadPage = useCallback(() => {
    if (isHosted) return;
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow || !html) return;
    frameWindow.postMessage({ type: 'mearl-plugin-load', html }, '*');
  }, [html, isHosted]);

  // The sandbox host and HTML load in parallel; either may become ready first.
  useLayoutEffect(() => {
    loadPage();
  }, [loadPage, pageRevision]);

  const settleAgentTask = useCallback((taskId: string, result: EmbeddedAgentTaskResult) => {
    const request = pendingAgentTaskRequestsRef.current.get(taskId);
    if (!request) return;
    pendingAgentTaskRequestsRef.current.delete(taskId);
    setAgentTasks(current => current.filter(task => task.id !== taskId));
    request.port.postMessage({
      type: 'result',
      requestId: request.requestId,
      ok: result.ok,
      ...(result.ok ? { result: null } : { error: result.error || 'Agent task was not submitted' }),
    });
  }, []);

  const connect = useCallback(() => {
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow) return;
    portRef.current?.close();
    const channel = new MessageChannel();
    const postReply = (reply: Record<string, unknown>) => {
      if (portRef.current !== channel.port1) return;
      if (
        reply.type === 'result' &&
        reply.ok === false &&
        typeof reply.error === 'string' &&
        reply.error.includes('USER_SCRIPTS_DISABLED:')
      ) {
        setNeedsUserScripts(true);
        reply.handledByHost = true;
      }
      channel.port1.postMessage(reply);
    };
    portRef.current = channel.port1;
    rejectPendingHostCallbacks('Toolbox page reconnected');
    const emptyHostComponents = Object.create(null) as Record<string, MountedHostComponentState>;
    hostComponentsRef.current = emptyHostComponents;
    setHostComponents(emptyHostComponents);
    setPageModalOpen(false);
    setPageModalClosing(false);
    setPageModalRect(null);
    channel.port1.onmessage = event => {
      const message = event.data as Partial<PluginHostMessage> | undefined;
      if (isHosted) {
        const messageType = typeof message?.type === 'string' ? message.type : '';
        if (!HOSTED_ALLOWED_MESSAGE_TYPES.has(messageType)) {
          const requestId =
            message && 'requestId' in message && typeof message.requestId === 'string'
              ? message.requestId
              : null;
          if (requestId) {
            postReply({
              type: 'result',
              requestId,
              ok: false,
              error: t('toolboxHostedCommandUnsupported'),
            });
          }
          return;
        }
      }
      if (message?.type === 'page-modal' && typeof message.open === 'boolean') {
        const open = message.open;
        const closing = open && message.closing === true;
        const modalRect = open ? normalizePageModalRect(message.modalRect) : null;
        const positions = Array.isArray(message.positions)
          ? message.positions.filter(
              position =>
                position && isAgentPanelKey(position.key) && isAgentPanelBounds(position.bounds),
            )
          : [];
        const componentPositions = Array.isArray(message.componentPositions)
          ? message.componentPositions.filter(
              position =>
                position && isAgentPanelKey(position.key) && isAgentPanelBounds(position.bounds),
            )
          : [];
        // Visibility and restored anchor bounds must reach the DOM in the same commit.
        flushSync(() => {
          if (!open && positions.length) {
            setWorkspaceAgentAnchor(current => {
              const position = positions.find(item => item.key === current?.key);
              return current && position ? { ...current, bounds: position.bounds } : current;
            });
            setInlineAgentPanels(current => {
              const next = { ...current };
              for (const position of positions) {
                const panel = next[position.key];
                if (panel) next[position.key] = { ...panel, bounds: position.bounds };
              }
              return next;
            });
          }
          if (!open && componentPositions.length) {
            updateHostComponents(current => {
              let changed = false;
              const next = Object.assign(
                Object.create(null) as Record<string, MountedHostComponentState>,
                current,
              );
              for (const position of componentPositions) {
                const key = position.key.trim();
                const component = getHostComponent(next, key);
                if (component) {
                  next[key] = { ...component, bounds: position.bounds };
                  changed = true;
                }
              }
              return changed ? next : current;
            });
          }
          setPageModalRect(modalRect);
          setPageModalClosing(closing);
          setPageModalOpen(open);
        });
        return;
      }
      if (
        message?.type === 'host-component-position' &&
        isAgentPanelKey(message.key) &&
        isAgentPanelBounds(message.bounds)
      ) {
        const key = message.key.trim();
        const bounds = message.bounds;
        updateHostComponents(current => {
          const component = getHostComponent(current, key);
          if (!component) return current;
          const next = Object.assign(
            Object.create(null) as Record<string, MountedHostComponentState>,
            current,
          );
          next[key] = { ...component, bounds };
          return next;
        });
        return;
      }
      if (
        message?.type === 'host-component-event-result' &&
        typeof message.callbackId === 'string'
      ) {
        const pending = pendingHostCallbacksRef.current.get(message.callbackId);
        if (!pending) return;
        pendingHostCallbacksRef.current.delete(message.callbackId);
        if (message.ok === true) {
          pending.resolve(message.result);
        } else {
          pending.reject(
            new Error(
              typeof message.error === 'string' && message.error
                ? message.error
                : 'Host component callback failed',
            ),
          );
        }
        return;
      }
      if (message?.type === 'host-component-mount' && typeof message.requestId === 'string') {
        const allowedComponents = pageComponents ?? [];
        if (!isToolboxUiComponent(message.kind) || !allowedComponents.includes(message.kind)) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: `Host component "${String(message.kind)}" is not enabled for this tool`,
          });
          return;
        }
        if (!isAgentPanelKey(message.key) || !isAgentPanelBounds(message.bounds)) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component mount requires a valid key and bounds',
          });
          return;
        }
        const key = message.key.trim();
        if (
          !getHostComponent(hostComponentsRef.current, key) &&
          Object.keys(hostComponentsRef.current).length >= MAX_HOST_COMPONENTS
        ) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: `At most ${MAX_HOST_COMPONENTS} host components can be mounted at once`,
          });
          return;
        }
        if (
          message.props !== undefined &&
          (!message.props || typeof message.props !== 'object' || Array.isArray(message.props))
        ) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component props must be an object',
          });
          return;
        }
        try {
          const nextComponent = createHostComponentState(
            key,
            ++hostMountSequenceRef.current,
            message.kind,
            message.bounds,
            message.props as Record<string, unknown> | undefined,
          );
          rejectPendingHostCallbacks(`Host component "${key}" remounted`, key);
          updateHostComponents(current => {
            const next = Object.assign(
              Object.create(null) as Record<string, MountedHostComponentState>,
              current,
            );
            next[key] = nextComponent;
            return next;
          });
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result: { key },
          });
        } catch (mountError) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: mountError instanceof Error ? mountError.message : String(mountError),
          });
        }
        return;
      }
      if (message?.type === 'host-component-update' && typeof message.requestId === 'string') {
        if (!isAgentPanelKey(message.key)) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component key is invalid',
          });
          return;
        }
        const key = message.key.trim();
        const existing = getHostComponent(hostComponentsRef.current, key);
        if (!existing) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: `Host component "${key}" is not mounted`,
          });
          return;
        }
        try {
          const updated = mergeHostComponentProps(
            existing,
            message.props as Record<string, unknown>,
          );
          updateHostComponents(current => {
            const next = Object.assign(
              Object.create(null) as Record<string, MountedHostComponentState>,
              current,
            );
            next[key] = updated;
            return next;
          });
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result: null,
          });
        } catch (updateError) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: updateError instanceof Error ? updateError.message : String(updateError),
          });
        }
        return;
      }
      if (message?.type === 'host-component-action' && typeof message.requestId === 'string') {
        if (!isAgentPanelKey(message.key)) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component key is invalid',
          });
          return;
        }
        const key = message.key.trim();
        const existing = getHostComponent(hostComponentsRef.current, key);
        if (!existing) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: `Host component "${key}" is not mounted`,
          });
          return;
        }
        const action = message.action;
        if (
          !action ||
          typeof action !== 'object' ||
          Array.isArray(action) ||
          typeof (action as Partial<HostComponentAction>).type !== 'string'
        ) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component action must be an object with a string type',
          });
          return;
        }
        try {
          const { next, result } = applyHostComponentAction(
            existing,
            action as HostComponentAction,
          );
          updateHostComponents(current => {
            const copy = Object.assign(
              Object.create(null) as Record<string, MountedHostComponentState>,
              current,
            );
            copy[key] = next;
            return copy;
          });
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result,
          });
        } catch (actionError) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: actionError instanceof Error ? actionError.message : String(actionError),
          });
        }
        return;
      }
      if (message?.type === 'host-component-unmount' && typeof message.requestId === 'string') {
        if (!isAgentPanelKey(message.key)) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Host component key is invalid',
          });
          return;
        }
        const key = message.key.trim();
        rejectPendingHostCallbacks(`Host component "${key}" unmounted`, key);
        updateHostComponents(current => {
          if (!getHostComponent(current, key)) return current;
          const next = Object.assign(
            Object.create(null) as Record<string, MountedHostComponentState>,
            current,
          );
          delete next[key];
          return next;
        });
        postReply({
          type: 'result',
          requestId: message.requestId,
          ok: true,
          result: null,
        });
        return;
      }
      if (
        message?.type === 'agent-panel-position' &&
        isAgentPanelKey(message.key) &&
        isAgentPanelBounds(message.bounds)
      ) {
        setWorkspaceAgentAnchor(current =>
          current && current.key === message.key
            ? { ...current, bounds: message.bounds! }
            : current,
        );
        setInlineAgentPanels(current => {
          const panel = current[message.key!];
          return panel
            ? { ...current, [message.key!]: { ...panel, bounds: message.bounds! } }
            : current;
        });
        return;
      }
      if (
        message?.type === 'query-param' &&
        typeof message.requestId === 'string' &&
        typeof message.name === 'string' &&
        /^[a-z][a-z0-9-]{0,63}$/.test(message.name) &&
        (message.value === null ||
          (typeof message.value === 'string' && message.value.length <= 512))
      ) {
        let nextQuery: Record<string, string>;
        if (queryRef.current !== undefined) {
          nextQuery = { ...queryRef.current };
          if (message.value === null) delete nextQuery[message.name];
          else nextQuery[message.name] = message.value;
          queryRef.current = nextQuery;
          onQueryChangeRef.current?.(nextQuery);
        } else {
          const url = new URL(window.location.href);
          if (message.value === null) url.searchParams.delete(message.name);
          else url.searchParams.set(message.name, message.value);
          window.history.replaceState(window.history.state, '', url);
          nextQuery = currentQuery();
        }
        postReply({
          type: 'result',
          requestId: message.requestId,
          ok: true,
          result: nextQuery,
        });
        return;
      }
      if (message?.type === 'agent-guides' && typeof message.requestId === 'string') {
        if (!agent) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Agent panel is not enabled for this tool',
          });
          return;
        }
        try {
          setAgentGuides(normalizeAgentGuides(message.guides));
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result: null,
          });
        } catch (guideError) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: guideError instanceof Error ? guideError.message : String(guideError),
          });
        }
        return;
      }
      if (
        message?.type === 'agent-panel' &&
        typeof message.requestId === 'string' &&
        typeof message.visible === 'boolean' &&
        (message.layout === undefined ||
          message.layout === 'drawer' ||
          message.layout === 'workspace' ||
          message.layout === 'inline') &&
        (message.key === undefined || isAgentPanelKey(message.key)) &&
        (message.cwd === undefined || isAgentPanelCwd(message.cwd)) &&
        (message.context === undefined || isAgentPanelContext(message.context)) &&
        (!message.visible || hasAgentPresentation(message, defaultAgentPanelLayout))
      ) {
        if (!agent) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Agent panel is not enabled for this tool',
          });
          return;
        }
        if (message.visible) {
          const layout = message.layout ?? defaultAgentPanelLayout;
          const panelKey = typeof message.key === 'string' ? message.key.trim() : null;
          setWorkspaceAgentAnchor(
            layout === 'workspace' && message.bounds
              ? { key: panelKey ?? 'toolbox-workspace', bounds: message.bounds }
              : null,
          );
          if (layout === 'inline') {
            const key = panelKey!;
            setAgentPanelVisible(false);
            setInlineAgentPanels(current => ({
              ...current,
              [key]: {
                key,
                cwd: typeof message.cwd === 'string' ? message.cwd.trim() : null,
                context: typeof message.context === 'string' ? message.context.trim() : null,
                bounds: message.bounds!,
              },
            }));
          } else {
            setInlineAgentPanels({});
            setAgentPanelLayout(layout);
            setAgentPanelKey(panelKey);
            activeAgentPanelKeyRef.current = panelKey;
            setAgentPanelCwd(typeof message.cwd === 'string' ? message.cwd.trim() : null);
            setAgentPanelContext(
              typeof message.context === 'string' ? message.context.trim() : null,
            );
            setAgentPanelMounted(true);
            setAgentPanelVisible(true);
          }
        } else if (typeof message.key === 'string') {
          const key = message.key.trim();
          if (activeAgentPanelKeyRef.current === key) {
            setAgentPanelVisible(false);
            setWorkspaceAgentAnchor(null);
          }
          setInlineAgentPanels(current => {
            if (!current[key]) return current;
            const next = { ...current };
            delete next[key];
            return next;
          });
        } else {
          setInlineAgentPanels({});
          setAgentPanelVisible(false);
          setWorkspaceAgentAnchor(null);
        }
        window.setTimeout(() => {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result: null,
          });
        });
        return;
      }
      if (
        message?.type === 'agent-task' &&
        typeof message.requestId === 'string' &&
        message.ephemeral === true
      ) {
        postReply({
          type: 'result',
          requestId: message.requestId,
          ok: false,
          error: t('agentChatTemporaryUnsupported'),
        });
        return;
      }
      if (
        message?.type === 'agent-task' &&
        typeof message.requestId === 'string' &&
        typeof message.prompt === 'string' &&
        Boolean(message.prompt.trim()) &&
        message.prompt.length <= 16000 &&
        (message.cwd === undefined ||
          (typeof message.cwd === 'string' &&
            Boolean(message.cwd.trim()) &&
            message.cwd.length <= 4096 &&
            /^(?:\/|[a-zA-Z]:[\\/])/.test(message.cwd.trim()))) &&
        (message.ephemeral === undefined || message.ephemeral === false) &&
        (message.layout === undefined ||
          message.layout === 'drawer' ||
          message.layout === 'workspace' ||
          message.layout === 'inline') &&
        (message.key === undefined || isAgentPanelKey(message.key)) &&
        hasAgentPresentation(message, defaultAgentPanelLayout)
      ) {
        if (!agent) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: 'Agent panel is not enabled for this tool',
          });
          return;
        }
        const layout = message.layout ?? defaultAgentPanelLayout;
        const panelKey = typeof message.key === 'string' ? message.key.trim() : null;
        setWorkspaceAgentAnchor(
          layout === 'workspace' && message.bounds
            ? { key: panelKey ?? 'toolbox-workspace', bounds: message.bounds }
            : null,
        );
        if (layout === 'inline') {
          const key = panelKey!;
          setAgentPanelVisible(false);
          setInlineAgentPanels(current => ({
            ...current,
            [key]: {
              key,
              cwd: typeof message.cwd === 'string' ? message.cwd.trim() : null,
              context: null,
              bounds: message.bounds!,
            },
          }));
        } else {
          setInlineAgentPanels({});
          setAgentPanelLayout(layout);
          setAgentPanelKey(panelKey);
          activeAgentPanelKeyRef.current = panelKey;
          setAgentPanelCwd(typeof message.cwd === 'string' ? message.cwd.trim() : null);
          setAgentPanelContext(null);
          setAgentPanelMounted(true);
          setAgentPanelVisible(true);
        }
        agentTaskSequenceRef.current += 1;
        const task: EmbeddedAgentTask = {
          id: `${agentTaskSequenceRef.current}:${message.requestId}`,
          prompt: message.prompt.trim(),
          providerId: 'codex',
          ...(message.cwd ? { cwd: message.cwd.trim() } : {}),
          ...(panelKey ? { panelKey } : {}),
        };
        pendingAgentTaskRequestsRef.current.set(task.id, {
          port: channel.port1,
          requestId: message.requestId,
        });
        setAgentTasks(current => [...current, task]);
        return;
      }
      if (message?.type === 'page-header') {
        setPageHeader(normalizePageHeader(message.header));
        return;
      }
      if (
        message?.type !== 'invoke' ||
        typeof message.requestId !== 'string' ||
        typeof message.command !== 'string'
      ) {
        return;
      }
      void (async () => {
        try {
          if (!message.input || typeof message.input !== 'object' || Array.isArray(message.input)) {
            if (message.input !== undefined) throw new Error('Plugin input must be an object');
          }
          if (isHosted) {
            if (!HOSTED_ALLOWED_CAPABILITIES.has(message.command!)) {
              throw new Error(t('toolboxHostedCommandUnsupported'));
            }
            const result = await invokeToolboxHostCapability(
              toolId,
              message.command!,
              message.input ?? {},
            );
            postReply({ type: 'result', requestId: message.requestId, ok: true, result });
            return;
          }
          if (message.command!.startsWith('host.')) {
            const result = await invokeToolboxHostCapability(
              toolId,
              message.command!,
              message.input ?? {},
            );
            postReply({ type: 'result', requestId: message.requestId, ok: true, result });
            return;
          }
          const result = await invokeToolboxCommand(toolId, message.command!, message.input ?? {});
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: true,
            result,
          });
        } catch (invokeError) {
          postReply({
            type: 'result',
            requestId: message.requestId,
            ok: false,
            error: invokeError instanceof Error ? invokeError.message : String(invokeError),
          });
        }
      })();
    };
    channel.port1.start();
    frameWindow.postMessage(
      {
        type: 'mearl-plugin-connect',
        context: {
          locale: getCurrentLanguage(),
          theme,
          title,
          fontSize,
          query: queryRef.current ?? currentQuery(),
        },
      },
      '*',
      [channel.port2],
    );
  }, [
    agent,
    defaultAgentPanelLayout,
    fontSize,
    isHosted,
    pageComponents,
    rejectPendingHostCallbacks,
    theme,
    title,
    toolId,
    updateHostComponents,
  ]);

  useLayoutEffect(() => {
    const handlePageReady = (event: MessageEvent) => {
      if (event.source && event.source !== iframeRef.current?.contentWindow) return;
      if (isHosted && event.origin && event.origin !== 'null') return;
      if (!isHosted && event.data?.type === 'mearl-plugin-host-ready') loadPage();
      if (event.data?.type === 'mearl-plugin-ready') {
        if (isHosted) {
          if (loadingTimerRef.current !== null) {
            window.clearTimeout(loadingTimerRef.current);
            loadingTimerRef.current = null;
          }
          if (hostedTimeoutRef.current !== null) {
            window.clearTimeout(hostedTimeoutRef.current);
            hostedTimeoutRef.current = null;
          }
          setShowLoading(false);
          setHostedReady(true);
        }
        connect();
      }
    };
    window.addEventListener('message', handlePageReady);
    return () => window.removeEventListener('message', handlePageReady);
  }, [connect, isHosted, loadPage]);

  return (
    <div
      className={`flex flex-col overflow-hidden bg-bg-primary text-text-primary ${embedded ? 'h-full w-full' : 'h-screen w-screen'}`}
    >
      {agent ||
      onBack ||
      onOpenInTab ||
      headerActions ||
      skillUpdate ||
      pageHeader.subtitle ||
      pageHeader.actions.length > 0 ? (
        <header className="flex shrink-0 items-center justify-between border-b border-border bg-toolbar px-2 py-1.5 text-text-primary">
          <div className="flex min-h-5.5 min-w-0 flex-1 items-center gap-1">
            {onBack ? (
              <button
                type="button"
                onClick={() => onBack()}
                className="cursor-pointer self-center rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                title={t('toolboxBack')}
                aria-label={t('toolboxBack')}
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <strong className="shrink-0 text-xs font-medium">{title}</strong>
              {pageHeader.subtitle ? (
                <span className="min-w-0 truncate text-3xs text-text-secondary">
                  {pageHeader.subtitle}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 text-2xs">
            {pageHeader.actions.map(action => (
              <button
                key={action.id}
                type="button"
                disabled={action.disabled}
                onClick={() =>
                  portRef.current?.postMessage({ type: 'header-action', id: action.id })
                }
                title={action.title ?? action.label}
                aria-label={action.title ?? action.label ?? action.id}
                className={
                  action.variant === 'primary'
                    ? 'flex cursor-pointer items-center gap-1 rounded bg-blue-600 px-1.5 py-0.5 text-2xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50'
                    : action.variant === 'secondary'
                      ? 'flex cursor-pointer items-center gap-1 rounded border border-border bg-bg-primary px-1.5 py-0.5 text-2xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50'
                      : 'cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-wait disabled:opacity-50'
                }
              >
                {action.icon === 'refresh' ? (
                  <RefreshCw
                    className={`h-3.5 w-3.5${action.loading ? ' animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                ) : action.icon === 'plus' ? (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                ) : null}
                {action.label ? <span>{action.label}</span> : null}
              </button>
            ))}
            {skillUpdateState !== 'none' ? (
              <button
                type="button"
                disabled={skillUpdateState !== 'available' && skillUpdateState !== 'updated'}
                onClick={() =>
                  void (skillUpdateState === 'updated' ? refreshUpdatedSkill() : updateSkill())
                }
                className="flex h-5.5 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-blue-500/40 bg-blue-500/10 px-1.5 text-2xs leading-none font-medium text-blue-600 transition-colors hover:bg-blue-500/20 disabled:cursor-default disabled:opacity-60 dark:text-blue-400"
              >
                {skillUpdateState === 'updating' || skillUpdateState === 'refreshing' ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                {skillUpdateState === 'available'
                  ? t('toolboxSkillUpdate')
                  : skillUpdateState === 'updating'
                    ? t('toolboxSkillUpdating')
                    : t('toolboxSkillRefreshToApply')}
              </button>
            ) : null}
            {agent && !configuredWorkspaceAgent ? (
              <button
                type="button"
                aria-controls="toolbox-agent-panel"
                aria-expanded={agentPanelVisible}
                title={
                  agentPanelVisible ? t('agentChatCloseToolPanel') : t('agentChatOpenToolPanel')
                }
                onClick={() => {
                  if (!agentPanelVisible) setAgentPanelMounted(true);
                  setAgentPanelVisible(visible => !visible);
                }}
                className={`flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded border px-2 text-2xs font-medium transition-colors ${agentPanelVisible ? 'border-blue-600 bg-blue-600 text-white' : 'border-border bg-bg-primary text-text-secondary hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-500'}`}
              >
                <Bot className="h-3.5 w-3.5 stroke-[1.7]" aria-hidden="true" />
                <span>{t('agentChatTitle')}</span>
              </button>
            ) : null}
            {toolPermissions && toolPermissions.requested.length > 0 ? (
              <button
                type="button"
                aria-expanded={permissionsOpen}
                onClick={() => setPermissionsOpen(open => !open)}
                className={`cursor-pointer rounded p-1 transition-colors ${
                  toolPermissions.requested.every(permission =>
                    toolPermissions.granted.includes(permission),
                  )
                    ? 'text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400'
                    : 'text-amber-600 hover:bg-amber-500/10 dark:text-amber-400'
                }`}
                title={
                  toolPermissions.requested.every(permission =>
                    toolPermissions.granted.includes(permission),
                  )
                    ? t('toolboxPermissionsGranted')
                    : t('toolboxPermissionsPending')
                }
                aria-label={t('toolboxPermissionsTitle')}
              >
                {toolPermissions.requested.every(permission =>
                  toolPermissions.granted.includes(permission),
                ) ? (
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : null}
            {headerActions}
            {onOpenInTab ? (
              <button
                type="button"
                onClick={() => onOpenInTab()}
                className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                title={t('openInNewTab')}
                aria-label={t('openInNewTab')}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </header>
      ) : null}
      {error ? (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-bg-primary p-8 text-text-primary">
          <div className="max-w-lg rounded-lg border border-red-500/30 bg-red-500/5 p-5 text-center">
            <p className="text-xs text-red-500">{error}</p>
            {isHosted && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPageRevision(revision => revision + 1);
                }}
                className="mt-3 cursor-pointer rounded border border-border bg-bg-primary px-3 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
              >
                {t('retry')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <main className="@container relative min-h-0 flex-1 overflow-hidden">
          <iframe
            key={pageRevision}
            ref={iframeRef}
            inert={needsUserScripts}
            aria-hidden={needsUserScripts}
            src={page.type === 'hosted' ? page.url : chrome.runtime.getURL('plugin/sandbox.html')}
            title={title}
            className="block h-full w-full border-0 bg-bg-primary"
            style={{ colorScheme: theme }}
            sandbox={TOOLBOX_SANDBOX_PERMISSIONS}
            referrerPolicy="no-referrer"
            onLoad={() => {
              if (!isHosted) loadPage();
            }}
          />
          {(isHosted ? !hostedReady : !html) && showLoading && (
            <div
              role="status"
              className="absolute inset-0 flex items-center justify-center gap-2 bg-bg-primary text-xs text-text-secondary"
            >
              <LoaderCircle className="h-4 w-4 animate-spin" />
              {t('toolboxToolOpening')}
            </div>
          )}
          {toolPermissions && toolPermissions.requested.length > 0 ? (
            <Modal
              isOpen={permissionsOpen}
              onClose={() => setPermissionsOpen(false)}
              size="compact"
              contentStyle={{ maxWidth: 400 }}
              ariaLabel={t('toolboxPermissionsTitle')}
            >
              <ModalHeader
                title={t('toolboxPermissionsTitle')}
                onClose={() => setPermissionsOpen(false)}
              />
              <ModalContent>
                <div className="space-y-3">
                  <p className="text-2xs leading-relaxed text-text-secondary">
                    {t('toolboxPermissionsHint')}
                  </p>
                  <div className="space-y-2">
                    {toolPermissions.requested.map(permission => {
                      const granted = toolPermissions.granted.includes(permission);
                      const busy = updatingPermission === permission;
                      return (
                        <div
                          key={permission}
                          className="flex items-center justify-between gap-3 rounded-md border border-border bg-bg-secondary/60 px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-text-primary">
                              {granted ? (
                                <ShieldCheck
                                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ShieldAlert
                                  className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">
                                {permission === 'cookies.read'
                                  ? t('toolboxPermissionCookiesReadTitle')
                                  : permission}
                              </span>
                            </div>
                            <p className="mt-1 text-2xs leading-relaxed text-text-secondary">
                              {permission === 'cookies.read'
                                ? t('toolboxPermissionCookiesReadDesc')
                                : permission}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void togglePermission(permission)}
                            className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded px-2.5 text-2xs font-medium transition-colors disabled:cursor-wait disabled:opacity-50 ${
                              granted
                                ? 'border border-border bg-bg-primary text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                                : 'bg-blue-600 text-white hover:bg-blue-700'
                            }`}
                          >
                            {busy ? (
                              <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : null}
                            <span>
                              {granted ? t('toolboxPermissionRevoke') : t('toolboxPermissionGrant')}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </ModalContent>
            </Modal>
          ) : null}
          {needsUserScripts ? (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-bg-primary p-4">
              <section
                role="alert"
                className="w-full max-w-sm space-y-3 rounded border border-border bg-bg-secondary p-4 text-xs"
              >
                <p className="font-medium text-text-primary">{t('toolboxUserScriptsTitle')}</p>
                <p className="leading-relaxed text-text-secondary">{t('toolboxUserScriptsHint')}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="h-8 cursor-pointer rounded bg-action-primary px-3 text-action-primary-text hover:bg-action-primary-hover"
                    onClick={() => {
                      void chrome.tabs
                        .create({
                          url: `chrome://extensions/?id=${chrome.runtime.id}`,
                          active: true,
                        })
                        .catch(openError => showToast(String(openError), 'error'));
                    }}
                  >
                    {t('toolboxUserScriptsOpen')}
                  </button>
                  <button
                    type="button"
                    className="h-8 cursor-pointer rounded border border-border px-3 text-text-secondary hover:bg-bg-hover"
                    onClick={() => {
                      rejectPendingHostCallbacks('Toolbox page reloading');
                      const emptyHostComponents = Object.create(null) as Record<
                        string,
                        MountedHostComponentState
                      >;
                      hostComponentsRef.current = emptyHostComponents;
                      setHostComponents(emptyHostComponents);
                      portRef.current?.close();
                      portRef.current = null;
                      setNeedsUserScripts(false);
                      setPageRevision(revision => revision + 1);
                    }}
                  >
                    {t('retry')}
                  </button>
                </div>
              </section>
            </div>
          ) : null}
          {pageComponents?.length && Object.keys(hostComponents).length > 0 ? (
            <Suspense fallback={null}>
              {Object.values(hostComponents).map(component => {
                const hiddenByBounds = component.bounds.width <= 0 || component.bounds.height <= 0;
                const dimmedWithCutout = pageModalOpen && Boolean(pageModalRect) && !hiddenByBounds;
                const overlayHidden = hiddenByBounds || (pageModalOpen && !dimmedWithCutout);
                const overlayInert = overlayHidden || dimmedWithCutout;
                const clipPath =
                  dimmedWithCutout && !pageModalClosing
                    ? buildModalCutoutClipPath(component.bounds, pageModalRect!)
                    : undefined;
                return (
                  <section
                    key={`${component.key}:${component.mountId}`}
                    data-host-component={component.kind}
                    data-host-component-key={component.key}
                    aria-hidden={overlayInert}
                    inert={overlayInert ? true : undefined}
                    onWheel={event =>
                      handleAnchoredOverlayWheel('host-component-wheel', component.key, event)
                    }
                    className={`absolute z-10 overflow-hidden bg-bg-primary ${dimmedWithCutout ? 'pointer-events-none' : ''}`}
                    style={{
                      colorScheme: theme,
                      visibility: overlayHidden ? 'hidden' : undefined,
                      clipPath,
                      top: component.bounds.top,
                      left: component.bounds.left,
                      width: component.bounds.width,
                      height: component.bounds.height,
                    }}
                  >
                    <ToolboxHostComponentOverlay
                      component={component}
                      toolId={toolId}
                      onEmitEvent={emitHostComponentEvent}
                      onInvokeCallback={invokeHostComponentCallback}
                      onClearRequests={clearHostComponentRequests}
                      onLocalCodeChange={updateHostComponentCode}
                    />
                    {dimmedWithCutout ? (
                      <div
                        aria-hidden="true"
                        data-testid="host-component-modal-scrim"
                        className={`pointer-events-none absolute inset-0 z-20 transition-colors duration-200 motion-reduce:transition-none ${
                          pageModalScrimVisible ? 'bg-black/50' : 'bg-black/0'
                        }`}
                      />
                    ) : null}
                  </section>
                );
              })}
            </Suspense>
          ) : null}
          {agent && agentPanelMounted ? (
            <aside
              id="toolbox-agent-panel"
              aria-label={t('agentChatTitle')}
              aria-hidden={!agentPanelVisible || pageModalOpen}
              inert={!agentPanelVisible || pageModalOpen ? true : undefined}
              className={
                agentPanelLayout === 'workspace'
                  ? `absolute z-20 overflow-hidden bg-bg-primary ${agentPanelVisible ? 'visible' : 'invisible pointer-events-none'}`
                  : `absolute inset-y-0 right-0 z-20 w-full max-w-[28rem] overflow-hidden border-l border-border bg-bg-primary shadow-2xl transition-[translate,opacity] duration-200 ease-out motion-reduce:transition-none motion-reduce:animate-none ${agentPanelVisible ? 'animate-toolbox-agent-drawer translate-x-0 opacity-100' : 'translate-x-full pointer-events-none opacity-0'}`
              }
              style={{
                colorScheme: theme,
                visibility: pageModalOpen ? 'hidden' : undefined,
                ...(agentPanelLayout === 'workspace'
                  ? workspaceAgentAnchor
                    ? workspaceAgentAnchor.bounds
                    : { inset: 0 }
                  : {}),
              }}
            >
              <Suspense fallback={<AgentPanelFallback />}>
                <SidepanelChat
                  key={agentPanelKey ?? 'toolbox-agent'}
                  agentGuides={agentGuides}
                  agentTask={
                    agentTasks.find(task => task.panelKey === (agentPanelKey ?? undefined)) ?? null
                  }
                  compact={embedded}
                  embedded
                  initialCwd={agentPanelCwd ?? undefined}
                  pageElementActions={agent.pageElementActions}
                  onAgentTaskSettled={settleAgentTask}
                  onClose={
                    agentPanelLayout === 'drawer' ? () => setAgentPanelVisible(false) : undefined
                  }
                  toolboxToolId={toolId}
                  toolboxConversationKey={agentPanelKey ?? undefined}
                  toolboxContext={agentPanelContext ?? undefined}
                  windowId={windowId}
                />
              </Suspense>
            </aside>
          ) : null}
          {agent
            ? Object.values(inlineAgentPanels).map(panel => (
                <aside
                  key={panel.key}
                  aria-label={t('agentChatTitle')}
                  aria-hidden={pageModalOpen}
                  inert={pageModalOpen ? true : undefined}
                  onWheel={event =>
                    handleAnchoredOverlayWheel('agent-panel-wheel', panel.key, event)
                  }
                  className="absolute z-20 overflow-hidden bg-bg-primary"
                  style={{
                    colorScheme: theme,
                    visibility: pageModalOpen ? 'hidden' : undefined,
                    top: panel.bounds.top,
                    left: panel.bounds.left,
                    width: panel.bounds.width,
                    height: panel.bounds.height,
                  }}
                >
                  <Suspense fallback={<AgentPanelFallback />}>
                    <SidepanelChat
                      agentGuides={agentGuides}
                      agentTask={agentTasks.find(task => task.panelKey === panel.key) ?? null}
                      compact={embedded}
                      embedded
                      initialCwd={panel.cwd ?? undefined}
                      pageElementActions={agent.pageElementActions}
                      onAgentTaskSettled={settleAgentTask}
                      toolboxToolId={toolId}
                      toolboxConversationKey={panel.key}
                      toolboxContext={panel.context ?? undefined}
                      windowId={windowId}
                    />
                  </Suspense>
                </aside>
              ))
            : null}
        </main>
      )}
    </div>
  );
}
