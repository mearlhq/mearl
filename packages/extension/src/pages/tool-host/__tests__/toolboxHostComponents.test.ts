import { describe, expect, it } from 'vitest';
import {
  applyHostComponentAction,
  createHostComponentState,
  getHostComponent,
  mergeHostComponentProps,
  normalizeToolboxRequest,
} from '../toolboxHostComponents';

const BOUNDS = { top: 0, left: 0, width: 800, height: 600 };

function makeRequest(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    apiName: `mtop.demo.api.${id}`,
    url: `https://example.com/api/${id}`,
    method: 'GET',
    status: 200,
    type: 'xhr',
    timestampMs: 1700000000000 + id,
    duration: 25,
    responseBody: { ok: true, id },
    ...overrides,
  };
}

describe('toolboxHostComponents state helpers', () => {
  it('separates initial requests from props for request-inspector and updates incrementally', () => {
    const initial = createHostComponentState('main', 1, 'request-inspector', BOUNDS, {
      requests: [makeRequest(1)],
      modificationEnabled: true,
    });
    expect(initial.requests).toHaveLength(1);
    expect(initial.props).toEqual({ modificationEnabled: true });

    const withOverride = applyHostComponentAction(initial, {
      type: 'upsertRequests',
      requests: [
        makeRequest(1, {
          responseOverride: {
            apiName: 'mtop.demo.api.1',
            originalData: { ok: true, id: 1 },
            modifiedData: { ok: false },
          },
        }),
        makeRequest(2),
      ],
    });
    expect(withOverride.result).toEqual({ count: 2 });
    expect(withOverride.next.requests[0].responseOverride?.modifiedData).toEqual({ ok: false });

    // Updating packet fields without mentioning responseOverride preserves the active override.
    const packetUpdate = applyHostComponentAction(withOverride.next, {
      type: 'upsertRequests',
      requests: [makeRequest(1, { status: 201, duration: 40 })],
    });
    expect(packetUpdate.next.requests[0].status).toBe(201);
    expect(packetUpdate.next.requests[0].responseOverride?.modifiedData).toEqual({ ok: false });

    // Explicitly passing responseOverride: null clears the override.
    const clearedOverride = applyHostComponentAction(packetUpdate.next, {
      type: 'upsertRequests',
      requests: [makeRequest(1, { responseOverride: null })],
    });
    expect(clearedOverride.next.requests[0].responseOverride).toBeUndefined();
  });

  it('normalizes malformed sandbox requests without NaN timestamps or crashes', () => {
    const normalized = normalizeToolboxRequest({
      id: 7,
      timestamp: 1700000000000,
      apiName: null as unknown as string,
      method: '',
      status: Number.NaN,
      headers: [
        null as unknown as { name: string; value: string },
        { name: 'x-id', value: 123 as unknown as string },
      ],
    });
    expect(normalized.id).toBe(7);
    expect(normalized.timestampMs).toBe(1700000000000);
    expect(normalized.timestamp).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(normalized.apiName).toBe('');
    expect(normalized.method).toBe('GET');
    expect(normalized.status).toBe(0);
    expect(normalized.headers).toEqual([{ name: 'x-id', value: '123' }]);
  });

  it('drives imperative inspector commands without locking uncontrolled props', () => {
    const uncontrolled = createHostComponentState('main', 1, 'request-inspector', BOUNDS, {
      requests: [makeRequest(1), makeRequest(2), makeRequest(3)],
    });
    const selected = applyHostComponentAction(uncontrolled, {
      type: 'selectRequest',
      requestId: 2,
    });
    expect(selected.next.props.selectedRequestId).toBeUndefined();
    expect(selected.next.inspectorCommand).toEqual({
      version: 1,
      type: 'select',
      requestId: 2,
    });

    const filtered = applyHostComponentAction(selected.next, {
      type: 'setFilterText',
      text: 'api.2',
    });
    expect(filtered.next.props.filterText).toBeUndefined();
    expect(filtered.next.inspectorCommand).toEqual({
      version: 2,
      type: 'filter',
      text: 'api.2',
    });

    const trimmed = applyHostComponentAction(filtered.next, {
      type: 'upsertRequests',
      requests: [makeRequest(4)],
      maxCount: 2,
    });
    expect(trimmed.next.requests.map(item => item.id)).toEqual([3, 4]);

    const cleared = applyHostComponentAction(trimmed.next, { type: 'clearRequests' });
    expect(cleared.next.requests).toEqual([]);
    expect(cleared.next.inspectorCommand).toEqual({ version: 3, type: 'clear' });
  });

  it('guards prototype keys and supports code-editor and json-tree actions', () => {
    expect(getHostComponent({}, 'toString')).toBeUndefined();

    const editor = createHostComponentState('ed', 1, 'code-editor', BOUNDS, {
      code: '{}',
      language: 'json',
      ['__proto__']: { polluted: true },
    });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();

    const searched = applyHostComponentAction(editor, { type: 'openSearch' });
    expect(searched.next.props.openSearchVersion).toBe(1);
    const updatedCode = applyHostComponentAction(searched.next, {
      type: 'setCode',
      code: '{"a":1}',
    });
    expect(updatedCode.next.props.code).toBe('{"a":1}');

    const tree = createHostComponentState('tree', 2, 'json-tree', BOUNDS, { data: { a: 1 } });
    const updatedTree = applyHostComponentAction(tree, { type: 'setData', data: { b: 2 } });
    expect(updatedTree.next.props.data).toEqual({ b: 2 });

    expect(() => mergeHostComponentProps(editor, [] as unknown as Record<string, unknown>)).toThrow(
      'must be an object',
    );
    expect(() => applyHostComponentAction(tree, { type: 'unknown' })).toThrow('Unsupported action');
  });
});
