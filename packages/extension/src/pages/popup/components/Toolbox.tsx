import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from 'react';
import { preloadToolboxUiRuntime } from '../../../shared/toolboxUiRuntime';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Braces,
  Check,
  ListOrdered,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wrench,
  X,
  Power,
  PowerOff,
} from 'lucide-react';
import {
  ExtensionRpcError,
  type ToolboxPluginTool,
  type ToolboxToolOpenResult,
} from '@mearl/browser-core';
import { t } from '../../panel/utils/i18n';
import { showToast } from '../../panel/utils/toast';
import { openToolboxToolTab } from '../../../shared/toolboxTab';
import { localizeToolboxMetadata } from '../../../shared/toolboxLocale';
import {
  cacheToolboxTool,
  loadToolboxPageBundle,
  readCachedToolboxTool,
  removeCachedToolboxTool,
  sameToolboxToolMetadata,
  type CachedToolboxTool,
} from '../../../shared/toolboxPageBundle';
import { GlobeCheck, ToolboxIcon, type ToolboxIconSource } from '../../../shared/toolboxIcons';
import { requestToolbox, toolboxNativeHostUpdateInfo } from '../toolboxRequest';
import { readToolboxNavigationCache } from '../toolboxNavigationCache';
import { requestNativeHost } from '../../sidepanel/nativeHostRequest';
import {
  DEFAULT_PINNED_TOOL_COUNT,
  readPinnedToolCount,
  readToolOrder,
  reorderToolIds,
  sortToolsByOrder,
  TOOLBOX_PINNED_COUNT_STORAGE_KEY,
  writePinnedToolCount,
  writeToolOrder,
  type ToolboxDragItem,
} from '../toolboxOrder';
import { ToolOrderList } from './ToolOrderList';
import { useToolboxCatalog } from '../hooks/useToolboxCatalog';
import {
  formatToolboxRepository,
  toolboxToolUrl,
  type ToolboxInstallableTool,
} from '../../../shared/toolboxCatalog';
import {
  findHostedFallbackTool,
  installHostedTool,
  mergeToolboxTools,
  readInstalledHostedTools,
  syncHostedToolsMetadata,
  toHostedOpenResult,
  uninstallHostedTool,
  type ResolvedToolboxTool,
} from '../../../shared/hostedToolbox';
import {
  TOOLBOX_INSTALL_QUEUE_PORT,
  type ToolboxInstallJob,
  type ToolboxInstallQueueEvent,
  type ToolboxInstallQueueState,
} from '../../../shared/toolboxInstallQueue';
import { ToolSwitcher } from './ToolSwitcher';
import { ContextMenu } from '../../panel/components/json-tree/ContextMenu';
import { Modal, ModalContent, ModalHeader } from '../../panel/components/modal';
import {
  NativeHostUpdateGuide,
  type NativeHostUpdateInfo,
} from '../../panel/components/NativeHostUpdateGuide';

type ToolIcon = ToolboxIconSource;

const LOADING_INDICATOR_DELAY_MS = 300;
const TOOLBOX_SELECTION_STORAGE_KEY = 'mearl.popup.toolbox.activeTool';
type SandboxToolPageComponent = ComponentType<
  ComponentProps<typeof import('../../tool-host/SandboxToolPage').SandboxToolPage>
>;

let loadedSandboxToolPage: SandboxToolPageComponent | null = null;
const loadSandboxToolPage = () =>
  import('../../tool-host/SandboxToolPage').then(module => {
    loadedSandboxToolPage = module.SandboxToolPage;
    return { default: module.SandboxToolPage };
  });
export const preloadSandboxToolPage = loadSandboxToolPage;
const LazySandboxToolPage = lazy(loadSandboxToolPage);

export interface BootstrapToolboxTool {
  id: string;
  cached: CachedToolboxTool;
}

function isUsableCachedToolboxTool(
  cached: CachedToolboxTool | null | undefined,
  surface: 'popup' | 'tab',
): cached is CachedToolboxTool {
  return Boolean(
    cached &&
    cached.tool.displayMode !== 'tab' &&
    !(cached.tool.displayMode === 'popup' && surface === 'tab'),
  );
}

interface ToolRowProps {
  id: string;
  description?: string;
  icon: ToolIcon;
  onClick: () => void;
  draggable?: boolean;
  isDragging?: boolean;
  dropIndicator?: 'left' | 'right' | 'top' | 'bottom' | null;
  onDragStart?: (event: DragEvent<HTMLLIElement>) => void;
  onDragOver?: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd?: () => void;
  pluginActions?: {
    busy: boolean;
    canUpdate: boolean;
    updatePhase?: 'checking' | 'updating';
    uninstalling: boolean;
    skillEnabled?: boolean;
    togglingSkill: boolean;
    onToggleSkill: () => void;
    onUpdate: () => void;
    onUninstall: () => void;
  };
  title: string;
  unread?: boolean;
}

interface ToolboxProps {
  chatAvailable?: boolean;
  unreadToolIds?: string[];
  onToolOpened?: (toolId: string) => void;
  onToolsChange?: (tools: ToolboxPluginTool[], options?: { nativeHostAvailable?: boolean }) => void;
  onSelectionChange?: (toolId: string | null) => void;
  onSelectBuiltIn?: (view: 'formatter' | 'chat' | 'rules') => void;
  toolOrder?: string[];
  pinnedCount?: number;
  onOrderChange?: (order: string[]) => void;
  onPinnedCountChange?: (count: number) => void;
  activeDrag?: ToolboxDragItem | null;
  onDragStateChange?: (item: ToolboxDragItem | null) => void;
  onUnpinTool?: (id: string, targetGridIndex: number) => void;
  initialSelectionOverride?: StoredToolboxSelection | null;
  bootstrapToolboxTool?: BootstrapToolboxTool;
  directEntry?: boolean;
  surface?: 'popup' | 'tab';
}

type SelectedTool = {
  kind: 'plugin';
  id: string;
  title: string;
  tool: ToolboxToolOpenResult | null;
  html?: string;
  revision?: number;
};

export interface StoredToolboxSelection {
  kind: 'plugin';
  id?: string;
  title?: string;
  icon?: string;
  query?: Record<string, string>;
}

export function readStoredToolboxSelection(): StoredToolboxSelection | null {
  try {
    const raw = window.localStorage.getItem(TOOLBOX_SELECTION_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const candidate = value as Record<string, unknown>;
    if (
      candidate.kind !== 'plugin' ||
      typeof candidate.id !== 'string' ||
      !candidate.id ||
      typeof candidate.title !== 'string' ||
      !candidate.title
    ) {
      return null;
    }
    const query =
      candidate.query && typeof candidate.query === 'object' && !Array.isArray(candidate.query)
        ? Object.fromEntries(
            Object.entries(candidate.query).filter(
              ([name, queryValue]) =>
                /^[a-z][a-z0-9-]{0,63}$/.test(name) &&
                typeof queryValue === 'string' &&
                queryValue.length <= 512,
            ),
          )
        : {};
    return {
      kind: 'plugin',
      id: candidate.id,
      title: candidate.title,
      icon: typeof candidate.icon === 'string' ? candidate.icon : undefined,
      query,
    };
  } catch {
    return null;
  }
}

function writeStoredToolboxSelection(
  selectedTool: SelectedTool | null,
  query: Record<string, string>,
  icon?: string,
): void {
  try {
    if (!selectedTool) {
      window.localStorage.removeItem(TOOLBOX_SELECTION_STORAGE_KEY);
      return;
    }
    const selection: StoredToolboxSelection = {
      kind: 'plugin',
      id: selectedTool.id,
      title: selectedTool.title,
      icon,
      query,
    };
    window.localStorage.setItem(TOOLBOX_SELECTION_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // 存储不可用时仍保留当前 Popup 内的工具状态。
  }
}

export function clearStoredToolboxSelection(): void {
  try {
    window.localStorage.removeItem(TOOLBOX_SELECTION_STORAGE_KEY);
  } catch {
    // 存储不可用时仍可直接打开顶部工具。
  }
}

function ToolRow({
  id,
  description,
  icon,
  onClick,
  draggable = false,
  isDragging = false,
  dropIndicator = null,
  onDragStart,
  onDragOver,
  onDragEnd,
  pluginActions,
  title,
  unread,
}: ToolRowProps) {
  const [confirmingUninstall, setConfirmingUninstall] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const canDrag =
    draggable &&
    !confirmingUninstall &&
    !pluginActions?.uninstalling &&
    !pluginActions?.updatePhase;
  const updateLabel =
    pluginActions?.updatePhase === 'checking'
      ? t('toolboxPluginChecking')
      : pluginActions?.updatePhase === 'updating'
        ? t('toolboxSkillUpdating')
        : t('toolboxPluginUpdate', title);
  return (
    <li
      data-toolbox-tool-id={id}
      draggable={canDrag}
      onDragStart={
        canDrag
          ? event => {
              if ((event.target as HTMLElement | null)?.closest('[data-tool-actions]')) {
                event.preventDefault();
                return;
              }
              onDragStart?.(event);
            }
          : undefined
      }
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      className={`group relative transition-opacity ${isDragging ? 'opacity-40' : ''}`}
      onContextMenu={event => {
        if (pluginActions?.skillEnabled === undefined) return;
        event.preventDefault();
        setContextMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {dropIndicator ? (
        <span
          data-toolbox-drop-indicator={dropIndicator}
          aria-hidden="true"
          className={`pointer-events-none absolute z-20 rounded-full bg-accent-blue ${
            dropIndicator === 'left'
              ? 'inset-y-1 -left-[5px] w-0.5'
              : dropIndicator === 'right'
                ? 'inset-y-1 -right-[5px] w-0.5'
                : dropIndicator === 'top'
                  ? 'inset-x-1 -top-[5px] h-0.5'
                  : 'inset-x-1 -bottom-[5px] h-0.5'
          }`}
        />
      ) : null}
      <button
        type="button"
        onClick={onClick}
        disabled={pluginActions?.uninstalling || Boolean(pluginActions?.updatePhase)}
        className={`flex w-full cursor-pointer flex-col gap-1.5 rounded-md border bg-bg-primary px-3 py-2 text-left transition-colors hover:border-border hover:bg-bg-hover/30 disabled:cursor-default ${
          isDragging ? 'border-dashed border-border' : 'border-border/50'
        }`}
      >
        <span
          className={`flex min-w-0 items-center gap-1.5 text-xs font-medium text-text-primary ${confirmingUninstall || pluginActions?.uninstalling || pluginActions?.updatePhase ? 'pr-24' : pluginActions ? 'pr-12' : ''}`}
        >
          <ToolboxIcon
            icon={icon}
            className="h-3.5 w-3.5 shrink-0 text-text-secondary transition-colors group-hover:text-text-primary"
          />
          <span className="truncate">{title}</span>
          {pluginActions?.togglingSkill ? (
            <LoaderCircle
              className="w-3 h-3 shrink-0 animate-spin text-text-secondary"
              aria-hidden="true"
            />
          ) : pluginActions?.skillEnabled === false ? (
            <span
              role="img"
              aria-label={t('toolboxSkillDisabled')}
              title={t('toolboxSkillDisabled')}
              className="shrink-0 text-text-secondary"
            >
              <PowerOff className="w-3 h-3" aria-hidden="true" />
            </span>
          ) : null}
        </span>
        {description && (
          <span
            className="block truncate text-3xs leading-4 text-text-secondary"
            title={description}
          >
            {description}
          </span>
        )}
      </button>
      {unread ? (
        <span
          data-testid="toolbox-item-unread-dot"
          className={`pointer-events-none absolute top-2 right-2 rounded bg-blue-500/10 px-1.5 py-px text-3xs font-medium leading-3.5 text-blue-600 transition-opacity dark:bg-blue-400/15 dark:text-blue-300 ${pluginActions ? 'group-hover:opacity-0 group-focus-within:opacity-0' : ''}`}
          aria-hidden="true"
        >
          New
        </span>
      ) : null}
      {pluginActions && (
        <div
          data-tool-actions
          className={`absolute top-1.5 right-2 flex items-center gap-1 transition-opacity ${confirmingUninstall || pluginActions.uninstalling || pluginActions.updatePhase ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'}`}
        >
          {pluginActions.uninstalling ? (
            <button
              type="button"
              disabled
              className="flex h-6 cursor-default items-center gap-1 rounded px-2 text-xxs text-text-secondary"
            >
              <LoaderCircle className="w-3 h-3 animate-spin" aria-hidden="true" />
              <span role="status">{t('toolboxUninstalling')}</span>
            </button>
          ) : confirmingUninstall && !pluginActions.busy ? (
            <>
              <span className="text-2xs text-text-secondary">
                {t('toolboxPluginUninstallConfirmInline')}
              </span>
              <button
                type="button"
                onClick={() => {
                  setConfirmingUninstall(false);
                  pluginActions.onUninstall();
                }}
                title={t('confirm')}
                aria-label={t('confirm')}
                className="cursor-pointer rounded p-0.5 text-red-600 hover:bg-red-600/10 dark:text-red-400"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmingUninstall(false)}
                title={t('cancel')}
                aria-label={t('cancel')}
                className="cursor-pointer rounded p-0.5 text-text-secondary hover:bg-bg-hover hover:text-text-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {pluginActions.canUpdate && (
                <button
                  type="button"
                  onClick={pluginActions.onUpdate}
                  disabled={pluginActions.busy}
                  title={updateLabel}
                  aria-label={updateLabel}
                  className="flex items-center gap-1 cursor-pointer rounded p-1 text-text-secondary hover:bg-bg-hover hover:text-text-primary disabled:cursor-default disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${pluginActions.updatePhase ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {pluginActions.updatePhase && (
                    <span role="status" className="text-xxs">
                      {updateLabel}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmingUninstall(true)}
                disabled={pluginActions.busy}
                title={t('toolboxPluginUninstall', title)}
                aria-label={t('toolboxPluginUninstall', title)}
                className="cursor-pointer rounded p-1 text-text-secondary hover:bg-red-500/10 hover:text-red-500 disabled:cursor-default disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}
      {contextMenu && pluginActions?.skillEnabled !== undefined && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          items={[
            {
              label: pluginActions.skillEnabled
                ? t('toolboxSkillDisable')
                : t('toolboxSkillEnable'),
              icon: pluginActions.skillEnabled ? (
                <PowerOff className="w-3 h-3" />
              ) : (
                <Power className="w-3 h-3" />
              ),
              disabled: pluginActions.busy,
              onClick: pluginActions.onToggleSkill,
            },
          ]}
        />
      )}
    </li>
  );
}

interface InstallableToolRowProps {
  tool: ToolboxInstallableTool;
  catalogSourceId: string;
  localInstalled: boolean;
  hostedInstalled: boolean;
  nativeHostUnavailable: boolean;
  phase?: 'queued' | 'installing';
  disabled: boolean;
  onInstallLocal: (job: ToolboxInstallJob) => void;
  onInstallHosted: (tool: ToolboxInstallableTool, catalogSourceId: string) => void;
  onShowLocalGuide: () => void;
}

function catalogSourceLabel(source: { id: string; label: string; kind?: string }): string {
  if (source.kind === 'official' || source.id === 'official') return t('toolboxOfficial');
  if (source.kind === 'community' || source.id === 'community') return t('toolboxCommunity');
  return source.label;
}

function InstallableToolRow({
  tool,
  catalogSourceId,
  localInstalled,
  hostedInstalled,
  nativeHostUnavailable,
  phase,
  disabled,
  onInstallLocal,
  onInstallHosted,
  onShowLocalGuide,
}: InstallableToolRowProps) {
  const localized = localizeToolboxMetadata(tool);
  const href = toolboxToolUrl(tool);
  const canUpgradeLocal = !localInstalled && hostedInstalled && !nativeHostUnavailable;
  const fullyInstalled = localInstalled || (hostedInstalled && nativeHostUnavailable);
  const requiresLocalOnly = !fullyInstalled && nativeHostUnavailable && !tool.hostedUrl;

  const handleActionClick = () => {
    if (requiresLocalOnly) {
      onShowLocalGuide();
      return;
    }
    if (nativeHostUnavailable && tool.hostedUrl) {
      onInstallHosted(tool, catalogSourceId);
      return;
    }
    onInstallLocal({
      id: tool.id,
      plugin: tool.plugin,
      repository: tool.repository,
      skill: tool.skill,
      title: localized.title,
    });
  };

  return (
    <li
      className={`group relative flex min-w-0 flex-col gap-1.5 rounded-md border border-border/50 bg-bg-primary px-3 py-2 transition-colors hover:border-border ${href ? 'has-[a:focus-visible]:border-border has-[a:focus-visible]:ring-1 has-[a:focus-visible]:ring-accent' : ''}`}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ToolboxIcon icon={tool.icon} className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
          <h4 className="min-w-0 truncate text-xs font-medium text-text-primary">
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                title={localized.description}
                className="inline-flex max-w-full items-center gap-0.5 text-inherit no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
              >
                <span className="truncate">{localized.title}</span>
                <ArrowUpRight
                  className="h-3 w-3 shrink-0 text-text-secondary opacity-0 transition-opacity group-hover:opacity-75 group-has-[a:focus-visible]:opacity-75"
                  aria-hidden="true"
                />
              </a>
            ) : (
              localized.title
            )}
          </h4>
        </div>
        <button
          type="button"
          disabled={fullyInstalled || Boolean(phase) || (!requiresLocalOnly && disabled)}
          onClick={handleActionClick}
          aria-busy={!fullyInstalled && phase === 'installing'}
          aria-label={
            fullyInstalled
              ? t('toolboxToolInstalled', localized.title)
              : phase
                ? undefined
                : requiresLocalOnly
                  ? t('toolboxRequiresLocalService')
                  : t('toolboxInstallTool', localized.title)
          }
          className={`relative z-10 flex h-5.5 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded px-2 text-3xs transition-colors disabled:cursor-default ${
            fullyInstalled
              ? 'text-text-secondary/55'
              : requiresLocalOnly
                ? 'border border-border bg-bg-primary text-text-secondary hover:bg-bg-hover hover:text-text-primary'
                : 'bg-bg-secondary text-text-primary'
          } ${!phase && !fullyInstalled && !requiresLocalOnly ? 'enabled:hover:bg-bg-hover disabled:opacity-40' : ''}`}
        >
          {!fullyInstalled && phase === 'installing' && (
            <LoaderCircle className="w-3 h-3 animate-spin" aria-hidden="true" />
          )}
          {fullyInstalled
            ? t('toolboxInstalled')
            : phase === 'installing'
              ? t('toolboxInstalling')
              : phase === 'queued'
                ? t('toolboxInstallQueued')
                : requiresLocalOnly
                  ? t('toolboxRequiresLocalService')
                  : canUpgradeLocal
                    ? t('toolboxUpgradeLocal')
                    : t('toolboxInstall')}
        </button>
      </div>
      <p className="truncate text-3xs leading-4 text-text-secondary" title={localized.description}>
        {localized.description}
      </p>
    </li>
  );
}

function ToolOpening({
  onBack,
  title,
  headerActions,
}: {
  onBack?: () => void;
  title: string;
  headerActions?: ReactNode;
}) {
  const [showLoading, setShowLoading] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowLoading(true), LOADING_INDICATOR_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-primary">
      <div className="flex shrink-0 items-center border-b border-border bg-toolbar px-2 py-1.5 text-text-primary">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
              title={t('toolboxBack')}
              aria-label={t('toolboxBack')}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{title}</h2>
        </div>
        {headerActions}
      </div>
      <div
        role={showLoading ? 'status' : undefined}
        className="flex min-h-0 flex-1 items-center justify-center gap-2 text-xs text-text-secondary"
      >
        {showLoading && (
          <>
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('toolboxToolOpening')}
          </>
        )}
      </div>
    </div>
  );
}

export function Toolbox({
  chatAvailable = false,
  unreadToolIds,
  onToolOpened,
  onToolsChange,
  onSelectionChange,
  onSelectBuiltIn,
  toolOrder: controlledToolOrder,
  pinnedCount: controlledPinnedCount,
  onOrderChange,
  onPinnedCountChange,
  activeDrag: controlledActiveDrag,
  onDragStateChange,
  onUnpinTool,
  initialSelectionOverride,
  bootstrapToolboxTool,
  directEntry = false,
  surface = 'popup',
}: ToolboxProps) {
  const [initialSelection] = useState(() =>
    initialSelectionOverride === undefined
      ? readStoredToolboxSelection()
      : initialSelectionOverride,
  );
  const [initialCachedTool] = useState(() =>
    initialSelection?.kind === 'plugin' &&
    bootstrapToolboxTool &&
    bootstrapToolboxTool.id === initialSelection.id &&
    isUsableCachedToolboxTool(bootstrapToolboxTool.cached, surface)
      ? bootstrapToolboxTool.cached
      : null,
  );
  const [cachedNavTools] = useState(readToolboxNavigationCache);
  const [tools, setTools] = useState<ResolvedToolboxTool[]>([]);
  const [toolsLoaded, setToolsLoaded] = useState(false);
  const [internalToolOrder, setInternalToolOrder] = useState(readToolOrder);
  const toolOrder = controlledToolOrder ?? internalToolOrder;
  const [internalPinnedCount, setInternalPinnedCount] = useState(readPinnedToolCount);
  const pinnedCount = controlledPinnedCount ?? internalPinnedCount;
  const [internalDrag, setInternalDrag] = useState<ToolboxDragItem | null>(null);
  const activeDrag = controlledActiveDrag !== undefined ? controlledActiveDrag : internalDrag;
  const [gridDropTarget, setGridDropTarget] = useState<{
    index: number;
    anchorIndex: number;
    edge: 'left' | 'right' | 'top' | 'bottom';
  } | null>(null);
  const [isDragOverGridArea, setIsDragOverGridArea] = useState(false);
  const gridListRef = useRef<HTMLUListElement>(null);
  // 原生拖放事件可能连续触发，提交位置使用同步引用，渲染状态只负责提示。
  const gridDragRef = useRef<{ item: ToolboxDragItem | null; index: number | null }>({
    item: null,
    index: null,
  });
  const [sortDialogOpen, setSortDialogOpen] = useState(false);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [showLocalGuide, setShowLocalGuide] = useState(false);
  const [nativeHostUpdate, setNativeHostUpdate] = useState<NativeHostUpdateInfo | null>(null);
  const [nativeHostAvailable, setNativeHostAvailable] = useState(true);
  const catalogEnabled = installDialogOpen;
  const catalog = useToolboxCatalog(catalogEnabled);
  const installableTools = catalog.tools ?? [];
  const issuesBySource = new Map<
    string,
    {
      unavailable?: NonNullable<typeof catalog.issues>[number];
      conflicts: NonNullable<typeof catalog.issues>;
    }
  >();
  for (const issue of catalog.issues ?? []) {
    const bucket = issuesBySource.get(issue.source.id) ?? { conflicts: [] };
    if (issue.reason === 'unavailable') bucket.unavailable = issue;
    else bucket.conflicts.push(issue);
    issuesBySource.set(issue.source.id, bucket);
  }
  const matchedIssueSources = new Set<string>();
  const installableSections = (
    catalog.groups ?? [
      {
        source: { id: 'official', label: 'Official', kind: 'official' as const },
        tools: installableTools,
        pendingPriority: false,
      },
    ]
  ).flatMap(group => {
    const sourceIssues = issuesBySource.get(group.source.id);
    const unavailable = sourceIssues?.unavailable;
    const conflicts = sourceIssues?.conflicts ?? [];
    if (sourceIssues) matchedIssueSources.add(group.source.id);
    const sourceLabel = catalogSourceLabel(group.source);
    if (group.tools.length === 0) {
      if (!unavailable && conflicts.length === 0) return [];
      return [
        {
          key: group.source.id,
          sourceId: group.source.id,
          title: sourceLabel,
          tooltip: undefined as string | undefined,
          pendingPriority: group.pendingPriority,
          tools: group.tools,
          unavailable,
          conflicts,
        },
      ];
    }
    if (group.source.kind === 'community' || group.source.id === 'community') {
      return [
        {
          key: group.source.id,
          sourceId: group.source.id,
          title: sourceLabel,
          tooltip: undefined as string | undefined,
          pendingPriority: group.pendingPriority,
          tools: group.tools,
          unavailable,
          conflicts,
        },
      ];
    }
    return [...new Set(group.tools.map(tool => tool.repository))].map((repository, index) => ({
      key: `${group.source.id}:${repository}`,
      sourceId: group.source.id,
      title: `${sourceLabel} · ${formatToolboxRepository(repository)}`,
      tooltip: repository,
      pendingPriority: group.pendingPriority,
      tools: group.tools.filter(tool => tool.repository === repository),
      unavailable: index === 0 ? unavailable : undefined,
      conflicts: index === 0 ? conflicts : [],
    }));
  });
  for (const [sourceId, bucket] of issuesBySource) {
    if (matchedIssueSources.has(sourceId)) continue;
    const issueSource = bucket.unavailable?.source ?? bucket.conflicts[0]?.source;
    if (!issueSource) continue;
    installableSections.push({
      key: sourceId,
      sourceId,
      title: catalogSourceLabel(issueSource),
      tooltip: undefined,
      pendingPriority: false,
      tools: [],
      unavailable: bucket.unavailable,
      conflicts: bucket.conflicts,
    });
  }
  const [installQueue, setInstallQueue] = useState<ToolboxInstallQueueState | null>(null);
  const installPortRef = useRef<chrome.runtime.Port | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [showLoading, setShowLoading] = useState(false);
  const [selectedTool, setSelectedTool] = useState<SelectedTool | null>(() => {
    if (initialSelection?.kind === 'plugin') {
      if (initialCachedTool) {
        return {
          kind: 'plugin',
          id: initialSelection.id!,
          title: localizeToolboxMetadata(initialCachedTool.tool).title,
          tool: initialCachedTool.tool,
          html: initialCachedTool.html,
        };
      }
      return {
        kind: 'plugin',
        id: initialSelection.id!,
        title: initialSelection.title!,
        tool: null,
      };
    }
    return null;
  });
  const [selectedToolQuery, setSelectedToolQuery] = useState<Record<string, string>>(
    () => initialSelection?.query ?? {},
  );
  const [busyPlugin, setBusyPlugin] = useState<{
    id: string;
    action: 'checking' | 'updating' | 'uninstall' | 'skill';
  } | null>(null);
  const pluginActionLockRef = useRef(false);
  const loadSequenceRef = useRef(0);
  const loadingToolsRef = useRef(false);
  const refreshAfterLoadRef = useRef(false);
  const openSequenceRef = useRef(0);
  const [pendingToolUpdate, setPendingToolUpdate] = useState<{
    id: string;
    tool: ToolboxToolOpenResult;
    html: string;
  } | null>(null);
  const loadingDelayRef = useRef<number | null>(null);

  const clearLoadingDelay = useCallback(() => {
    if (loadingDelayRef.current === null) return;
    window.clearTimeout(loadingDelayRef.current);
    loadingDelayRef.current = null;
  }, []);

  const acceptTools = useCallback(
    (nextTools: ResolvedToolboxTool[], hostAvailable = true) => {
      setTools(nextTools);
      setNativeHostAvailable(hostAvailable);
      if (hostAvailable) {
        setNativeHostUpdate(null);
        setShowLocalGuide(false);
        onToolsChange?.(nextTools);
      } else {
        onToolsChange?.(nextTools, { nativeHostAvailable: false });
      }
    },
    [onToolsChange],
  );

  const loadTools = useCallback(
    async function loadTools(
      notify: 'all' | 'error' | 'none' = 'error',
      options?: { replaceOnOffline?: boolean },
    ) {
      const sequence = ++loadSequenceRef.current;
      loadingToolsRef.current = true;
      clearLoadingDelay();
      setLoading(true);
      setManualRefreshing(notify === 'all');
      setShowLoading(false);
      loadingDelayRef.current = window.setTimeout(() => {
        if (loadSequenceRef.current === sequence) setShowLoading(true);
      }, LOADING_INDICATOR_DELAY_MS);
      const hostedTools = await readInstalledHostedTools();
      try {
        const result = await requestToolbox('toolbox_tools_list');
        if (loadSequenceRef.current !== sequence) return false;
        const merged = mergeToolboxTools(result.tools, hostedTools, {
          nativeHostAvailable: true,
        });
        acceptTools(merged, true);
        if (notify === 'all') showToast(t('toolboxRefreshSuccess'), 'success');
        return result;
      } catch (loadError) {
        const update = await toolboxNativeHostUpdateInfo(loadError);
        if (loadSequenceRef.current !== sequence) return false;
        const message = loadError instanceof Error ? loadError.message : String(loadError);
        const merged = mergeToolboxTools([], hostedTools, {
          nativeHostAvailable: false,
        });
        setNativeHostUpdate(update);
        setNativeHostAvailable(false);
        if (merged.length > 0 || options?.replaceOnOffline) {
          acceptTools(merged, false);
        }
        if (!update) {
          if (notify === 'all') showToast(t('toolboxRefreshFailed', message), 'error');
          else if (notify === 'error' && merged.length === 0) {
            showToast(t('toolboxUnavailable', message), 'error');
          }
        }
        return false;
      } finally {
        if (loadSequenceRef.current === sequence) {
          loadingToolsRef.current = false;
          clearLoadingDelay();
          setShowLoading(false);
          setLoading(false);
          setManualRefreshing(false);
          setToolsLoaded(true);
          if (refreshAfterLoadRef.current) {
            refreshAfterLoadRef.current = false;
            void loadTools();
          }
        }
      }
    },
    [acceptTools, clearLoadingDelay],
  );

  useEffect(() => {
    if (!catalog.tools || catalog.tools.length === 0) return;
    void syncHostedToolsMetadata(catalog.tools);
  }, [catalog.tools]);

  const connectInstallQueue = useCallback(() => {
    if (installPortRef.current) return installPortRef.current;
    const port = chrome.runtime.connect({ name: TOOLBOX_INSTALL_QUEUE_PORT });
    installPortRef.current = port;
    port.onMessage.addListener(async (event: ToolboxInstallQueueEvent) => {
      if (event.type === 'queue') {
        setInstallQueue(event);
        return;
      }
      if (event.type === 'installed') {
        if (loadingToolsRef.current) {
          refreshAfterLoadRef.current = true;
        } else {
          const hostedTools = await readInstalledHostedTools();
          if (installPortRef.current !== port) return;
          if (loadingToolsRef.current) {
            refreshAfterLoadRef.current = true;
          } else {
            acceptTools(
              mergeToolboxTools(event.tools, hostedTools, {
                nativeHostAvailable: true,
              }),
              true,
            );
          }
        }
        const listed = event.tools.some(
          tool => tool.id === event.job.id || tool.plugin === event.job.plugin,
        );
        showToast(
          listed ? t('toolboxInstallSuccess', event.job.title) : t('toolboxInstallListFailed'),
          listed ? 'success' : 'error',
        );
        return;
      }
      const cause = event.code
        ? new ExtensionRpcError(event.code, event.error)
        : new Error(event.error);
      const update = await toolboxNativeHostUpdateInfo(cause);
      if (installPortRef.current !== port) return;
      if (update) setNativeHostUpdate(update);
      else if (event.stage === 'list') showToast(t('toolboxInstallListFailed'), 'error');
      else {
        const unsupportedNode = cause.message.match(
          /^Node\.js (v\d+\.\d+\.\d+) is unsupported \(requires ([^)]+)\)\./,
        );
        showToast(
          unsupportedNode
            ? t('toolboxInstallNodeUnsupported', [unsupportedNode[1], unsupportedNode[2]])
            : t('toolboxInstallFailed', cause.message),
          'error',
        );
      }
    });
    port.onDisconnect.addListener(() => {
      if (installPortRef.current !== port) return;
      installPortRef.current = null;
      setInstallQueue(null);
    });
    return port;
  }, [acceptTools]);

  useEffect(() => {
    connectInstallQueue();
    void loadTools();
    return () => {
      const port = installPortRef.current;
      installPortRef.current = null;
      port?.disconnect();
      loadSequenceRef.current += 1;
      openSequenceRef.current += 1;
      clearLoadingDelay();
    };
  }, [clearLoadingDelay, connectInstallQueue, loadTools]);

  useEffect(() => {
    if (installDialogOpen && !installPortRef.current) {
      connectInstallQueue();
      void loadTools();
    }
  }, [connectInstallQueue, installDialogOpen, loadTools]);

  const selectedToolIcon =
    selectedTool?.kind === 'plugin'
      ? (selectedTool.tool?.icon ??
        tools.find(tool => tool.id === selectedTool.id)?.icon ??
        (initialSelection?.id === selectedTool.id ? initialSelection.icon : undefined))
      : undefined;
  useEffect(() => {
    if (!directEntry)
      writeStoredToolboxSelection(selectedTool, selectedToolQuery, selectedToolIcon);
  }, [directEntry, selectedTool, selectedToolQuery, selectedToolIcon]);

  const selectedToolId = selectedTool ? selectedTool.id : null;
  useEffect(() => {
    onSelectionChange?.(selectedToolId);
  }, [onSelectionChange, selectedToolId]);

  const openPluginTool = useCallback(
    async (
      tool: Pick<ToolboxPluginTool, 'id' | 'title'> & Partial<ResolvedToolboxTool>,
      preserveQuery = false,
      preloadedCache?: CachedToolboxTool | null,
    ) => {
      onToolOpened?.(tool.id);
      preloadToolboxUiRuntime();
      void loadSandboxToolPage().catch(() => {});
      const sequence = ++openSequenceRef.current;
      setPendingToolUpdate(null);
      if (!preserveQuery) setSelectedToolQuery({});

      const knownTool = tools.find(candidate => candidate.id === tool.id);
      const isHostedOnly =
        (tool.runtime === 'hosted' || knownTool?.runtime === 'hosted') &&
        tool.hasLocal !== true &&
        knownTool?.hasLocal !== true;
      const directHostedUrl = tool.hostedUrl ?? knownTool?.hostedUrl;
      if (isHostedOnly && directHostedUrl) {
        try {
          const hostedResult = toHostedOpenResult({
            title: knownTool?.title ?? tool.title,
            displayMode: knownTool?.displayMode,
            icon: knownTool?.icon,
            locales: knownTool?.locales,
            hostedUrl: directHostedUrl,
          });
          if (hostedResult.displayMode === 'popup' && surface === 'tab') {
            setSelectedTool(null);
            showToast(t('toolboxPopupOnly'), 'error');
            return;
          }
          if (hostedResult.displayMode === 'tab') {
            await openToolboxToolTab(tool.id, preserveQuery ? (initialSelection?.query ?? {}) : {});
            if (openSequenceRef.current !== sequence) return;
            setSelectedTool(null);
            return;
          }
          const localizedResult = localizeToolboxMetadata(hostedResult);
          setSelectedTool({
            kind: 'plugin',
            id: tool.id,
            title: localizedResult.title,
            tool: hostedResult,
          });
          return;
        } catch (openError) {
          setSelectedTool(null);
          showToast(openError instanceof Error ? openError.message : String(openError), 'error');
          return;
        }
      }

      let usableCache: CachedToolboxTool | null = preloadedCache ?? null;
      if (!usableCache) {
        const cached = await readCachedToolboxTool(tool.id);
        if (openSequenceRef.current !== sequence) return;
        usableCache = isUsableCachedToolboxTool(cached, surface) ? cached : null;
        if (usableCache) {
          setSelectedTool({
            kind: 'plugin',
            id: tool.id,
            title: localizeToolboxMetadata(usableCache.tool).title,
            tool: usableCache.tool,
            html: usableCache.html,
          });
        } else {
          setSelectedTool({ kind: 'plugin', id: tool.id, title: tool.title, tool: null });
        }
      }
      try {
        const result = await requestToolbox('toolbox_tool_open', { id: tool.id });
        if (openSequenceRef.current !== sequence) return;
        if (usableCache) {
          if (
            result.page.type === 'sandbox' &&
            usableCache.tool.page.type === 'sandbox' &&
            !sameToolboxToolMetadata(result, usableCache.tool)
          ) {
            const html =
              result.page.hash === usableCache.tool.page.hash
                ? usableCache.html
                : await loadToolboxPageBundle(tool.id, result.page);
            if (openSequenceRef.current !== sequence) return;
            await cacheToolboxTool(tool.id, result);
            if (openSequenceRef.current !== sequence) return;
            setPendingToolUpdate({ id: tool.id, tool: result, html });
          } else if (result.page.type === 'sandbox' && usableCache.tool.page.type === 'hosted') {
            const localizedResult = localizeToolboxMetadata(result);
            void cacheToolboxTool(tool.id, result);
            setSelectedTool({
              kind: 'plugin',
              id: tool.id,
              title: localizedResult.title,
              tool: result,
            });
          } else if (
            JSON.stringify(result.permissions ?? null) !==
            JSON.stringify(usableCache.tool.permissions ?? null)
          ) {
            await cacheToolboxTool(tool.id, result);
            if (openSequenceRef.current !== sequence) return;
            setSelectedTool(current =>
              current && current.kind === 'plugin' && current.id === tool.id && current.tool
                ? { ...current, tool: { ...current.tool, permissions: result.permissions } }
                : current,
            );
          }
          return;
        }
        if (result.displayMode === 'popup' && surface === 'tab') {
          setSelectedTool(null);
          showToast(t('toolboxPopupOnly'), 'error');
          return;
        }
        if (result.displayMode === 'tab') {
          await openToolboxToolTab(tool.id, preserveQuery ? (initialSelection?.query ?? {}) : {});
          if (openSequenceRef.current !== sequence) return;
          setSelectedTool(null);
          return;
        }
        const localizedResult = localizeToolboxMetadata(result);
        void cacheToolboxTool(tool.id, result);
        setSelectedTool({
          kind: 'plugin',
          id: tool.id,
          title: localizedResult.title,
          tool: result,
        });
      } catch (openError) {
        if (openSequenceRef.current !== sequence) return;
        if (usableCache?.tool.page.type === 'sandbox') return;
        const fallback = await findHostedFallbackTool(tool.id);
        if (openSequenceRef.current !== sequence) return;
        if (fallback) {
          if (
            usableCache?.tool.page.type === 'hosted' &&
            fallback.page.type === 'hosted' &&
            fallback.page.url === usableCache.tool.page.url
          ) {
            return;
          }
          if (fallback.displayMode === 'popup' && surface === 'tab') {
            setSelectedTool(null);
            showToast(t('toolboxPopupOnly'), 'error');
            return;
          }
          if (fallback.displayMode === 'tab') {
            await openToolboxToolTab(tool.id, preserveQuery ? (initialSelection?.query ?? {}) : {});
            if (openSequenceRef.current !== sequence) return;
            setSelectedTool(null);
            return;
          }
          const localizedFallback = localizeToolboxMetadata(fallback);
          setSelectedTool({
            kind: 'plugin',
            id: tool.id,
            title: localizedFallback.title,
            tool: fallback,
          });
          return;
        }
        if (usableCache) return;
        setSelectedTool(null);
        showToast(openError instanceof Error ? openError.message : String(openError), 'error');
      }
    },
    [initialSelection, onToolOpened, surface, tools],
  );

  const restoredSelectionRef = useRef(false);
  // Start the cached tool read before the first paint.
  useLayoutEffect(() => {
    if (restoredSelectionRef.current) return;
    restoredSelectionRef.current = true;
    if (initialSelection?.kind === 'plugin') {
      void openPluginTool(
        { id: initialSelection.id!, title: initialSelection.title! },
        true,
        initialCachedTool,
      );
    }
  }, [initialCachedTool, initialSelection, openPluginTool]);

  const closeSelectedTool = () => {
    openSequenceRef.current += 1;
    writeStoredToolboxSelection(null, {});
    setSelectedToolQuery({});
    setSelectedTool(null);
  };

  const openSelectedToolInTab = async (tool = selectedTool) => {
    if (tool?.kind !== 'plugin' || tool.tool?.displayMode === 'popup') return;
    try {
      await openToolboxToolTab(tool.id, selectedToolQuery);
    } catch (openError) {
      showToast(openError instanceof Error ? openError.message : String(openError), 'error');
    }
  };

  const managePlugin = async (
    tool: ResolvedToolboxTool,
    action: 'update' | 'uninstall' | 'skill',
  ) => {
    if (pluginActionLockRef.current) return;
    const skill = tool.skillUpdate;
    if (action === 'update' && !skill) return;
    if (action === 'skill' && tool.skillEnabled === undefined) return;
    pluginActionLockRef.current = true;
    setBusyPlugin({ id: tool.id, action: action === 'update' ? 'checking' : action });
    try {
      if (action === 'update' && skill) {
        const result = await requestNativeHost('agent_skills_check_updates', {
          providerId: 'codex',
        });
        if (
          !result.updates.some(update => update.name === skill.name && update.scope === skill.scope)
        ) {
          showToast(t('toolboxPluginUpToDate', localizeToolboxMetadata(tool).title), 'success');
          return;
        }
        setBusyPlugin({ id: tool.id, action: 'updating' });
        await requestNativeHost('agent_skills_update', {
          providerId: 'codex',
          name: skill.name,
          scope: skill.scope,
        });
      } else if (action === 'skill') {
        const result = await requestToolbox('toolbox_skill_set_enabled', {
          id: tool.id,
          enabled: !tool.skillEnabled,
        });
        setTools(current =>
          current.map(candidate =>
            candidate.id === tool.id ? { ...candidate, skillEnabled: result.enabled } : candidate,
          ),
        );
        showToast(
          result.enabled ? t('toolboxSkillEnabledSuccess') : t('toolboxSkillDisabledSuccess'),
          'success',
        );
      } else {
        if (tool.hasLocal === false) {
          await uninstallHostedTool(tool.id);
          await removeCachedToolboxTool(tool.id).catch(() => {});
          if (selectedTool?.id === tool.id) closeSelectedTool();
        } else if (!nativeHostAvailable && tool.hasHosted) {
          await uninstallHostedTool(tool.id);
          await removeCachedToolboxTool(tool.id).catch(() => {});
          if (selectedTool?.id === tool.id) closeSelectedTool();
          showToast(t('toolboxUninstallHostedLocalRemains'), 'info');
        } else {
          await requestToolbox('toolbox_plugin_uninstall', { id: tool.id });
          await uninstallHostedTool(tool.id).catch(() => {});
          await removeCachedToolboxTool(tool.id).catch(() => {});
          if (selectedTool?.id === tool.id) closeSelectedTool();
        }
      }
      const reloaded = await loadTools('none', {
        replaceOnOffline: action === 'uninstall',
      });
      if (action === 'update') {
        showToast(
          reloaded
            ? t('toolboxPluginUpdateSuccess', localizeToolboxMetadata(tool).title)
            : t('toolboxPluginUpdateListFailed'),
          reloaded ? 'success' : 'error',
        );
      }
    } catch (actionError) {
      const message = actionError instanceof Error ? actionError.message : String(actionError);
      if (action === 'update') showToast(t('toolboxSkillUpdateFailed', message), 'error');
      else if (action === 'skill') showToast(t('toolboxSkillToggleFailed', message), 'error');
      else showToast(message, 'error');
    } finally {
      pluginActionLockRef.current = false;
      setBusyPlugin(null);
    }
  };

  const installHosted = async (tool: ToolboxInstallableTool, catalogSourceId: string) => {
    try {
      await installHostedTool(tool, catalogSourceId);
      await loadTools('none');
      showToast(t('toolboxInstallSuccess', localizeToolboxMetadata(tool).title), 'success');
    } catch (cause) {
      showToast(
        t('toolboxInstallFailed', cause instanceof Error ? cause.message : String(cause)),
        'error',
      );
    }
  };

  const reconnectNativeHost = async () => {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'resetAgentBridge' });
      if (!response?.success) throw new Error(response?.error || t('toolboxReconnectFailed'));
      await loadTools();
    } catch (cause) {
      showToast(
        t('toolboxRefreshFailed', cause instanceof Error ? cause.message : String(cause)),
        'error',
      );
    }
  };

  const installTool = (job: ToolboxInstallJob) => {
    if (loading || nativeHostUpdate) return;
    try {
      connectInstallQueue().postMessage(job);
    } catch (cause) {
      showToast(
        t('toolboxInstallFailed', cause instanceof Error ? cause.message : String(cause)),
        'error',
      );
    }
  };

  const rows: Array<{
    id: string;
    title: string;
    description?: string;
    icon: ToolIcon;
    onClick: () => void;
    plugin?: ResolvedToolboxTool;
    displayMode?: ToolboxPluginTool['displayMode'];
  }> = [
    {
      id: 'builtin:formatter',
      title: t('popupToolFormatter'),
      description: t('toolboxFormatterDescription'),
      icon: Braces,
      onClick: () => onSelectBuiltIn?.('formatter'),
    },
    {
      id: 'builtin:chat',
      title: t('agentChatTitle'),
      description: t('toolboxChatDescription'),
      icon: Bot,
      onClick: () => onSelectBuiltIn?.('chat'),
    },
    {
      id: 'builtin:rules',
      title: t('popupToolRules'),
      description: t('toolboxRulesDescription'),
      icon: GlobeCheck,
      onClick: () => onSelectBuiltIn?.('rules'),
    },
    ...(toolsLoaded || tools.length > 0
      ? tools.map(tool => {
          const localized = localizeToolboxMetadata(tool);
          return {
            id: tool.id,
            title: localized.title,
            description: localized.description,
            icon: tool.icon ?? 'blocks',
            onClick: () => void openPluginTool(localized),
            plugin: tool,
          };
        })
      : cachedNavTools.map(tool => ({
          id: tool.id,
          title: tool.title,
          description: tool.description,
          icon: tool.icon ?? 'blocks',
          onClick: () => void openPluginTool(tool),
          displayMode: tool.displayMode,
        }))),
  ];
  const sortedRows = sortToolsByOrder(
    rows.filter(row => row.id !== 'builtin:chat' || chatAvailable),
    toolOrder,
  );

  const updateToolOrder = (ids: string[]) => {
    if (controlledToolOrder === undefined) {
      setInternalToolOrder(ids);
      writeToolOrder(ids);
    }
    onOrderChange?.(ids);
  };

  const updatePinnedCount = (count: number) => {
    if (controlledPinnedCount === undefined) {
      setInternalPinnedCount(count);
      writePinnedToolCount(count);
    }
    onPinnedCountChange?.(count);
  };

  const resetToolOrder = () => {
    if (controlledToolOrder === undefined) {
      setInternalToolOrder([]);
      writeToolOrder([]);
    }
    onOrderChange?.([]);
    if (controlledPinnedCount === undefined) {
      setInternalPinnedCount(DEFAULT_PINNED_TOOL_COUNT);
    }
    onPinnedCountChange?.(DEFAULT_PINNED_TOOL_COUNT);
    try {
      window.localStorage.removeItem(TOOLBOX_PINNED_COUNT_STORAGE_KEY);
    } catch {
      // 存储不可用时仍恢复当前 Popup 内的默认顺序。
    }
  };

  const setDragState = useCallback(
    (item: ToolboxDragItem | null) => {
      if (controlledActiveDrag === undefined) setInternalDrag(item);
      onDragStateChange?.(item);
    },
    [controlledActiveDrag, onDragStateChange],
  );

  const clearGridDrag = useCallback(() => {
    gridDragRef.current = { item: null, index: null };
    setGridDropTarget(null);
    setIsDragOverGridArea(false);
    setDragState(null);
  }, [setDragState]);

  useEffect(() => {
    if (activeDrag) return;
    gridDragRef.current = { item: null, index: null };
    setGridDropTarget(null);
    setIsDragOverGridArea(false);
  }, [activeDrag]);

  const effectivePinnedCount = Math.min(pinnedCount, sortedRows.length);
  const gridRows = sortedRows.slice(effectivePinnedCount);
  const isIncomingHeaderDrag = activeDrag?.source === 'header';
  const draggedToolboxId = activeDrag?.source === 'toolbox' ? activeDrag.id : null;

  const isValidGridDropTarget = (index: number) => {
    if (isIncomingHeaderDrag) return true;
    if (!draggedToolboxId) return false;
    const from = gridRows.findIndex(row => row.id === draggedToolboxId);
    return from >= 0 && index !== from && index !== from + 1;
  };

  const resolveCardDropIndicator = (index: number): 'left' | 'right' | 'top' | 'bottom' | null => {
    if (!gridDropTarget || gridDropTarget.anchorIndex !== index) return null;
    return isValidGridDropTarget(gridDropTarget.index) ? gridDropTarget.edge : null;
  };

  const handleCardDragStart = (event: DragEvent<HTMLLIElement>, id: string) => {
    const item: ToolboxDragItem = { id, source: 'toolbox' };
    gridDragRef.current = { item, index: null };
    setGridDropTarget(null);
    setDragState(item);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };

  const handleCardDragOver = (event: DragEvent<HTMLLIElement>, index: number) => {
    const currentDrag = gridDragRef.current.item ?? activeDrag;
    if (!currentDrag) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const listRect = event.currentTarget.parentElement?.getBoundingClientRect();
    const multiCol = listRect && listRect.width > 0 ? rect.width < listRect.width * 0.75 : true;
    const after = multiCol
      ? event.clientX >= rect.left + rect.width / 2
      : event.clientY >= rect.top + rect.height / 2;
    const targetIndex = index + (after ? 1 : 0);
    const edge = multiCol ? (after ? 'right' : 'left') : after ? 'bottom' : 'top';
    gridDragRef.current.index = targetIndex;
    setGridDropTarget(prev =>
      prev && prev.index === targetIndex && prev.anchorIndex === index && prev.edge === edge
        ? prev
        : { index: targetIndex, anchorIndex: index, edge },
    );
    if (currentDrag.source === 'header') {
      setIsDragOverGridArea(true);
    }
  };

  const handleGridAreaDragOver = (event: DragEvent<HTMLDivElement>) => {
    const currentDrag = gridDragRef.current.item ?? activeDrag;
    if (!currentDrag) return;
    if (currentDrag.source === 'header') {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setIsDragOverGridArea(true);
      if (gridDragRef.current.index === null) {
        gridDragRef.current.index = gridRows.length;
        if (gridRows.length > 0) {
          const listRect = gridListRef.current?.getBoundingClientRect();
          const lastCardRect = gridListRef.current?.lastElementChild?.getBoundingClientRect();
          const multiCol =
            listRect && lastCardRect && listRect.width > 0
              ? lastCardRect.width < listRect.width * 0.75
              : true;
          const edge = multiCol ? 'right' : 'bottom';
          const anchorIndex = gridRows.length - 1;
          setGridDropTarget(prev =>
            prev &&
            prev.index === gridRows.length &&
            prev.anchorIndex === anchorIndex &&
            prev.edge === edge
              ? prev
              : { index: gridRows.length, anchorIndex, edge },
          );
        }
      }
      return;
    }
    if (gridDragRef.current.index === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const handleGridAreaDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      gridDragRef.current.index = null;
      setGridDropTarget(null);
      setIsDragOverGridArea(false);
    }
  };

  const handleGridAreaDrop = (event: DragEvent<HTMLDivElement>) => {
    const currentDrag = gridDragRef.current.item ?? activeDrag;
    if (!currentDrag) return;
    event.preventDefault();
    if (currentDrag.source === 'header') {
      const targetGridIndex = gridDragRef.current.index ?? gridRows.length;
      onUnpinTool?.(currentDrag.id, targetGridIndex);
      clearGridDrag();
      return;
    }
    const insertIndex = gridDragRef.current.index;
    if (insertIndex !== null) {
      const fromGrid = gridRows.findIndex(row => row.id === currentDrag.id);
      if (fromGrid >= 0 && insertIndex !== fromGrid && insertIndex !== fromGrid + 1) {
        const targetGrid = insertIndex - (fromGrid < insertIndex ? 1 : 0);
        const next = reorderToolIds(
          sortedRows.map(row => row.id),
          toolOrder,
          currentDrag.id,
          effectivePinnedCount + targetGrid,
        );
        if (next) updateToolOrder(next);
      }
    }
    clearGridDrag();
  };

  const toolSwitcher = selectedTool ? (
    <ToolSwitcher
      key={selectedTool.id}
      currentId={selectedTool.id}
      tools={sortedRows
        .slice(pinnedCount)
        .filter(
          row => surface !== 'tab' || (row.plugin?.displayMode ?? row.displayMode) !== 'popup',
        )}
    />
  ) : null;

  if (selectedTool?.kind === 'plugin' && selectedTool.tool) {
    const ActiveSandboxToolPage = loadedSandboxToolPage ?? LazySandboxToolPage;
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-primary">
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <ToolOpening
                key={selectedTool.id}
                onBack={directEntry ? undefined : closeSelectedTool}
                title={localizeToolboxMetadata(selectedTool.tool).title}
                headerActions={toolSwitcher}
              />
            }
          >
            <ActiveSandboxToolPage
              key={`${selectedTool.id}:${selectedTool.tool.page.type === 'hosted' ? selectedTool.tool.page.url : selectedTool.tool.page.hash}:${selectedTool.revision ?? 0}`}
              agent={selectedTool.tool.agent}
              permissions={selectedTool.tool.permissions}
              skillUpdate={selectedTool.tool.skillUpdate}
              embedded
              initialHtml={selectedTool.html}
              headerActions={
                <>
                  {pendingToolUpdate?.id === selectedTool.id && (
                    <button
                      type="button"
                      className="rounded p-1 text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                      title={t('toolboxPageUpdateReady')}
                      aria-label={t('toolboxPageUpdateReady')}
                      onClick={() => {
                        const updated = pendingToolUpdate.tool;
                        setPendingToolUpdate(null);
                        if (updated.displayMode === 'tab') {
                          void openSelectedToolInTab({ ...selectedTool, tool: updated });
                        } else if (updated.displayMode === 'popup' && surface === 'tab') {
                          setSelectedTool(null);
                          showToast(t('toolboxPopupOnly'), 'error');
                        } else {
                          setSelectedTool({
                            ...selectedTool,
                            title: localizeToolboxMetadata(updated).title,
                            tool: updated,
                            html: pendingToolUpdate.html,
                            revision: (selectedTool.revision ?? 0) + 1,
                          });
                        }
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {toolSwitcher}
                </>
              }
              onBack={directEntry ? undefined : closeSelectedTool}
              onOpenInTab={
                selectedTool.tool.displayMode === 'popup'
                  ? undefined
                  : () => void openSelectedToolInTab()
              }
              onQueryChange={setSelectedToolQuery}
              page={selectedTool.tool.page}
              query={selectedToolQuery}
              title={localizeToolboxMetadata(selectedTool.tool).title}
              toolId={selectedTool.id}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (selectedTool?.kind === 'plugin') {
    return (
      <ToolOpening
        key={selectedTool.id}
        onBack={directEntry ? undefined : closeSelectedTool}
        title={selectedTool.title}
        headerActions={toolSwitcher}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-primary">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-toolbar px-2 py-1.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="shrink-0 text-xs font-medium text-text-primary">{t('toolboxTitle')}</h2>
          <p className="truncate text-3xs text-text-secondary">{t('toolboxDescription')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setInstallDialogOpen(true)}
            className="flex h-5.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-2xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
            title={t('toolboxInstallTools')}
            aria-label={t('toolboxInstallTools')}
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            {toolsLoaded &&
              (tools.length === 0 || sortedRows.length <= pinnedCount) &&
              t('toolboxInstallTools')}
          </button>
          <button
            type="button"
            onClick={() => setSortDialogOpen(true)}
            className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
            title={t('toolboxSort')}
            aria-label={t('toolboxSort')}
          >
            <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void loadTools('all')}
            disabled={loading}
            className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-default disabled:opacity-50"
            title={t('toolboxRefresh')}
            aria-label={t('toolboxRefresh')}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${manualRefreshing || showLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <div
        data-testid="toolbox-grid-area"
        data-unpin-ready={isIncomingHeaderDrag ? 'true' : undefined}
        data-unpin-active={isIncomingHeaderDrag && isDragOverGridArea ? 'true' : undefined}
        onDragOver={handleGridAreaDragOver}
        onDragLeave={handleGridAreaDragLeave}
        onDrop={handleGridAreaDrop}
        className={`relative flex min-h-0 flex-1 flex-col overflow-hidden transition-colors ${
          isIncomingHeaderDrag
            ? isDragOverGridArea
              ? 'bg-accent-blue/[0.06] ring-1 ring-inset ring-accent-blue/50'
              : 'bg-accent-blue/[0.03] ring-1 ring-inset ring-accent-blue/25'
            : 'bg-bg-secondary/40'
        }`}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          <ul
            ref={gridListRef}
            className="grid shrink-0 grid-cols-1 gap-2 p-2.5 sm:grid-cols-2 empty:hidden"
          >
            {gridRows.map((row, index) => (
              <ToolRow
                key={row.id}
                id={row.id}
                title={row.title}
                description={row.description}
                icon={row.icon}
                unread={Boolean(row.id.startsWith('plugin:') && unreadToolIds?.includes(row.id))}
                onClick={row.onClick}
                draggable
                isDragging={draggedToolboxId === row.id}
                dropIndicator={resolveCardDropIndicator(index)}
                onDragStart={event => handleCardDragStart(event, row.id)}
                onDragOver={event => handleCardDragOver(event, index)}
                onDragEnd={clearGridDrag}
                pluginActions={
                  row.plugin
                    ? {
                        busy: Boolean(busyPlugin),
                        canUpdate: Boolean(row.plugin.skillUpdate),
                        skillEnabled: row.plugin.skillEnabled,
                        togglingSkill:
                          busyPlugin?.id === row.plugin.id && busyPlugin.action === 'skill',
                        onToggleSkill: () => void managePlugin(row.plugin!, 'skill'),
                        updatePhase:
                          busyPlugin?.id === row.plugin.id &&
                          (busyPlugin.action === 'checking' || busyPlugin.action === 'updating')
                            ? busyPlugin.action
                            : undefined,
                        uninstalling:
                          busyPlugin?.id === row.plugin.id && busyPlugin?.action === 'uninstall',
                        onUpdate: () => void managePlugin(row.plugin!, 'update'),
                        onUninstall: () => void managePlugin(row.plugin!, 'uninstall'),
                      }
                    : undefined
                }
              />
            ))}
          </ul>

          {!loading && sortedRows.length <= pinnedCount && (
            <div
              data-testid="toolbox-empty-state"
              className={`flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-6 text-center transition-colors ${
                isIncomingHeaderDrag && isDragOverGridArea
                  ? 'm-2.5 rounded-lg border border-dashed border-accent-blue/60 bg-bg-primary/60'
                  : ''
              }`}
            >
              <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-bg-primary text-text-secondary">
                <Wrench className="h-4 w-4" aria-hidden="true" />
              </div>
              <p className="text-xs font-medium text-text-primary">
                {tools.length === 0 ? t('toolboxNoInstalledTools') : t('toolboxAllToolsInHeader')}
              </p>
              <p className="mt-1 max-w-xs text-2xs leading-relaxed text-text-secondary">
                {tools.length === 0
                  ? t('toolboxNoInstalledToolsHint')
                  : t('toolboxAllToolsInHeaderHint')}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {tools.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSortDialogOpen(true)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-bg-primary px-2.5 text-2xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent-blue"
                  >
                    <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('toolboxSort')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInstallDialogOpen(true)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-blue-600 px-2.5 text-2xs font-medium text-white transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-accent-blue"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('toolboxInstallTools')}
                </button>
              </div>
            </div>
          )}

          {showLoading && tools.length === 0 && (
            <div
              role="status"
              className="flex items-center gap-2 border-b border-border px-3 py-2 text-3xs text-text-secondary"
            >
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {t('toolboxLoading')}
            </div>
          )}
        </div>

        {isIncomingHeaderDrag && (
          <div
            data-testid="toolbox-unpin-hint"
            aria-live="polite"
            className={`pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3 py-1 text-2xs font-medium shadow-sm transition-colors ${
              isDragOverGridArea
                ? 'border-accent-blue bg-bg-primary text-accent-blue'
                : 'border-border bg-bg-primary/95 text-text-secondary'
            }`}
          >
            <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {isDragOverGridArea ? t('toolboxDropToRemoveActive') : t('toolboxDropToRemoveHint')}
            </span>
          </div>
        )}
      </div>
      <Modal
        isOpen={installDialogOpen}
        onClose={() => setInstallDialogOpen(false)}
        size="default"
        ariaLabel={t('toolboxInstallTools')}
        contentStyle={{ maxWidth: 600, maxHeight: 'min(480px, calc(100vh - 32px))' }}
      >
        <ModalHeader
          title={
            <span className="inline-flex items-center gap-2">
              {t('toolboxInstallTools')}
              <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {catalogEnabled && catalog.tools !== null && catalog.loading && (
                  <span role="status" aria-label={t('toolboxCatalogRefreshing')}>
                    <LoaderCircle
                      className="h-3.5 w-3.5 animate-spin text-text-secondary"
                      aria-hidden="true"
                    />
                  </span>
                )}
              </span>
            </span>
          }
          onClose={() => setInstallDialogOpen(false)}
        />
        <ModalContent>
          {nativeHostUpdate &&
          !catalog.loading &&
          !installableTools.some(tool => Boolean(tool.hostedUrl)) ? (
            <NativeHostUpdateGuide
              context="toolbox"
              update={nativeHostUpdate}
              retry={reconnectNativeHost}
            />
          ) : (
            <>
              {nativeHostUpdate && (
                <div className="mb-3 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-text">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 leading-4">{t('toolboxHostedModeBanner')}</p>
                    <button
                      type="button"
                      onClick={() => setShowLocalGuide(open => !open)}
                      className="shrink-0 cursor-pointer rounded border border-warning-border bg-bg-primary px-2 py-0.5 text-3xs font-medium text-warning-btn transition-colors hover:bg-bg-hover"
                    >
                      {t('toolboxSetupLocalService')}
                    </button>
                  </div>
                  {showLocalGuide && (
                    <div className="mt-2 border-t border-warning-border/60 pt-2">
                      <NativeHostUpdateGuide
                        context="toolbox"
                        update={nativeHostUpdate}
                        retry={reconnectNativeHost}
                      />
                    </div>
                  )}
                </div>
              )}
              {(!toolsLoaded || (catalog.tools === null && catalog.loading)) && (
                <p role="status" className="py-4 text-center text-xs text-text-secondary">
                  {t('toolboxLoading')}
                </p>
              )}
              {toolsLoaded &&
                !loading &&
                !catalog.loading &&
                catalog.tools === null &&
                catalog.failed && (
                  <div role="alert" className="py-4 text-center text-xs text-text-secondary">
                    <p>{t('toolboxCatalogLoadFailed')}</p>
                    <button
                      type="button"
                      onClick={catalog.retry}
                      className="mt-2 cursor-pointer rounded border border-border px-3 py-1 hover:bg-bg-hover"
                    >
                      {t('retry')}
                    </button>
                  </div>
                )}
              {toolsLoaded &&
                !catalog.loading &&
                catalog.tools?.length === 0 &&
                installableSections.length === 0 && (
                  <p className="py-4 text-center text-xs text-text-secondary">
                    {t('toolboxCatalogEmpty')}
                  </p>
                )}
              {toolsLoaded && catalog.tools !== null && (
                <div className="space-y-3">
                  {installableSections.map(
                    ({
                      key,
                      sourceId,
                      title,
                      tooltip,
                      pendingPriority,
                      tools: availableTools,
                      unavailable,
                      conflicts,
                    }) => {
                      const showUnavailable = Boolean(unavailable);
                      if (
                        availableTools.length === 0 &&
                        !showUnavailable &&
                        conflicts.length === 0
                      ) {
                        return null;
                      }
                      return (
                        <section key={key} aria-label={title}>
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <h3
                              className="min-w-0 truncate text-3xs text-text-secondary"
                              title={tooltip}
                            >
                              {title}
                            </h3>
                            {showUnavailable && unavailable && (
                              <div
                                role="alert"
                                className="flex shrink-0 items-center gap-1.5 text-3xs text-text-secondary"
                              >
                                <span>
                                  {unavailable.usingCache
                                    ? t('toolboxCatalogSourceCached')
                                    : t('toolboxCatalogSourceFailed')}
                                </span>
                                <button
                                  type="button"
                                  onClick={catalog.retry}
                                  className="cursor-pointer rounded border border-border px-1.5 py-0.5 leading-none hover:bg-bg-hover hover:text-text-primary"
                                >
                                  {t('retry')}
                                </button>
                              </div>
                            )}
                          </div>
                          {conflicts.length > 0 && (
                            <div
                              role="alert"
                              className="mb-1.5 space-y-0.5 text-3xs text-text-secondary"
                            >
                              {conflicts.map((issue, index) => (
                                <p key={`${issue.plugin ?? ''}:${index}`}>
                                  {t('toolboxCatalogConflict', issue.plugin ?? '')}
                                </p>
                              ))}
                            </div>
                          )}
                          {availableTools.length > 0 && (
                            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {availableTools.map(tool => {
                                const matched = tools.find(
                                  candidate =>
                                    candidate.id === tool.id || candidate.plugin === tool.plugin,
                                );
                                return (
                                  <InstallableToolRow
                                    key={tool.id}
                                    tool={tool}
                                    catalogSourceId={sourceId}
                                    localInstalled={Boolean(matched && matched.hasLocal !== false)}
                                    hostedInstalled={Boolean(matched && matched.hasHosted)}
                                    nativeHostUnavailable={
                                      !nativeHostAvailable || Boolean(nativeHostUpdate)
                                    }
                                    phase={
                                      installQueue?.installing === tool.id
                                        ? 'installing'
                                        : installQueue?.queued.includes(tool.id)
                                          ? 'queued'
                                          : undefined
                                    }
                                    disabled={loading || pendingPriority}
                                    onInstallLocal={installTool}
                                    onInstallHosted={installHosted}
                                    onShowLocalGuide={() => {
                                      if (nativeHostUpdate) setShowLocalGuide(true);
                                      else void reconnectNativeHost();
                                    }}
                                  />
                                );
                              })}
                            </ul>
                          )}
                        </section>
                      );
                    },
                  )}
                </div>
              )}
            </>
          )}
        </ModalContent>
      </Modal>
      <Modal
        isOpen={sortDialogOpen}
        onClose={() => setSortDialogOpen(false)}
        size="default"
        ariaLabel={t('toolboxSort')}
        contentStyle={{ maxWidth: 420, maxHeight: 'min(480px, calc(100vh - 24px))' }}
      >
        <ModalHeader
          title={t('toolboxSort')}
          onClose={() => setSortDialogOpen(false)}
          actions={
            <button
              type="button"
              onClick={resetToolOrder}
              disabled={toolOrder.length === 0 && pinnedCount === DEFAULT_PINNED_TOOL_COUNT}
              className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-default disabled:opacity-40"
              title={t('toolboxSortReset')}
              aria-label={t('toolboxSortReset')}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          }
        />
        <ModalContent>
          <ToolOrderList
            tools={sortedRows}
            pinnedCount={pinnedCount}
            onOrderChange={updateToolOrder}
            onPinnedCountChange={updatePinnedCount}
          />
        </ModalContent>
      </Modal>
    </div>
  );
}
