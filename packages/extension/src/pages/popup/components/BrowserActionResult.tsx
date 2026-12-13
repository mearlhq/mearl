import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  LoaderCircle,
  MousePointer2,
  Search,
  Terminal,
  Type,
  X,
} from 'lucide-react';
import type { BrowserInstanceInvokeAction, TabInfo } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { JsonTree } from '../../panel/components/json-tree/JsonTree';
import { copyToClipboard } from '../../panel/utils/clipboard';
import { t } from '../../panel/utils/i18n';
import {
  extractScreenshotPreview,
  extractSnapshotPreview,
  extractTabListPreview,
} from './browserActionCatalog';

export interface BrowserActionExecution {
  id: string;
  specId: string;
  action: BrowserInstanceInvokeAction;
  label: string;
  payload: Record<string, unknown>;
  command: string;
  ok: boolean;
  result?: unknown;
  error?: string;
  durationMs: number;
  timestamp: number;
}

type ResultViewMode = 'preview' | 'snapshot' | 'list' | 'tree' | 'raw';

const MAX_RAW_DISPLAY_CHARS = 120_000;
const FOCUS_RING = 'focus-visible:ring-1 focus-visible:ring-accent-blue';

interface BrowserActionResultProps {
  execution: BrowserActionExecution | null;
  running: boolean;
  expanded: boolean;
  selectedTabId: number | null;
  onToggleExpanded: () => void;
  onSelectTab: (tabId: number) => void;
  onUseRef?: (ref: string, targetAction: 'page_click' | 'page_type') => void;
}

function formatByteSize(bytes: number | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function defaultViewMode(
  hasScreenshot: boolean,
  hasSnapshot: boolean,
  hasTabList: boolean,
): ResultViewMode {
  if (hasScreenshot) return 'preview';
  if (hasSnapshot) return 'snapshot';
  if (hasTabList) return 'list';
  return 'tree';
}

function dataUrlToBlob(dataUrl: string, fallbackMimeType: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/i.exec(dataUrl);
  if (!match) return new Blob([], { type: fallbackMimeType });
  const mimeType = match[1] || fallbackMimeType;
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? '';
  if (!isBase64) return new Blob([decodeURIComponent(payload)], { type: mimeType });
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export function BrowserActionResult({
  execution,
  running,
  expanded,
  selectedTabId,
  onToggleExpanded,
  onSelectTab,
  onUseRef,
}: BrowserActionResultProps) {
  const screenshot = useMemo(
    () => (execution?.ok ? extractScreenshotPreview(execution.result) : null),
    [execution],
  );
  const snapshot = useMemo(
    () => (execution?.ok ? extractSnapshotPreview(execution.result) : null),
    [execution],
  );
  const tabList = useMemo(
    () => (execution?.ok ? extractTabListPreview(execution.result) : null),
    [execution],
  );

  const [viewPreference, setViewPreference] = useState<{
    executionId: string;
    mode: ResultViewMode;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [snapshotFilter, setSnapshotFilter] = useState('');

  const copiedTimerRef = useRef<number | null>(null);
  const copiedCommandTimerRef = useRef<number | null>(null);
  const blobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    setSnapshotFilter('');
    setCopied(false);
    setCopiedCommand(false);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    if (copiedCommandTimerRef.current !== null) {
      window.clearTimeout(copiedCommandTimerRef.current);
      copiedCommandTimerRef.current = null;
    }
  }, [execution?.id]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (copiedCommandTimerRef.current !== null) {
        window.clearTimeout(copiedCommandTimerRef.current);
      }
      for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
      blobUrlsRef.current = [];
    };
  }, []);

  const rawJson = useMemo(() => {
    if (!execution?.ok) return '';
    try {
      return JSON.stringify(execution.result ?? null, null, 2);
    } catch {
      return String(execution.result);
    }
  }, [execution]);

  const truncatedRawJson = useMemo(() => {
    if (rawJson.length <= MAX_RAW_DISPLAY_CHARS) return rawJson;
    const omitted = rawJson.length - MAX_RAW_DISPLAY_CHARS;
    return `${rawJson.slice(0, MAX_RAW_DISPLAY_CHARS)}\n${t('browserConsoleRawTruncated', String(omitted))}`;
  }, [rawJson]);

  const filteredSnapshotText = useMemo(() => {
    if (!snapshot) return '';
    const query = snapshotFilter.trim().toLowerCase();
    if (!query) return snapshot.snapshot;
    return snapshot.snapshot
      .split('\n')
      .filter(line => line.toLowerCase().includes(query))
      .join('\n');
  }, [snapshot, snapshotFilter]);

  const handleCopyJson = async () => {
    if (!execution) return;
    const text = execution.ok ? rawJson : (execution.error ?? '');
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (!ok) return;
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    setCopied(true);
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1800);
  };

  const handleCopyCommand = async () => {
    if (!execution?.command) return;
    const ok = await copyToClipboard(execution.command);
    if (!ok) return;
    if (copiedCommandTimerRef.current !== null) {
      window.clearTimeout(copiedCommandTimerRef.current);
    }
    setCopiedCommand(true);
    copiedCommandTimerRef.current = window.setTimeout(() => {
      setCopiedCommand(false);
      copiedCommandTimerRef.current = null;
    }, 1800);
  };

  const handleDownloadScreenshot = () => {
    if (!screenshot) return;
    const link = document.createElement('a');
    link.href = screenshot.dataUrl;
    link.download = `mearl-screenshot-${Date.now()}.${screenshot.format}`;
    link.click();
  };

  const handleOpenScreenshot = () => {
    if (!screenshot) return;
    // Chromium blocks top-level navigation to data: URLs; use a Blob URL instead.
    const blob = dataUrlToBlob(screenshot.dataUrl, `image/${screenshot.format}`);
    const blobUrl = URL.createObjectURL(blob);
    blobUrlsRef.current.push(blobUrl);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
      blobUrlsRef.current = blobUrlsRef.current.filter(url => url !== blobUrl);
    }, 60_000);
  };

  const availableModes: Array<{ id: ResultViewMode; label: string }> = [];
  if (screenshot) availableModes.push({ id: 'preview', label: t('browserConsoleViewPreview') });
  if (snapshot) availableModes.push({ id: 'snapshot', label: t('browserConsoleViewSnapshot') });
  if (tabList) availableModes.push({ id: 'list', label: t('browserConsoleViewList') });
  availableModes.push({ id: 'tree', label: t('browserConsoleViewTree') });
  availableModes.push({ id: 'raw', label: t('browserConsoleViewRaw') });

  const autoMode = defaultViewMode(Boolean(screenshot), Boolean(snapshot), Boolean(tabList));
  const preferredMode =
    viewPreference && viewPreference.executionId === execution?.id ? viewPreference.mode : autoMode;
  const effectiveMode = availableModes.some(mode => mode.id === preferredMode)
    ? preferredMode
    : availableModes[0].id;

  const isStructuredJson =
    execution?.ok && execution.result !== null && typeof execution.result === 'object';

  const toggleLabel = expanded
    ? t('browserConsoleResultCollapse')
    : t('browserConsoleResultExpand');

  return (
    <div
      className={clsx(
        'flex flex-col overflow-hidden',
        expanded ? 'min-h-0 flex-1' : 'shrink-0 border-t border-border',
      )}
    >
      {/* Result status & toolbar */}
      <div
        className={clsx(
          'relative flex items-center justify-between gap-2 bg-bg-secondary/60 px-2.5 py-1',
          expanded && 'border-b border-border',
        )}
      >
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          title={toggleLabel}
          className={clsx(
            'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded py-0.5 text-left transition-colors hover:text-text-primary',
            FOCUS_RING,
          )}
        >
          {running ? (
            <span className="inline-flex items-center gap-1 text-2xs text-blue-600 dark:text-blue-400">
              <LoaderCircle className="h-3 w-3 animate-spin" />
              <span>{t('browserConsoleRunning')}</span>
            </span>
          ) : execution ? (
            execution.ok ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-medium text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3 w-3" />
                <span>{t('browserConsoleResultSuccess')}</span>
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-medium text-red-600 dark:text-red-400">
                <AlertCircle className="h-3 w-3" />
                <span>{t('browserConsoleResultFailed')}</span>
              </span>
            )
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-2xs text-text-secondary">
              <Terminal className="h-3 w-3" aria-hidden="true" />
              <span className="font-medium text-text-primary">
                {t('browserConsoleResultTitle')}
              </span>
              <span className="text-3xs text-text-secondary">
                · {t('browserConsoleResultIdle')}
              </span>
            </span>
          )}
          {execution && (
            <span className="shrink-0 font-mono text-3xs text-text-secondary/80">
              {execution.durationMs}ms
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {expanded && execution?.ok && availableModes.length > 1 && (
            <div className="flex h-6 items-center rounded border border-border bg-bg-secondary p-0.5">
              {availableModes.map(mode => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() =>
                    execution && setViewPreference({ executionId: execution.id, mode: mode.id })
                  }
                  className={clsx(
                    'flex h-full cursor-pointer items-center rounded-sm px-1.5 text-3xs transition-colors',
                    FOCUS_RING,
                    effectiveMode === mode.id
                      ? 'bg-bg-primary font-medium text-text-primary shadow-2xs dark:bg-bg-hover'
                      : 'text-text-secondary hover:text-text-primary',
                  )}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          )}

          {execution && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyCommand()}
                title={copiedCommand ? t('browserConsoleCopied') : t('browserConsoleCopyCommand')}
                aria-label={t('browserConsoleCopyCommand')}
                className={clsx(
                  'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                  FOCUS_RING,
                )}
              >
                {copiedCommand ? (
                  <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
                ) : (
                  <Terminal className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                title={copied ? t('browserConsoleCopied') : t('browserConsoleCopyJson')}
                aria-label={t('browserConsoleCopyJson')}
                className={clsx(
                  'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                  FOCUS_RING,
                )}
              >
                {copied ? (
                  <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleExpanded}
            aria-expanded={expanded}
            aria-label={toggleLabel}
            title={toggleLabel}
            className={clsx(
              'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
              FOCUS_RING,
            )}
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Result body */}
      {expanded && (
        <div
          className={clsx(
            'min-h-0 flex-1 overflow-auto p-2.5 transition-opacity',
            running && execution && 'opacity-60',
          )}
        >
          {!execution && !running ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <Terminal className="mb-1.5 h-5 w-5 text-text-secondary/40" />
              <div className="text-xs font-medium text-text-primary">
                {t('browserConsoleResultEmptyTitle')}
              </div>
              <p className="mt-1 max-w-xs text-3xs leading-4 text-text-secondary">
                {t('browserConsoleResultEmptyHint')}
              </p>
            </div>
          ) : !execution ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-text-secondary">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              <span>{t('browserConsoleRunning')}</span>
            </div>
          ) : !execution.ok ? (
            <div
              role="alert"
              className="rounded border border-red-200 bg-red-50 p-2.5 text-2xs leading-relaxed text-red-700 select-text whitespace-pre-wrap break-words dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
            >
              {execution.error}
            </div>
          ) : effectiveMode === 'preview' && screenshot ? (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-3xs text-text-secondary">
                <div className="flex items-center gap-2 font-mono">
                  {screenshot.width && screenshot.height && (
                    <span>
                      {screenshot.width} × {screenshot.height}
                    </span>
                  )}
                  <span className="uppercase">{screenshot.format}</span>
                  {formatByteSize(screenshot.size) && (
                    <span>{formatByteSize(screenshot.size)}</span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleOpenScreenshot}
                    className={clsx(
                      'flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-bg-secondary px-2 text-3xs text-text-primary hover:bg-bg-hover',
                      FOCUS_RING,
                    )}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t('browserConsoleOpenImage')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadScreenshot}
                    className={clsx(
                      'flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-bg-secondary px-2 text-3xs text-text-primary hover:bg-bg-hover',
                      FOCUS_RING,
                    )}
                  >
                    <Download className="h-3 w-3" />
                    <span>{t('browserConsoleDownloadImage')}</span>
                  </button>
                </div>
              </div>
              <div className="flex min-h-28 flex-1 items-center justify-center overflow-hidden rounded border border-border bg-bg-hover/70 p-2.5">
                <img
                  src={screenshot.dataUrl}
                  alt={screenshot.title || execution.action}
                  onClick={handleOpenScreenshot}
                  className="max-h-full max-w-full cursor-pointer rounded border border-border object-contain shadow-xs"
                />
              </div>
            </div>
          ) : effectiveMode === 'snapshot' && snapshot ? (
            <div className="flex h-full min-h-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-36 flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-text-secondary" />
                  <input
                    type="text"
                    value={snapshotFilter}
                    onChange={event => setSnapshotFilter(event.target.value)}
                    placeholder={t('browserConsoleSnapshotFilter')}
                    className="h-6 w-full rounded border border-border bg-bg-primary pl-6 pr-6 text-2xs text-text-primary placeholder:text-text-secondary/75 focus-visible:border-accent-blue focus-visible:ring-1 focus-visible:ring-accent-blue"
                  />
                  {snapshotFilter && (
                    <button
                      type="button"
                      onClick={() => setSnapshotFilter('')}
                      aria-label={t('cancel')}
                      className={clsx(
                        'absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded text-text-secondary hover:text-text-primary',
                        FOCUS_RING,
                      )}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 font-mono text-3xs text-text-secondary">
                  {snapshot.mode && <span>{snapshot.mode}</span>}
                  {typeof snapshot.outputNodeCount === 'number' && (
                    <span>
                      {t('browserConsoleSnapshotNodes', String(snapshot.outputNodeCount))}
                    </span>
                  )}
                  {snapshot.truncated && (
                    <span className="rounded-sm bg-amber-500/15 px-1 text-amber-700 dark:text-amber-300">
                      {t('browserConsoleSnapshotTruncated')}
                    </span>
                  )}
                </div>
              </div>

              {onUseRef && snapshot.refs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 font-mono text-3xs text-text-secondary">@ref</span>
                  {snapshot.refs.slice(0, 12).map(ref => {
                    const hint = snapshot.refHints[ref];
                    const clickLabel = `${t('browserConsoleSnapshotUseClick')} ${ref}`;
                    const typeLabel = `${t('browserConsoleSnapshotUseType')} ${ref}`;
                    return (
                      <span
                        key={ref}
                        title={hint || ref}
                        className="inline-flex items-center overflow-hidden rounded border border-border bg-bg-primary font-mono text-3xs"
                      >
                        <span className="px-1.5 py-0.5 text-text-primary">{ref}</span>
                        <button
                          type="button"
                          onClick={() => onUseRef(ref, 'page_click')}
                          title={hint ? `${clickLabel} · ${hint}` : clickLabel}
                          aria-label={clickLabel}
                          className={clsx(
                            'cursor-pointer border-l border-border px-1.5 py-0.5 text-text-secondary hover:bg-bg-hover hover:text-blue-600 focus-visible:ring-inset dark:hover:text-blue-400',
                            FOCUS_RING,
                          )}
                        >
                          <MousePointer2 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseRef(ref, 'page_type')}
                          title={hint ? `${typeLabel} · ${hint}` : typeLabel}
                          aria-label={typeLabel}
                          className={clsx(
                            'cursor-pointer border-l border-border px-1.5 py-0.5 text-text-secondary hover:bg-bg-hover hover:text-blue-600 focus-visible:ring-inset dark:hover:text-blue-400',
                            FOCUS_RING,
                          )}
                        >
                          <Type className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              <pre className="min-h-0 flex-1 overflow-auto rounded border border-border bg-bg-secondary/40 p-2 font-mono text-2xs leading-4 text-text-primary select-text whitespace-pre-wrap break-words">
                {filteredSnapshotText || '—'}
              </pre>
            </div>
          ) : effectiveMode === 'list' && tabList ? (
            <div className="divide-y divide-border rounded border border-border bg-bg-primary">
              {tabList.length === 0 ? (
                <div className="p-3 text-center text-2xs text-text-secondary">
                  {t('browserConsoleTabEmpty')}
                </div>
              ) : (
                tabList.map((tab: TabInfo) => {
                  const isSelected = tab.tabId === selectedTabId;
                  return (
                    <button
                      key={tab.tabId}
                      type="button"
                      onClick={() => onSelectTab(tab.tabId)}
                      title={t('browserConsoleSelectTab')}
                      className={clsx(
                        'flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-bg-hover',
                        FOCUS_RING,
                        isSelected && 'bg-bg-selected',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 font-mono text-3xs text-text-secondary">
                            #{tab.tabId}
                          </span>
                          <span className="truncate text-2xs font-medium text-text-primary">
                            {tab.title || tab.url || `Tab ${tab.tabId}`}
                          </span>
                          {tab.active && (
                            <span className="shrink-0 rounded-sm bg-green-500/15 px-1 text-3xs text-green-700 dark:text-green-400">
                              {t('browserConsoleTabActive')}
                            </span>
                          )}
                        </div>
                        {tab.url && (
                          <div className="mt-0.5 truncate font-mono text-3xs text-text-secondary">
                            {tab.url}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <span className="shrink-0 rounded-sm bg-blue-600/10 px-1.5 py-0.5 text-3xs text-blue-600 dark:text-blue-400">
                          {t('browserConsoleSelectedTabBadge')}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          ) : effectiveMode === 'tree' && isStructuredJson ? (
            <div className="font-mono text-2xs">
              <JsonTree data={execution.result} defaultExpandDepth={2} />
            </div>
          ) : (
            <pre className="rounded border border-border bg-bg-secondary/40 p-2 font-mono text-2xs leading-4 text-text-primary select-text whitespace-pre-wrap break-words">
              {truncatedRawJson}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
