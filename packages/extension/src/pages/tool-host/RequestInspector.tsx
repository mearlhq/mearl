import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import { clsx } from 'clsx';
import type { CapturedRequest, PinnedField } from '../panel/types';
import { RequestList } from '../panel/components/RequestList';
import { RequestDetail } from '../panel/components/RequestDetail';
import { ResizablePanels } from '../panel/components/ResizablePanels';
import { BottomStatusBar } from '../panel/components/BottomStatusBar';
import { StatusPanel } from '../panel/components/StatusPanel';
import { useRequestFilters } from '../panel/hooks/useRequestFilters';
import {
  buildPinnedFieldsWithValuesByRequestId,
  filterRequestsByText,
} from '../panel/utils/helpers';
import { normalizeToolboxRequest } from './toolboxHostComponents';

export interface ModifiedApiItem {
  id: string;
  apiName: string;
}

export interface RequestInspectorCommand {
  version: number;
  type: 'clear' | 'select' | 'filter';
  requestId?: number | null;
  text?: string;
}

export type ToolboxRequestInput = Omit<
  CapturedRequest,
  | 'headers'
  | 'responseHeaders'
  | 'queryString'
  | 'postData'
  | 'isProxy'
  | 'proxyRequestUrl'
  | 'proxyData'
  | 'statusText'
  | 'timestamp'
  | 'timestampMs'
> &
  Partial<
    Pick<
      CapturedRequest,
      | 'headers'
      | 'responseHeaders'
      | 'queryString'
      | 'postData'
      | 'isProxy'
      | 'proxyRequestUrl'
      | 'proxyData'
      | 'statusText'
      | 'timestampMs'
    >
  > & {
    timestamp?: string | number;
  };

export interface RequestInspectorProps {
  requests: ToolboxRequestInput[];
  selectedRequestId?: number | null;
  onSelectRequest?: (id: number | null) => void;
  onClear?: () => void;
  filterText?: string;
  onFilterChange?: (text: string) => void;
  /** Show resource-type filter chips in the request list. Defaults to false for capture tools. */
  filterTypes?: boolean;
  /** Filter by protocol vs non-protocol requests when subMode is specified. */
  subMode?: 'all' | 'protocol' | 'requests';
  pinnedFields?: PinnedField[];
  onPinnedFieldsChange?: (fields: PinnedField[]) => void;
  hiddenApis?: string[];
  onHiddenApisChange?: (apis: string[]) => void;
  modificationEnabled?: boolean;
  modifiedApis?: ModifiedApiItem[];
  onSetResponseOverride?: (request: CapturedRequest, modifiedData: unknown) => void | Promise<void>;
  onRemoveResponseOverride?: (request: CapturedRequest) => void | Promise<void>;
  onRemoveOverrideByApiName?: (apiName: string, id: string) => void | Promise<void>;
  onRemoveAllOverrides?: () => void | Promise<void>;
  onImportClick?: () => void;
  onStatusExpandChange?: (expanded: boolean) => void;
  showStatusBar?: boolean;
  defaultLeftWidth?: number;
  minLeftWidth?: number;
  maxLeftWidth?: number;
  storageKey?: string;
  command?: RequestInspectorCommand;
  className?: string;
}

const EMPTY_MODIFIED_APIS: ModifiedApiItem[] = [];
const NOOP = () => {};

/**
 * Self-contained request list, detail inspector, and status bar for toolbox pages.
 * Works with either controlled or uncontrolled selection, filter, pin, and hidden-API state.
 */
export const RequestInspector: FC<RequestInspectorProps> = ({
  requests,
  selectedRequestId: controlledSelectedId,
  onSelectRequest,
  onClear = NOOP,
  filterText: controlledFilterText,
  onFilterChange,
  filterTypes = false,
  subMode = 'all',
  pinnedFields: controlledPinnedFields,
  onPinnedFieldsChange,
  hiddenApis: controlledHiddenApis,
  onHiddenApisChange,
  modificationEnabled = false,
  modifiedApis = EMPTY_MODIFIED_APIS,
  onSetResponseOverride = NOOP,
  onRemoveResponseOverride = NOOP,
  onRemoveOverrideByApiName,
  onRemoveAllOverrides = NOOP,
  onImportClick,
  onStatusExpandChange,
  showStatusBar = true,
  defaultLeftWidth = 30,
  minLeftWidth = 15,
  maxLeftWidth = 70,
  storageKey = 'toolbox-request-inspector-width',
  command,
  className,
}) => {
  const [internalSelectedId, setInternalSelectedId] = useState<number | null>(null);
  const [internalFilterText, setInternalFilterText] = useState('');
  const [internalPinnedFields, setInternalPinnedFields] = useState<PinnedField[]>([]);
  const [internalHiddenApis, setInternalHiddenApis] = useState<string[]>([]);
  const [isStatusExpanded, setIsStatusExpanded] = useState(false);
  const lastCommandVersionRef = useRef<number>(0);
  const pinnedFieldsRef = useRef<PinnedField[]>([]);
  const hiddenApisRef = useRef<string[]>([]);

  const selectedRequestId =
    controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId;
  const filterText = controlledFilterText !== undefined ? controlledFilterText : internalFilterText;
  const pinnedFields =
    controlledPinnedFields !== undefined ? controlledPinnedFields : internalPinnedFields;
  const hiddenApis = controlledHiddenApis !== undefined ? controlledHiddenApis : internalHiddenApis;
  pinnedFieldsRef.current = pinnedFields;
  hiddenApisRef.current = hiddenApis;

  useEffect(() => {
    if (!command || command.version <= lastCommandVersionRef.current) return;
    lastCommandVersionRef.current = command.version;
    if (command.type === 'clear') {
      if (controlledSelectedId === undefined) setInternalSelectedId(null);
      return;
    }
    if (command.type === 'select' && controlledSelectedId === undefined) {
      setInternalSelectedId(command.requestId ?? null);
      return;
    }
    if (command.type === 'filter' && controlledFilterText === undefined) {
      setInternalFilterText(command.text ?? '');
    }
  }, [command, controlledFilterText, controlledSelectedId]);

  const setSelectedRequestId = useCallback(
    (id: number | null) => {
      if (controlledSelectedId === undefined) setInternalSelectedId(id);
      onSelectRequest?.(id);
    },
    [controlledSelectedId, onSelectRequest],
  );

  const setFilterText = useCallback(
    (text: string) => {
      if (controlledFilterText === undefined) setInternalFilterText(text);
      onFilterChange?.(text);
    },
    [controlledFilterText, onFilterChange],
  );

  const updatePinnedFields = useCallback(
    (updater: (prev: PinnedField[]) => PinnedField[]) => {
      const next = updater(pinnedFieldsRef.current);
      if (controlledPinnedFields === undefined) {
        pinnedFieldsRef.current = next;
        setInternalPinnedFields(next);
      }
      onPinnedFieldsChange?.(next);
    },
    [controlledPinnedFields, onPinnedFieldsChange],
  );

  const updateHiddenApis = useCallback(
    (updater: (prev: string[]) => string[]) => {
      const next = updater(hiddenApisRef.current);
      if (controlledHiddenApis === undefined) {
        hiddenApisRef.current = next;
        setInternalHiddenApis(next);
      }
      onHiddenApisChange?.(next);
    },
    [controlledHiddenApis, onHiddenApisChange],
  );

  const setStatusExpanded = useCallback(
    (expanded: boolean) => {
      setIsStatusExpanded(expanded);
      onStatusExpandChange?.(expanded);
    },
    [onStatusExpandChange],
  );

  const hiddenApisSet = useMemo(() => new Set(hiddenApis), [hiddenApis]);

  const normalizedRequests = useMemo<CapturedRequest[]>(
    () => requests.map(req => normalizeToolboxRequest(req)),
    [requests],
  );

  const filteredRequests = useMemo(() => {
    let filtered = normalizedRequests.filter(req => !hiddenApisSet.has(req.apiName));
    if (subMode === 'protocol') {
      filtered = filtered.filter(req => req.source === 'protocol');
    } else if (subMode === 'requests') {
      filtered = filtered.filter(req => req.source !== 'protocol');
    }
    return filterRequestsByText(filtered, filterText, ['apiName']);
  }, [normalizedRequests, hiddenApisSet, subMode, filterText]);

  const hasProtocolRequests = useMemo(
    () => filteredRequests.some(req => req.source === 'protocol'),
    [filteredRequests],
  );
  const requestFilters = useRequestFilters(filteredRequests, hasProtocolRequests, { filterTypes });
  const selectedRequest = useMemo(
    () => normalizedRequests.find(req => req.id === selectedRequestId) || null,
    [normalizedRequests, selectedRequestId],
  );

  const hideApi = useCallback(
    (apiName: string) => {
      updateHiddenApis(prev => (prev.includes(apiName) ? prev : [...prev, apiName]));
    },
    [updateHiddenApis],
  );

  const showApi = useCallback(
    (apiName: string) => {
      updateHiddenApis(prev => prev.filter(name => name !== apiName));
    },
    [updateHiddenApis],
  );

  const pinField = useCallback(
    (path: string[], value: unknown, type: 'request' | 'response') => {
      if (!selectedRequest) return;
      const pathString = path.join('.');
      updatePinnedFields(prev => {
        const exists = prev.some(
          field =>
            field.path === pathString &&
            field.apiName === selectedRequest.apiName &&
            field.type === type,
        );
        if (exists) return prev;
        return [
          {
            path: pathString,
            value,
            type,
            apiName: selectedRequest.apiName,
            requestId: selectedRequest.id,
          },
          ...prev,
        ];
      });
    },
    [selectedRequest, updatePinnedFields],
  );

  const unpinField = useCallback(
    (path: string, apiName: string, type: 'request' | 'response') => {
      updatePinnedFields(prev =>
        prev.filter(
          field => !(field.path === path && field.apiName === apiName && field.type === type),
        ),
      );
    },
    [updatePinnedFields],
  );

  const reorderPinnedFields = useCallback(
    (fromIndex: number, toIndex: number, apiName: string, type: 'request' | 'response') => {
      updatePinnedFields(prev => {
        const fieldsForApi = prev.filter(field => field.apiName === apiName && field.type === type);
        const otherFields = prev.filter(
          field => !(field.apiName === apiName && field.type === type),
        );
        const [movedField] = fieldsForApi.splice(fromIndex, 1);
        if (!movedField) return prev;
        fieldsForApi.splice(toIndex, 0, movedField);
        return [...fieldsForApi, ...otherFields];
      });
    },
    [updatePinnedFields],
  );

  const allPinnedFieldsWithValues = useMemo(
    () => buildPinnedFieldsWithValuesByRequestId(normalizedRequests, pinnedFields),
    [normalizedRequests, pinnedFields],
  );

  const currentPinnedFields = useMemo(() => {
    if (selectedRequestId === null) return [];
    return allPinnedFieldsWithValues.get(selectedRequestId) || [];
  }, [allPinnedFieldsWithValues, selectedRequestId]);

  const handleRemoveOverrideByApiName = useCallback(
    async (apiName: string, id: string) => {
      if (onRemoveOverrideByApiName) {
        await onRemoveOverrideByApiName(apiName, id);
        return;
      }
      const target = normalizedRequests.find(req => req.apiName === apiName);
      if (target) await onRemoveResponseOverride(target);
    },
    [onRemoveOverrideByApiName, onRemoveResponseOverride, normalizedRequests],
  );

  const handleClear = useCallback(() => {
    setSelectedRequestId(null);
    onClear();
  }, [onClear, setSelectedRequestId]);

  return (
    <div className={clsx('flex min-h-0 flex-1 flex-col overflow-hidden bg-bg-primary', className)}>
      <ResizablePanels
        leftPanel={
          <RequestList
            filters={requestFilters}
            requests={filteredRequests}
            onClear={handleClear}
            selectedRequestId={selectedRequestId}
            onSelectRequest={setSelectedRequestId}
            onHideApi={hideApi}
            pinnedFieldsByRequestId={allPinnedFieldsWithValues}
            onUnpinField={unpinField}
            filterText={filterText}
            onFilterChange={setFilterText}
          />
        }
        rightPanel={
          <RequestDetail
            request={selectedRequest}
            pinnedFields={currentPinnedFields}
            onPinField={pinField}
            onUnpinField={unpinField}
            onReorderPinnedFields={reorderPinnedFields}
            modificationEnabled={modificationEnabled}
            onSetResponseOverride={onSetResponseOverride}
            onRemoveResponseOverride={onRemoveResponseOverride}
          />
        }
        defaultLeftWidth={defaultLeftWidth}
        minLeftWidth={minLeftWidth}
        maxLeftWidth={maxLeftWidth}
        storageKey={storageKey}
      />
      {showStatusBar ? (
        isStatusExpanded ? (
          <StatusPanel
            count={filteredRequests.length}
            hiddenApis={hiddenApis}
            modifiedApis={modifiedApis}
            onShow={showApi}
            onRemoveOverride={handleRemoveOverrideByApiName}
            onRemoveAllOverrides={onRemoveAllOverrides}
            onEdit={NOOP}
            onCollapse={() => setStatusExpanded(false)}
            showRequestCases={false}
            onImportClick={onImportClick}
            showEdit={false}
          />
        ) : (
          <BottomStatusBar
            count={filteredRequests.length}
            hiddenCount={hiddenApis.length}
            modifiedCount={modifiedApis.length}
            onExpand={() => setStatusExpanded(true)}
            showRequestCases={false}
            onImportClick={onImportClick}
          />
        )
      ) : null}
    </div>
  );
};
