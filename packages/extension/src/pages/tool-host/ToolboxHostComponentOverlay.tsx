import { Component, useCallback, type ErrorInfo, type FC, type ReactNode } from 'react';
import type { CapturedRequest, PinnedField } from '../panel/types';
import { CodeEditor } from '../panel/components/CodeEditor';
import { JsonTree } from '../panel/components/json-tree/JsonTree';
import { showToast } from '../panel/utils/toast';
import { RequestInspector, type ModifiedApiItem } from './RequestInspector';
import type { MountedHostComponentState } from './toolboxHostComponents';

interface ToolboxHostComponentOverlayProps {
  component: MountedHostComponentState;
  toolId: string;
  onEmitEvent: (key: string, event: Record<string, unknown>) => void;
  onInvokeCallback: (key: string, event: Record<string, unknown>) => Promise<unknown>;
  onClearRequests: (key: string) => void;
  onLocalCodeChange: (key: string, code: string) => void;
}

const CODE_EDITOR_LANGUAGES = new Set(['html', 'css', 'js', 'json', 'markdown', 'text'] as const);
type CodeEditorLanguage = 'html' | 'css' | 'js' | 'json' | 'markdown' | 'text';

function asBoolean(value: unknown, fallback?: boolean): boolean | undefined {
  return typeof value === 'boolean' ? value : fallback;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

function asModifiedApis(value: unknown): ModifiedApiItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (item): item is ModifiedApiItem =>
      Boolean(item) &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof (item as ModifiedApiItem).id === 'string' &&
      typeof (item as ModifiedApiItem).apiName === 'string',
  );
}

function asPinnedFields(value: unknown): PinnedField[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(
    (item): item is PinnedField =>
      Boolean(item) &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof (item as PinnedField).path === 'string' &&
      typeof (item as PinnedField).apiName === 'string' &&
      ((item as PinnedField).type === 'request' || (item as PinnedField).type === 'response'),
  );
}

function asSubMode(value: unknown): 'all' | 'protocol' | 'requests' | undefined {
  return value === 'all' || value === 'protocol' || value === 'requests' ? value : undefined;
}

function asCodeLanguage(value: unknown): CodeEditorLanguage {
  return typeof value === 'string' && CODE_EDITOR_LANGUAGES.has(value as CodeEditorLanguage)
    ? (value as CodeEditorLanguage)
    : 'text';
}

function sanitizeStorageToken(raw: string | undefined): string {
  const trimmed = raw?.trim();
  return trimmed ? trimmed.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 64) : '';
}

function sanitizeStorageSuffix(raw: string | undefined, fallback: string): string {
  return sanitizeStorageToken(raw) || sanitizeStorageToken(fallback) || 'default';
}

function isCancelledError(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { cancelled?: boolean }).cancelled === true,
  );
}

interface ErrorBoundaryState {
  error: Error | null;
}

class HostComponentErrorBoundary extends Component<
  { children: ReactNode; kind: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[ToolboxHostComponent:${this.props.kind}] Render failed:`, error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="flex h-full w-full items-center justify-center bg-bg-primary p-4 text-xs text-red-500"
        >
          <p className="max-w-md break-words text-center">{this.state.error.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

const ToolboxHostComponentInner: FC<ToolboxHostComponentOverlayProps> = ({
  component,
  toolId,
  onEmitEvent,
  onInvokeCallback,
  onClearRequests,
  onLocalCodeChange,
}) => {
  const { key, kind, props, requests, inspectorCommand } = component;

  const invokeSafe = useCallback(
    async (event: Record<string, unknown>) => {
      try {
        await onInvokeCallback(key, event);
      } catch (error) {
        if (isCancelledError(error)) return;
        const message = error instanceof Error ? error.message : String(error);
        if (message) showToast(message, 'error');
      }
    },
    [key, onInvokeCallback],
  );

  const handleSelectRequest = useCallback(
    (id: number | null) => onEmitEvent(key, { type: 'select', requestId: id }),
    [key, onEmitEvent],
  );
  const handleClear = useCallback(() => {
    onClearRequests(key);
    onEmitEvent(key, { type: 'clear' });
  }, [key, onClearRequests, onEmitEvent]);
  const handleFilterChange = useCallback(
    (text: string) => onEmitEvent(key, { type: 'filterChange', text }),
    [key, onEmitEvent],
  );
  const handlePinnedFieldsChange = useCallback(
    (fields: PinnedField[]) =>
      onEmitEvent(key, { type: 'pinnedFieldsChange', pinnedFields: fields }),
    [key, onEmitEvent],
  );
  const handleHiddenApisChange = useCallback(
    (apis: string[]) => onEmitEvent(key, { type: 'hiddenApisChange', hiddenApis: apis }),
    [key, onEmitEvent],
  );
  const handleSetResponseOverride = useCallback(
    (request: CapturedRequest, modifiedData: unknown) =>
      invokeSafe({
        type: 'setResponseOverride',
        requestId: request.id,
        request,
        modifiedData,
      }),
    [invokeSafe],
  );
  const handleRemoveResponseOverride = useCallback(
    (request: CapturedRequest) =>
      invokeSafe({
        type: 'removeResponseOverride',
        requestId: request.id,
        request,
      }),
    [invokeSafe],
  );
  const handleRemoveOverrideByApiName = useCallback(
    (apiName: string, id: string) =>
      invokeSafe({
        type: 'removeOverrideByApiName',
        apiName,
        id,
      }),
    [invokeSafe],
  );
  const handleRemoveAllOverrides = useCallback(
    () => invokeSafe({ type: 'removeAllOverrides' }),
    [invokeSafe],
  );
  const handleImportClick = useCallback(
    () => onEmitEvent(key, { type: 'importClick' }),
    [key, onEmitEvent],
  );
  const handleStatusExpandChange = useCallback(
    (expanded: boolean) => onEmitEvent(key, { type: 'statusExpandChange', expanded }),
    [key, onEmitEvent],
  );

  const handleJsonValueChange = useCallback(
    (path: string[], newValue: unknown) =>
      onEmitEvent(key, { type: 'valueChange', path, newValue }),
    [key, onEmitEvent],
  );
  const handleJsonPinField = useCallback(
    (path: string[], value: unknown) => onEmitEvent(key, { type: 'pinField', path, value }),
    [key, onEmitEvent],
  );
  const handleJsonMatchesFound = useCallback(
    (count: number) => onEmitEvent(key, { type: 'matchesFound', count }),
    [key, onEmitEvent],
  );

  const handleCodeChange = useCallback(
    (value: string) => {
      onLocalCodeChange(key, value);
      onEmitEvent(key, { type: 'change', value });
    },
    [key, onEmitEvent, onLocalCodeChange],
  );
  const handleCodeFormat = useCallback(
    () => onEmitEvent(key, { type: 'format' }),
    [key, onEmitEvent],
  );
  const handleCodeSearchVisibleChange = useCallback(
    (visible: boolean) => onEmitEvent(key, { type: 'searchVisibleChange', visible }),
    [key, onEmitEvent],
  );
  const handleCodeExternalMatchesFound = useCallback(
    (count: number) => onEmitEvent(key, { type: 'externalMatchesFound', count }),
    [key, onEmitEvent],
  );

  if (kind === 'request-inspector') {
    const selectedRequestId =
      props.selectedRequestId === null ? null : asFiniteNumber(props.selectedRequestId);
    const showImport = asBoolean(props.showImport, false);
    const storageKey = `toolbox:${toolId}:${sanitizeStorageSuffix(asString(props.storageKey), key)}`;

    return (
      <RequestInspector
        className="h-full w-full"
        requests={requests}
        selectedRequestId={selectedRequestId}
        onSelectRequest={handleSelectRequest}
        onClear={handleClear}
        filterText={asString(props.filterText)}
        onFilterChange={handleFilterChange}
        filterTypes={asBoolean(props.filterTypes, false)}
        subMode={asSubMode(props.subMode)}
        pinnedFields={asPinnedFields(props.pinnedFields)}
        onPinnedFieldsChange={handlePinnedFieldsChange}
        hiddenApis={asStringArray(props.hiddenApis)}
        onHiddenApisChange={handleHiddenApisChange}
        modificationEnabled={asBoolean(props.modificationEnabled, false)}
        modifiedApis={asModifiedApis(props.modifiedApis)}
        onSetResponseOverride={handleSetResponseOverride}
        onRemoveResponseOverride={handleRemoveResponseOverride}
        onRemoveOverrideByApiName={handleRemoveOverrideByApiName}
        onRemoveAllOverrides={handleRemoveAllOverrides}
        onImportClick={showImport ? handleImportClick : undefined}
        onStatusExpandChange={handleStatusExpandChange}
        showStatusBar={asBoolean(props.showStatusBar, true)}
        defaultLeftWidth={asFiniteNumber(props.defaultLeftWidth)}
        minLeftWidth={asFiniteNumber(props.minLeftWidth)}
        maxLeftWidth={asFiniteNumber(props.maxLeftWidth)}
        storageKey={storageKey}
        command={inspectorCommand}
      />
    );
  }

  if (kind === 'json-tree') {
    const editable = asBoolean(props.editable, false);
    const pinnable = asBoolean(props.pinnable, false);

    return (
      <div className="h-full w-full overflow-auto bg-bg-primary p-2">
        <JsonTree
          data={props.data}
          name={asString(props.name)}
          editable={editable}
          onValueChange={editable ? handleJsonValueChange : undefined}
          onPinField={pinnable ? handleJsonPinField : undefined}
          searchQuery={asString(props.searchQuery)}
          currentMatchIndex={asFiniteNumber(props.currentMatchIndex)}
          matchNavigationVersion={asFiniteNumber(props.matchNavigationVersion)}
          onMatchesFound={handleJsonMatchesFound}
          defaultExpandAll={asBoolean(props.defaultExpandAll)}
          defaultExpandDepth={asFiniteNumber(props.defaultExpandDepth)}
          defaultRawFormats={asStringArray(props.defaultRawFormats)}
        />
      </div>
    );
  }

  const editable = asBoolean(props.editable, false);
  const showFormat = asBoolean(props.showFormat, false);

  return (
    <div className="h-full w-full overflow-auto bg-bg-primary">
      <CodeEditor
        code={asString(props.code) ?? ''}
        language={asCodeLanguage(props.language)}
        onChange={editable ? handleCodeChange : undefined}
        onFormat={editable && showFormat ? handleCodeFormat : undefined}
        minHeightClass="min-h-full"
        autoFocus={asBoolean(props.autoFocus, false)}
        showToolbar={asBoolean(props.showToolbar, true)}
        searchCompact={asBoolean(props.searchCompact, false)}
        searchEnablePicker={false}
        openSearchVersion={asFiniteNumber(props.openSearchVersion) ?? 0}
        closeSearchVersion={asFiniteNumber(props.closeSearchVersion) ?? 0}
        onSearchVisibleChange={handleCodeSearchVisibleChange}
        useExternalSearch={asBoolean(props.useExternalSearch, false)}
        externalSearchQuery={asString(props.externalSearchQuery)}
        externalCurrentMatchIndex={asFiniteNumber(props.externalCurrentMatchIndex)}
        onExternalMatchesFound={handleCodeExternalMatchesFound}
        placeholder={asString(props.placeholder)}
      />
    </div>
  );
};

const ToolboxHostComponentOverlay: FC<ToolboxHostComponentOverlayProps> = props => (
  <HostComponentErrorBoundary kind={props.component.kind}>
    <ToolboxHostComponentInner {...props} />
  </HostComponentErrorBoundary>
);

export default ToolboxHostComponentOverlay;
