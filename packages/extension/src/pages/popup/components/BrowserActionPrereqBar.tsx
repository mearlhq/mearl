import { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, LoaderCircle, RefreshCw, ScanSearch, Sparkles } from 'lucide-react';
import type { BrowserInstanceInvokeAction, ControlSessionInfo, TabInfo } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { t } from '../../panel/utils/i18n';
import {
  extractSnapshotPreview,
  type BrowserActionFormValues,
  type BrowserActionSpec,
} from './browserActionCatalog';

export interface PrereqRefItem {
  ref: string;
  hint?: string;
}

export interface PrereqRuleItem {
  id: number;
  label: string;
}

export interface PrereqCache {
  refsByTab: Record<number, PrereqRefItem[]>;
  webMcpByTab: Record<number, PrereqRefItem[]>;
  checkpointByTab: Record<number, string>;
  nextCursorByKey: Record<string, string>;
  apisByTab: Record<number, string[]>;
  rules: PrereqRuleItem[];
  sessions: ControlSessionInfo[];
  recordingId: string | null;
}

export function createEmptyPrereqCache(): PrereqCache {
  return {
    refsByTab: {},
    webMcpByTab: {},
    checkpointByTab: {},
    nextCursorByKey: {},
    apisByTab: {},
    rules: [],
    sessions: [],
    recordingId: null,
  };
}

export function extractWebMcpTools(result: unknown): PrereqRefItem[] {
  const snapshot = extractSnapshotPreview(result);
  if (!snapshot) return [];
  const items: PrereqRefItem[] = [];
  const seen = new Set<string>();
  for (const line of snapshot.snapshot.split('\n')) {
    const matches = line.match(/webmcp:[0-9a-f-]{36}/gi);
    if (!matches) continue;
    const hint = line.replace(/^\s*-\s*/, '').trim();
    for (const ref of matches) {
      if (seen.has(ref)) continue;
      seen.add(ref);
      items.push({ ref, hint });
    }
  }
  return items;
}

export function extractApiNames(result: unknown): string[] {
  if (!result || typeof result !== 'object') return [];
  const record = result as Record<string, unknown>;
  const candidates: unknown[] = [];
  if (Array.isArray(record.requests)) candidates.push(...record.requests);
  if (Array.isArray(record.mocks)) candidates.push(...record.mocks);
  if (Array.isArray(result)) candidates.push(...result);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const raw =
      (typeof entry.apiName === 'string' && entry.apiName) ||
      (typeof entry.api === 'string' && entry.api) ||
      (typeof entry.name === 'string' && entry.name) ||
      (typeof entry.url === 'string' && entry.url) ||
      '';
    if (!raw) continue;
    let label = raw;
    if (/^https?:\/\//i.test(raw)) {
      try {
        const parsed = new URL(raw);
        label = `${parsed.pathname}`;
      } catch {
        label = raw;
      }
    }
    if (!seen.has(label)) {
      seen.add(label);
      names.push(label);
    }
  }
  return names.slice(0, 14);
}

export function extractRulesList(result: unknown): PrereqRuleItem[] {
  if (!result || typeof result !== 'object') return [];
  const record = result as Record<string, unknown>;
  if (!Array.isArray(record.rules)) return [];
  const items: PrereqRuleItem[] = [];
  for (const entry of record.rules) {
    if (!entry || typeof entry !== 'object') continue;
    const rule = entry as Record<string, unknown>;
    const id =
      typeof rule.id === 'number' ? rule.id : typeof rule.ruleId === 'number' ? rule.ruleId : null;
    if (id === null) continue;
    const actionType =
      typeof rule.actionType === 'string'
        ? rule.actionType
        : typeof (rule.action as { type?: unknown } | undefined)?.type === 'string'
          ? String((rule.action as { type: string }).type)
          : '';
    const filter =
      typeof rule.filter === 'string'
        ? rule.filter
        : typeof (rule.condition as { urlFilter?: unknown } | undefined)?.urlFilter === 'string'
          ? String((rule.condition as { urlFilter: string }).urlFilter)
          : typeof rule.description === 'string'
            ? rule.description
            : '';
    const summary = [actionType, filter].filter(Boolean).join(' ');
    items.push({ id, label: summary ? `#${id} · ${summary}` : `#${id}` });
  }
  return items.slice(0, 14);
}

const REF_HELPER_SPECS = new Set([
  'page_click',
  'page_type',
  'page_hover',
  'page_drag',
  'page_inspect',
]);

const CHECKPOINT_SPECS = new Set(['get_requests', 'get_logs', 'get_events']);

const FOCUS_RING = 'focus-visible:ring-1 focus-visible:ring-accent-blue';
const HELPER_BTN = clsx(
  'inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-border bg-bg-secondary/70 px-2 text-3xs font-medium text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-50',
  FOCUS_RING,
);
const CHIP_BTN = clsx(
  'inline-block max-w-44 cursor-pointer truncate rounded border border-border bg-bg-primary px-1.5 py-0.5 align-middle font-mono text-3xs text-text-primary transition-colors hover:border-accent-blue hover:bg-bg-hover',
  FOCUS_RING,
);

interface BrowserActionPrereqBarProps {
  spec: BrowserActionSpec;
  values: BrowserActionFormValues;
  selectedTabId: number | null;
  tabs: readonly TabInfo[];
  cache: PrereqCache;
  onChangeValue: (name: string, value: string | boolean) => void;
  onInvokeHelper: (
    action: BrowserInstanceInvokeAction,
    payload: Record<string, unknown>,
  ) => Promise<unknown>;
  onQuickRun: (payload: Record<string, unknown>) => Promise<void>;
}

export function hasPrereqBar(
  spec: BrowserActionSpec,
  values: BrowserActionFormValues,
  selectedTabId: number | null,
  tabs: readonly TabInfo[],
  cache: PrereqCache,
): boolean {
  if (REF_HELPER_SPECS.has(spec.id) && selectedTabId !== null) return true;
  if (spec.id === 'page_call_tool' && selectedTabId !== null) return true;
  if (CHECKPOINT_SPECS.has(spec.id) && selectedTabId !== null) return true;
  if (spec.id === 'set_mock' && selectedTabId !== null) return true;
  if (spec.id === 'set_rule' && values.enabled === false) return true;
  if (spec.id === 'session_manage' && values.operation !== 'new') return true;
  if (spec.id === 'page_record' && Boolean(cache.recordingId)) return true;
  if (spec.id === 'tab_group' && tabs.length > 0) return true;
  return false;
}

export function BrowserActionPrereqBar({
  spec,
  values,
  selectedTabId,
  tabs,
  cache,
  onChangeValue,
  onInvokeHelper,
  onQuickRun,
}: BrowserActionPrereqBarProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    tone: 'muted' | 'success' | 'error';
  } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runHelper = async (
    key: string,
    action: BrowserInstanceInvokeAction,
    payload: Record<string, unknown>,
    onSuccess?: (result: unknown) => void,
  ) => {
    setBusyKey(key);
    setNotice(null);
    try {
      const result = await onInvokeHelper(action, payload);
      if (!mountedRef.current) return;
      onSuccess?.(result);
    } catch (cause) {
      if (!mountedRef.current) return;
      setNotice({ text: cause instanceof Error ? cause.message : String(cause), tone: 'error' });
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const renderNotice = () =>
    notice ? (
      <span
        className={clsx(
          'text-3xs',
          notice.tone === 'success'
            ? 'text-green-600 dark:text-green-400'
            : notice.tone === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-text-secondary',
        )}
      >
        {notice.text}
      </span>
    ) : null;

  // 1. Selector / @ref actions (page_click, page_type, page_hover, page_drag, page_inspect)
  if (REF_HELPER_SPECS.has(spec.id) && selectedTabId !== null) {
    const refs = cache.refsByTab[selectedTabId] ?? [];
    const isDrag = spec.id === 'page_drag';

    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper(
                'refs',
                'page_snapshot',
                { tabId: selectedTabId, mode: 'interactive' },
                result => {
                  const parsed = extractSnapshotPreview(result);
                  if (!parsed || parsed.refs.length === 0) {
                    setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                  }
                },
              )
            }
            className={HELPER_BTN}
          >
            {busyKey === 'refs' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : refs.length > 0 ? (
              <RefreshCw className="h-3 w-3" />
            ) : (
              <ScanSearch className="h-3 w-3" />
            )}
            <span>
              {refs.length > 0
                ? t('browserConsolePrereqRefreshRefs')
                : t('browserConsolePrereqLoadRefs')}
            </span>
          </button>
          {renderNotice()}
        </div>
        {refs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {refs.slice(0, 12).map(item =>
              isDrag ? (
                <span
                  key={item.ref}
                  title={item.hint || item.ref}
                  className="inline-flex items-center overflow-hidden rounded border border-border bg-bg-primary font-mono text-3xs"
                >
                  <span className="px-1.5 py-0.5 text-text-primary">{item.ref}</span>
                  <button
                    type="button"
                    onClick={() => onChangeValue('from', item.ref)}
                    className={clsx(
                      'cursor-pointer border-l border-border px-1 py-0.5 text-text-secondary hover:bg-bg-hover hover:text-blue-600 focus-visible:ring-inset dark:hover:text-blue-400',
                      FOCUS_RING,
                    )}
                  >
                    {t('browserConsolePrereqDragFrom')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeValue('to', item.ref)}
                    className={clsx(
                      'cursor-pointer border-l border-border px-1 py-0.5 text-text-secondary hover:bg-bg-hover hover:text-blue-600 focus-visible:ring-inset dark:hover:text-blue-400',
                      FOCUS_RING,
                    )}
                  >
                    {t('browserConsolePrereqDragTo')}
                  </button>
                </span>
              ) : (
                <button
                  key={item.ref}
                  type="button"
                  title={item.hint || item.ref}
                  onClick={() => onChangeValue('selector', item.ref)}
                  className={clsx(
                    CHIP_BTN,
                    values.selector === item.ref &&
                      'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
                  )}
                >
                  {item.hint ? `${item.ref} · ${item.hint}` : item.ref}
                </button>
              ),
            )}
          </div>
        )}
      </div>
    );
  }

  // 2. page_call_tool (WebMCP)
  if (spec.id === 'page_call_tool' && selectedTabId !== null) {
    const tools = cache.webMcpByTab[selectedTabId] ?? [];
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper(
                'webmcp',
                'page_snapshot',
                { tabId: selectedTabId, includeWebMcp: 'full' },
                result => {
                  if (extractWebMcpTools(result).length === 0) {
                    setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                  }
                },
              )
            }
            className={HELPER_BTN}
          >
            {busyKey === 'webmcp' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>{t('browserConsolePrereqScanTools')}</span>
          </button>
          {renderNotice()}
        </div>
        {tools.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tools.map(tool => (
              <button
                key={tool.ref}
                type="button"
                title={tool.hint || tool.ref}
                onClick={() => onChangeValue('toolRef', tool.ref)}
                className={clsx(
                  CHIP_BTN,
                  values.toolRef === tool.ref &&
                    'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
                )}
              >
                {tool.hint || tool.ref}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 3. Incremental diagnostics (get_requests, get_logs, get_events)
  if (CHECKPOINT_SPECS.has(spec.id) && selectedTabId !== null) {
    const nextCursor = cache.nextCursorByKey[`${selectedTabId}:${spec.id}`];
    const checkpointCursor = cache.checkpointByTab[selectedTabId];
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busyKey !== null}
          onClick={() =>
            void runHelper('checkpoint', 'tab_checkpoint', { tabId: selectedTabId }, result => {
              const cursor =
                result &&
                typeof result === 'object' &&
                typeof (result as { cursor?: unknown }).cursor === 'string'
                  ? (result as { cursor: string }).cursor
                  : '';
              if (cursor) {
                onChangeValue('after', cursor);
                setNotice({ text: t('browserConsolePrereqCheckpointReady'), tone: 'success' });
              }
            })
          }
          className={HELPER_BTN}
        >
          {busyKey === 'checkpoint' ? (
            <LoaderCircle className="h-3 w-3 animate-spin" />
          ) : (
            <BookmarkPlus className="h-3 w-3" />
          )}
          <span>{t('browserConsolePrereqSetCheckpoint')}</span>
        </button>
        {nextCursor && (
          <button
            type="button"
            onClick={() => onChangeValue('after', nextCursor)}
            className={HELPER_BTN}
          >
            <span>{t('browserConsolePrereqUseNextCursor')}</span>
          </button>
        )}
        {!nextCursor && checkpointCursor && values.after !== checkpointCursor && (
          <button
            type="button"
            onClick={() => onChangeValue('after', checkpointCursor)}
            className={HELPER_BTN}
          >
            <span>{t('browserConsolePrereqUseNextCursor')}</span>
          </button>
        )}
        {renderNotice()}
      </div>
    );
  }

  // 4. set_mock -> load recent requests or active mocks to pick apiName
  if (spec.id === 'set_mock' && selectedTabId !== null) {
    const apis = cache.apisByTab[selectedTabId] ?? [];
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper(
                'requests',
                'get_requests',
                { tabId: selectedTabId, count: 20, includeBody: false },
                result => {
                  if (extractApiNames(result).length === 0) {
                    setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                  }
                },
              )
            }
            className={HELPER_BTN}
          >
            {busyKey === 'requests' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <ScanSearch className="h-3 w-3" />
            )}
            <span>{t('browserConsolePrereqLoadRequests')}</span>
          </button>
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper('mocks', 'get_mocks', { tabId: selectedTabId }, result => {
                if (extractApiNames(result).length === 0) {
                  setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                }
              })
            }
            className={HELPER_BTN}
          >
            {busyKey === 'mocks' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>{t('browserConsolePrereqLoadMocks')}</span>
          </button>
          {renderNotice()}
        </div>
        {apis.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {apis.map(api => (
              <button
                key={api}
                type="button"
                title={api}
                onClick={() => onChangeValue('apiName', api)}
                className={clsx(
                  CHIP_BTN,
                  values.apiName === api &&
                    'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
                )}
              >
                {api}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 5. set_rule (delete mode: enabled === false) -> load existing rules to pick ruleId
  if (spec.id === 'set_rule' && values.enabled === false) {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper('rules', 'get_rules', {}, result => {
                if (extractRulesList(result).length === 0) {
                  setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                }
              })
            }
            className={HELPER_BTN}
          >
            {busyKey === 'rules' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>{t('browserConsolePrereqLoadRules')}</span>
          </button>
          {renderNotice()}
        </div>
        {cache.rules.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {cache.rules.map(rule => (
              <button
                key={rule.id}
                type="button"
                title={rule.label}
                onClick={() => onChangeValue('ruleId', String(rule.id))}
                className={clsx(
                  CHIP_BTN,
                  values.ruleId === String(rule.id) &&
                    'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
                )}
              >
                {rule.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 6. session_manage -> load active sessions to pick sessionId
  if (spec.id === 'session_manage' && values.operation !== 'new') {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              void runHelper('sessions', 'session_list', {}, result => {
                const list =
                  result &&
                  typeof result === 'object' &&
                  Array.isArray((result as { sessions?: unknown }).sessions)
                    ? (result as { sessions: unknown[] }).sessions
                    : [];
                if (list.length === 0) {
                  setNotice({ text: t('browserConsolePrereqNoItems'), tone: 'muted' });
                }
              })
            }
            className={HELPER_BTN}
          >
            {busyKey === 'sessions' ? (
              <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>{t('browserConsolePrereqLoadSessions')}</span>
          </button>
          {renderNotice()}
        </div>
        {cache.sessions.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {cache.sessions.map(session => (
              <button
                key={session.sessionId}
                type="button"
                title={`${session.sessionId} (${session.status})`}
                onClick={() => onChangeValue('sessionId', session.sessionId)}
                className={clsx(
                  CHIP_BTN,
                  values.sessionId === session.sessionId &&
                    'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
                )}
              >
                {session.sessionId} · {session.status}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 7. page_record -> quick Status / Stop buttons once a recordingId exists
  if (spec.id === 'page_record' && cache.recordingId) {
    const recId = cache.recordingId;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="truncate font-mono text-3xs text-text-secondary">
          {t('browserConsolePrereqRecordActive', recId)}
        </span>
        <button
          type="button"
          onClick={() => {
            onChangeValue('operation', 'status');
            onChangeValue('recordingId', recId);
            void onQuickRun({ operation: 'status', recordingId: recId });
          }}
          className={HELPER_BTN}
        >
          {t('browserConsolePrereqRecordStatus')}
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeValue('operation', 'stop');
            onChangeValue('recordingId', recId);
            void onQuickRun({ operation: 'stop', recordingId: recId });
          }}
          className={HELPER_BTN}
        >
          {t('browserConsolePrereqRecordStop')}
        </button>
      </div>
    );
  }

  // 8. tab_group -> clickable multi-select pills from open tabs
  if (spec.id === 'tab_group' && tabs.length > 0) {
    const selectedIds = new Set(
      String(values.tabIds ?? '')
        .split(',')
        .map(part => Number(part.trim()))
        .filter(num => Number.isSafeInteger(num) && num >= 0),
    );
    const toggleTab = (tabId: number) => {
      const next = new Set(selectedIds);
      if (next.has(tabId)) next.delete(tabId);
      else next.add(tabId);
      onChangeValue('tabIds', [...next].join(', '));
    };

    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-3xs text-text-secondary">{t('browserConsolePrereqSelectTabs')}</span>
        {tabs.map(tab => {
          const picked = selectedIds.has(tab.tabId);
          return (
            <button
              key={tab.tabId}
              type="button"
              onClick={() => toggleTab(tab.tabId)}
              title={tab.url || tab.title || `#${tab.tabId}`}
              className={clsx(
                CHIP_BTN,
                picked &&
                  'border-blue-600 bg-blue-600/10 text-blue-700 dark:border-blue-400 dark:text-blue-300',
              )}
            >
              #{tab.tabId} {tab.title || tab.url || ''}
            </button>
          );
        })}
      </div>
    );
  }

  return null;
}
