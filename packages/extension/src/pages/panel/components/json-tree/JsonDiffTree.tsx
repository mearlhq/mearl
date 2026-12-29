import { FC, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  MoreHorizontal,
} from 'lucide-react';
import { clsx } from 'clsx';
import { hasDiffChanges, type DiffStatus, type JsonDiffNode } from '../../utils/jsonDiff';
import { formatRegistry } from '../../utils/stringFormats';
import { copyToClipboard } from '../../utils/clipboard';
import { t } from '../../utils/i18n';

interface JsonDiffTreeProps {
  diff: JsonDiffNode;
  onlyChanges: boolean;
  onShowAll?: () => void;
}

const MAX_INLINE_PREVIEW = 180;

function formatValuePreview(value: unknown): { text: string; colorClass: string } {
  if (value === null) {
    return { text: 'null', colorClass: 'text-json-null' };
  }
  if (value === undefined) {
    return { text: 'undefined', colorClass: 'text-json-null' };
  }
  if (typeof value === 'string') {
    const truncated =
      value.length > MAX_INLINE_PREVIEW ? `${value.slice(0, MAX_INLINE_PREVIEW)}…` : value;
    return { text: JSON.stringify(truncated), colorClass: 'text-json-string' };
  }
  if (typeof value === 'number') {
    return { text: String(value), colorClass: 'text-json-number' };
  }
  if (typeof value === 'boolean') {
    return { text: String(value), colorClass: 'text-json-boolean' };
  }
  try {
    const raw = JSON.stringify(value);
    const truncated =
      raw.length > MAX_INLINE_PREVIEW ? `${raw.slice(0, MAX_INLINE_PREVIEW)}…` : raw;
    return { text: truncated, colorClass: 'text-text-secondary' };
  } catch {
    return { text: String(value), colorClass: 'text-text-secondary' };
  }
}

function serializeForCopy(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function statusPrefix(status: DiffStatus): { symbol: string; colorClass: string } {
  switch (status) {
    case 'added':
      return { symbol: '+', colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'removed':
      return { symbol: '-', colorClass: 'text-red-500 dark:text-red-400' };
    default:
      return { symbol: ' ', colorClass: 'text-transparent' };
  }
}

function statusRowBg(status: DiffStatus): string {
  switch (status) {
    case 'added':
      return 'bg-emerald-500/10 dark:bg-emerald-500/15';
    case 'removed':
      return 'bg-red-500/10 dark:bg-red-500/15';
    case 'modified':
      return 'bg-amber-500/10 dark:bg-amber-500/15';
    default:
      return 'hover:bg-bg-hover/70';
  }
}

function formatBadgeLabel(formatId: string): string {
  const registered = formatRegistry.find(fmt => fmt.id === formatId);
  if (registered?.badge?.text) {
    return registered.badge.text.toUpperCase();
  }
  switch (formatId.toLowerCase()) {
    case 'json':
      return 'JSON';
    case 'url':
      return 'URL';
    case 'query':
    case 'querystring':
      return 'QUERY';
    default:
      return formatId.toUpperCase();
  }
}

interface DiffNodeRowProps {
  node: JsonDiffNode;
  depth: number;
  onlyChanges: boolean;
  isRoot?: boolean;
}

type ChildChunk =
  | { kind: 'node'; node: JsonDiffNode }
  | { kind: 'unchanged-group'; id: string; nodes: JsonDiffNode[] };

function groupChildren(children: JsonDiffNode[], onlyChanges: boolean): ChildChunk[] {
  if (!onlyChanges) {
    return children.map(node => ({ kind: 'node', node }));
  }

  const chunks: ChildChunk[] = [];
  let buffer: JsonDiffNode[] = [];

  const flush = () => {
    if (buffer.length === 0) return;
    chunks.push({
      kind: 'unchanged-group',
      id: buffer[0].path,
      nodes: buffer,
    });
    buffer = [];
  };

  for (const child of children) {
    if (child.status === 'unchanged') {
      buffer.push(child);
    } else {
      flush();
      chunks.push({ kind: 'node', node: child });
    }
  }
  flush();
  return chunks;
}

const DiffNodeRow: FC<DiffNodeRowProps> = ({ node, depth, onlyChanges, isRoot = false }) => {
  const isContainer =
    (node.kind === 'object' || node.kind === 'array') && Array.isArray(node.children);
  const [expanded, setExpanded] = useState<boolean>(() => {
    if (isRoot) return true;
    if (node.status !== 'unchanged') return true;
    return depth < 2;
  });
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const prefix = statusPrefix(node.status);
  const contentIndentStyle = { paddingLeft: `${depth * 12}px` };

  const handleCopyNode = () => {
    const targetValue = node.status === 'removed' ? node.before : node.after;
    copyToClipboard(serializeForCopy(targetValue));
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1500);
  };

  const renderKey = () => {
    if (node.key === undefined) return null;
    return (
      <span className="shrink-0 text-json-key">
        {node.key}
        <span className="text-text-secondary">: </span>
      </span>
    );
  };

  const renderNestedBadge = () => {
    if (!node.nestedFormat) return null;
    return (
      <span className="ml-1 shrink-0 rounded border border-border bg-bg-secondary px-1 py-0 text-3xs font-sans font-medium text-text-secondary">
        {formatBadgeLabel(node.nestedFormat)}
      </span>
    );
  };

  if (isContainer) {
    const openBrace = node.kind === 'array' ? '[' : '{';
    const closeBrace = node.kind === 'array' ? ']' : '}';
    const childCount = node.children?.length ?? 0;
    const chunks = expanded ? groupChildren(node.children ?? [], onlyChanges) : [];

    return (
      <div>
        <div
          className={clsx(
            'group/diffrow flex items-center gap-0.5 rounded-xs py-0.5 pr-1 pl-0.5 select-text',
            node.status === 'added' || node.status === 'removed'
              ? statusRowBg(node.status)
              : 'hover:bg-bg-hover/70',
          )}
        >
          <span
            aria-hidden="true"
            className={clsx(
              'w-3 shrink-0 text-center font-semibold select-none',
              prefix.colorClass,
            )}
          >
            {prefix.symbol}
          </span>
          <button
            type="button"
            style={contentIndentStyle}
            onClick={() => setExpanded(prev => !prev)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-0.5 text-left"
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-text-secondary" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-text-secondary" />
            )}
            {renderKey()}
            <span className="text-text-secondary">
              {openBrace}
              {!expanded && (
                <>
                  <span className="px-0.5 text-text-secondary/80">
                    {childCount === 0 ? '' : `…${childCount}`}
                  </span>
                  {closeBrace}
                </>
              )}
            </span>
            {renderNestedBadge()}
            {!expanded && hasDiffChanges(node) && (
              <span className="ml-1.5 inline-flex items-center gap-1 text-3xs font-sans">
                {node.stats.added > 0 && (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +{node.stats.added}
                  </span>
                )}
                {node.stats.removed > 0 && (
                  <span className="text-red-500 dark:text-red-400">-{node.stats.removed}</span>
                )}
                {node.stats.modified > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {t('jsonDiffModifiedCount', [String(node.stats.modified)])}
                  </span>
                )}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleCopyNode}
            title={t('copy')}
            aria-label={t('copy')}
            className="shrink-0 cursor-pointer rounded p-0.5 text-text-secondary opacity-0 transition-opacity hover:bg-bg-hover hover:text-text-primary focus-visible:opacity-100 group-hover/diffrow:opacity-100"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
        </div>

        {expanded && (
          <div>
            {chunks.map(chunk => {
              if (chunk.kind === 'node') {
                return (
                  <DiffNodeRow
                    key={chunk.node.path}
                    node={chunk.node}
                    depth={depth + 1}
                    onlyChanges={onlyChanges}
                  />
                );
              }

              const isGroupOpen = !!expandedGroups[chunk.id];
              return (
                <div key={`unchanged:${chunk.id}`}>
                  <div
                    style={{ paddingLeft: `${(depth + 1) * 12 + 30}px` }}
                    className="flex items-center py-0.5"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroups(prev => ({
                          ...prev,
                          [chunk.id]: !prev[chunk.id],
                        }))
                      }
                      className="inline-flex h-4 cursor-pointer items-center gap-1 rounded border border-border/60 bg-bg-secondary/70 px-1.5 text-3xs leading-none font-sans text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                    >
                      <MoreHorizontal className="h-2.5 w-2.5" />
                      <span>
                        {isGroupOpen
                          ? t('jsonDiffHideUnchanged')
                          : t('jsonDiffUnchangedCount', [String(chunk.nodes.length)])}
                      </span>
                    </button>
                  </div>
                  {isGroupOpen &&
                    chunk.nodes.map(unchangedNode => (
                      <DiffNodeRow
                        key={unchangedNode.path}
                        node={unchangedNode}
                        depth={depth + 1}
                        onlyChanges={false}
                      />
                    ))}
                </div>
              );
            })}
            <div
              style={{ paddingLeft: `${depth * 12 + 18}px` }}
              className="py-0.5 text-text-secondary"
            >
              {closeBrace}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Primitive or mismatched container/primitive leaf node
  const beforePreview = formatValuePreview(node.before);
  const afterPreview = formatValuePreview(node.after);

  return (
    <div
      className={clsx(
        'group/diffrow flex items-start gap-0.5 rounded-xs py-0.5 pr-1 pl-0.5 select-text',
        statusRowBg(node.status),
      )}
    >
      <span
        aria-hidden="true"
        className={clsx('w-3 shrink-0 text-center font-semibold select-none', prefix.colorClass)}
      >
        {prefix.symbol}
      </span>
      <div style={{ paddingLeft: `${depth * 12 + 14}px` }} className="min-w-0 flex-1 break-all">
        {renderKey()}
        {node.status === 'modified' ? (
          <span className="inline-flex flex-wrap items-center gap-1 align-baseline">
            <span className="rounded-xs bg-red-500/15 px-1 text-red-600 line-through dark:bg-red-500/20 dark:text-red-400">
              {beforePreview.text}
            </span>
            <ArrowRight className="inline h-2.5 w-2.5 shrink-0 text-text-secondary" />
            <span className="rounded-xs bg-emerald-500/15 px-1 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
              {afterPreview.text}
            </span>
          </span>
        ) : node.status === 'removed' ? (
          <span className={clsx('line-through opacity-80', beforePreview.colorClass)}>
            {beforePreview.text}
          </span>
        ) : (
          <span className={afterPreview.colorClass}>{afterPreview.text}</span>
        )}
        {renderNestedBadge()}
      </div>
      <button
        type="button"
        onClick={handleCopyNode}
        title={t('copy')}
        aria-label={t('copy')}
        className="shrink-0 cursor-pointer rounded p-0.5 text-text-secondary opacity-0 transition-opacity hover:bg-bg-hover hover:text-text-primary focus-visible:opacity-100 group-hover/diffrow:opacity-100"
      >
        {copied ? (
          <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </button>
    </div>
  );
};

export const JsonDiffTree: FC<JsonDiffTreeProps> = ({ diff, onlyChanges, onShowAll }) => {
  const diffRevisionRef = useRef({ diff, revision: 0 });
  if (diffRevisionRef.current.diff !== diff) {
    diffRevisionRef.current = { diff, revision: diffRevisionRef.current.revision + 1 };
  }

  if (!hasDiffChanges(diff) && onlyChanges) {
    return (
      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-2 text-center font-sans">
        <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
        <p className="text-xs font-medium text-text-primary">{t('jsonDiffNoChanges')}</p>
        {onShowAll && (
          <button
            type="button"
            onClick={onShowAll}
            className="cursor-pointer rounded border border-border bg-bg-primary px-2.5 py-1 text-xxs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
          >
            {t('jsonDiffShowAll')}
          </button>
        )}
      </div>
    );
  }

  return (
    <div data-testid="json-diff-tree" className="font-mono text-xxs leading-4">
      <DiffNodeRow
        key={diffRevisionRef.current.revision}
        node={diff}
        depth={0}
        onlyChanges={onlyChanges}
        isRoot
      />
    </div>
  );
};
