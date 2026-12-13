import type { ToolboxUiComponent } from '@mearl/browser-core';
import type { CapturedRequest } from '../panel/types';
import type { RequestInspectorCommand, ToolboxRequestInput } from './RequestInspector';

export const MAX_HOST_COMPONENTS = 8;
export const DEFAULT_INSPECTOR_MAX_REQUESTS = 2000;
export const MAX_INSPECTOR_REQUESTS = 5000;

export interface HostComponentBounds {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface MountedHostComponentState {
  key: string;
  mountId: number;
  kind: ToolboxUiComponent;
  bounds: HostComponentBounds;
  props: Record<string, unknown>;
  requests: CapturedRequest[];
  inspectorCommand?: RequestInspectorCommand;
}

export interface HostComponentAction {
  type: string;
  [key: string]: unknown;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeNameValueList(value: unknown): Array<{ name: string; value: string }> {
  if (!Array.isArray(value)) return [];
  const result: Array<{ name: string; value: string }> = [];
  for (const item of value) {
    if (!isPlainRecord(item) || typeof item.name !== 'string') continue;
    const rawValue = item.value;
    result.push({
      name: item.name,
      value:
        typeof rawValue === 'string'
          ? rawValue
          : rawValue === null || rawValue === undefined
            ? ''
            : String(rawValue),
    });
  }
  return result;
}

function normalizeTimestampMs(item: Record<string, unknown>): number {
  if (typeof item.timestampMs === 'number' && Number.isFinite(item.timestampMs)) {
    return item.timestampMs;
  }
  if (typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)) {
    return item.timestamp;
  }
  if (typeof item.timestamp === 'string' && item.timestamp.trim()) {
    const parsed = Date.parse(item.timestamp);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function formatClockTime(timestampMs: number): string {
  if (!timestampMs) return '';
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function normalizeToolboxRequest(
  item: ToolboxRequestInput | Record<string, unknown>,
): CapturedRequest {
  const record = item as Record<string, unknown>;
  if (!isPlainRecord(record) || typeof record.id !== 'number' || !Number.isFinite(record.id)) {
    throw new Error('Each request must be an object with a finite numeric id');
  }
  const timestampMs = normalizeTimestampMs(record);
  const timestamp =
    typeof record.timestamp === 'string' ? record.timestamp : formatClockTime(timestampMs);
  const rawOverride = record.responseOverride;
  const responseOverride =
    isPlainRecord(rawOverride) && typeof rawOverride.apiName === 'string'
      ? (rawOverride as unknown as CapturedRequest['responseOverride'])
      : undefined;

  const normalized: CapturedRequest = {
    ...(record as Partial<CapturedRequest>),
    id: record.id,
    apiName: typeof record.apiName === 'string' ? record.apiName : '',
    url: typeof record.url === 'string' ? record.url : '',
    method: typeof record.method === 'string' && record.method ? record.method : 'GET',
    status: typeof record.status === 'number' && Number.isFinite(record.status) ? record.status : 0,
    statusText: typeof record.statusText === 'string' ? record.statusText : '',
    timestamp,
    timestampMs,
    duration:
      typeof record.duration === 'number' && Number.isFinite(record.duration) ? record.duration : 0,
    headers: normalizeNameValueList(record.headers),
    responseHeaders: normalizeNameValueList(record.responseHeaders),
    queryString: normalizeNameValueList(record.queryString),
    postData: record.postData ?? null,
    isProxy: Boolean(record.isProxy),
    proxyRequestUrl: typeof record.proxyRequestUrl === 'string' ? record.proxyRequestUrl : null,
    proxyData: record.proxyData ?? null,
    responseBody: record.responseBody ?? null,
  };
  if (responseOverride !== undefined) {
    normalized.responseOverride = responseOverride;
  } else {
    delete normalized.responseOverride;
  }
  return normalized;
}

function normalizeInspectorRequests(
  value: unknown,
  maxCount = MAX_INSPECTOR_REQUESTS,
): CapturedRequest[] {
  if (!Array.isArray(value)) {
    throw new Error('requests must be an array');
  }
  const limit = Math.max(1, Math.min(MAX_INSPECTOR_REQUESTS, Math.trunc(maxCount)));
  const items: CapturedRequest[] = [];
  for (const item of value) {
    items.push(normalizeToolboxRequest(item as Record<string, unknown>));
  }
  return items.length > limit ? items.slice(items.length - limit) : items;
}

function upsertInspectorRequests(
  existing: CapturedRequest[],
  incomingRaw: unknown,
  maxCount: number,
): CapturedRequest[] {
  if (!Array.isArray(incomingRaw)) {
    throw new Error('requests must be an array');
  }
  if (incomingRaw.length === 0) return existing;
  const next = existing.slice();
  const indexById = new Map<number, number>();
  for (let i = 0; i < next.length; i += 1) {
    indexById.set(next[i].id, i);
  }
  for (const rawItem of incomingRaw) {
    if (!isPlainRecord(rawItem) || typeof rawItem.id !== 'number' || !Number.isFinite(rawItem.id)) {
      throw new Error('Each request must be an object with a finite numeric id');
    }
    const existingIndex = indexById.get(rawItem.id);
    if (existingIndex === undefined) {
      indexById.set(rawItem.id, next.length);
      next.push(normalizeToolboxRequest(rawItem));
      continue;
    }
    const prev = next[existingIndex];
    const hasOverrideField = Object.hasOwn(rawItem, 'responseOverride');
    const mergedRaw: Record<string, unknown> = {
      ...prev,
      ...rawItem,
    };
    if (hasOverrideField) {
      if (rawItem.responseOverride === null || rawItem.responseOverride === undefined) {
        delete mergedRaw.responseOverride;
      }
    } else if (prev.responseOverride !== undefined) {
      mergedRaw.responseOverride = prev.responseOverride;
    }
    next[existingIndex] = normalizeToolboxRequest(mergedRaw);
  }
  const limit = Math.max(1, Math.min(MAX_INSPECTOR_REQUESTS, Math.trunc(maxCount)));
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function getHostComponent(
  components: Record<string, MountedHostComponentState>,
  key: string,
): MountedHostComponentState | undefined {
  return Object.hasOwn(components, key) ? components[key] : undefined;
}

export function createHostComponentState(
  key: string,
  mountId: number,
  kind: ToolboxUiComponent,
  bounds: HostComponentBounds,
  rawProps?: Record<string, unknown>,
): MountedHostComponentState {
  const initial: MountedHostComponentState = {
    key,
    mountId,
    kind,
    bounds,
    props: Object.create(null) as Record<string, unknown>,
    requests: [],
  };
  return rawProps ? mergeHostComponentProps(initial, rawProps) : initial;
}

export function mergeHostComponentProps(
  current: MountedHostComponentState,
  patch: Record<string, unknown>,
): MountedHostComponentState {
  if (!isPlainRecord(patch)) {
    throw new Error('Host component props must be an object');
  }
  const nextProps = Object.assign(Object.create(null) as Record<string, unknown>, current.props);
  let nextRequests = current.requests;
  for (const [propKey, propValue] of Object.entries(patch)) {
    if (propKey === '__proto__' || propKey === 'constructor' || propKey === 'prototype') {
      continue;
    }
    if (current.kind === 'request-inspector' && propKey === 'requests') {
      nextRequests =
        propValue === undefined
          ? []
          : normalizeInspectorRequests(propValue, MAX_INSPECTOR_REQUESTS);
      continue;
    }
    if (propValue === undefined) {
      delete nextProps[propKey];
    } else {
      nextProps[propKey] = propValue;
    }
  }
  return {
    ...current,
    props: nextProps,
    requests: nextRequests,
  };
}

function nextCommandVersion(current: MountedHostComponentState): number {
  return (current.inspectorCommand?.version ?? 0) + 1;
}

export function applyHostComponentAction(
  current: MountedHostComponentState,
  action: HostComponentAction,
): { next: MountedHostComponentState; result: unknown } {
  if (current.kind === 'request-inspector') {
    switch (action.type) {
      case 'upsertRequests': {
        const maxCount =
          typeof action.maxCount === 'number' && Number.isFinite(action.maxCount)
            ? action.maxCount
            : DEFAULT_INSPECTOR_MAX_REQUESTS;
        const nextRequests = upsertInspectorRequests(current.requests, action.requests, maxCount);
        return {
          next: { ...current, requests: nextRequests },
          result: { count: nextRequests.length },
        };
      }
      case 'setRequests': {
        const maxCount =
          typeof action.maxCount === 'number' && Number.isFinite(action.maxCount)
            ? action.maxCount
            : MAX_INSPECTOR_REQUESTS;
        const nextRequests = normalizeInspectorRequests(action.requests, maxCount);
        return {
          next: { ...current, requests: nextRequests },
          result: { count: nextRequests.length },
        };
      }
      case 'clearRequests': {
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
        );
        if (Object.hasOwn(nextProps, 'selectedRequestId')) {
          nextProps.selectedRequestId = null;
        }
        return {
          next: {
            ...current,
            props: nextProps,
            requests: [],
            inspectorCommand: { version: nextCommandVersion(current), type: 'clear' },
          },
          result: { count: 0 },
        };
      }
      case 'selectRequest': {
        const requestId = action.requestId;
        if (requestId !== null && (typeof requestId !== 'number' || !Number.isFinite(requestId))) {
          throw new Error('selectRequest requires a finite numeric requestId or null');
        }
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
        );
        if (Object.hasOwn(nextProps, 'selectedRequestId')) {
          nextProps.selectedRequestId = requestId;
        }
        return {
          next: {
            ...current,
            props: nextProps,
            inspectorCommand: {
              version: nextCommandVersion(current),
              type: 'select',
              requestId,
            },
          },
          result: { selectedRequestId: requestId },
        };
      }
      case 'setFilterText': {
        if (typeof action.text !== 'string') {
          throw new Error('setFilterText requires a string text');
        }
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
        );
        if (Object.hasOwn(nextProps, 'filterText')) {
          nextProps.filterText = action.text;
        }
        return {
          next: {
            ...current,
            props: nextProps,
            inspectorCommand: {
              version: nextCommandVersion(current),
              type: 'filter',
              text: action.text,
            },
          },
          result: { filterText: action.text },
        };
      }
      default:
        throw new Error(`Unsupported action "${action.type}" for component "${current.kind}"`);
    }
  }

  if (current.kind === 'code-editor') {
    switch (action.type) {
      case 'setCode': {
        if (typeof action.code !== 'string') {
          throw new Error('setCode requires a string code');
        }
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
          { code: action.code },
        );
        return {
          next: { ...current, props: nextProps },
          result: null,
        };
      }
      case 'openSearch': {
        const nextVersion =
          (typeof current.props.openSearchVersion === 'number'
            ? current.props.openSearchVersion
            : 0) + 1;
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
          { openSearchVersion: nextVersion },
        );
        return {
          next: { ...current, props: nextProps },
          result: null,
        };
      }
      case 'closeSearch': {
        const nextVersion =
          (typeof current.props.closeSearchVersion === 'number'
            ? current.props.closeSearchVersion
            : 0) + 1;
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
          { closeSearchVersion: nextVersion },
        );
        return {
          next: { ...current, props: nextProps },
          result: null,
        };
      }
      default:
        throw new Error(`Unsupported action "${action.type}" for component "${current.kind}"`);
    }
  }

  if (current.kind === 'json-tree') {
    switch (action.type) {
      case 'setData': {
        const nextProps = Object.assign(
          Object.create(null) as Record<string, unknown>,
          current.props,
          { data: action.data },
        );
        return {
          next: { ...current, props: nextProps },
          result: null,
        };
      }
      default:
        throw new Error(`Unsupported action "${action.type}" for component "${current.kind}"`);
    }
  }

  throw new Error(`Unsupported host component "${String(current.kind)}"`);
}
