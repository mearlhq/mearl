import { describe, expect, it } from 'vitest';
import { computeJsonDiff, hasDiffChanges } from '../jsonDiff';

describe('computeJsonDiff', () => {
  it('detects added, removed, and modified keys while ignoring key order', () => {
    const before = JSON.stringify({ b: 2, a: 1, removedKey: 'old' });
    const after = JSON.stringify({ a: 1, b: 3, addedKey: true });

    const diff = computeJsonDiff(before, after);

    expect(hasDiffChanges(diff)).toBe(true);
    expect(diff.stats).toEqual({ added: 1, removed: 1, modified: 1, unchanged: 1 });

    const byKey = Object.fromEntries((diff.children ?? []).map(child => [child.key, child]));
    expect(byKey.a.status).toBe('unchanged');
    expect(byKey.b.status).toBe('modified');
    expect(byKey.b.before).toBe(2);
    expect(byKey.b.after).toBe(3);
    expect(byKey.removedKey.status).toBe('removed');
    expect(byKey.addedKey.status).toBe('added');
  });

  it('reports no changes for semantically identical JSON with different formatting and key order', () => {
    const before = '{"a":1,"nested":{"x":true,"y":null}}';
    const after = '{\n  "nested": {\n    "y": null,\n    "x": true\n  },\n  "a": 1\n}';

    const diff = computeJsonDiff(before, after);

    expect(hasDiffChanges(diff)).toBe(false);
    expect(diff.status).toBe('unchanged');
  });

  it('recursively unwraps nested JSON strings when parseNestedStrings is enabled', () => {
    const before = JSON.stringify({
      payload: JSON.stringify({ page: 1, filter: 'all', keep: true }),
    });
    const after = JSON.stringify({
      payload: JSON.stringify({ page: 2, filter: 'all', keep: true }),
    });

    const structured = computeJsonDiff(before, after, { parseNestedStrings: true });
    const payloadNode = structured.children?.[0];
    expect(payloadNode?.nestedFormat).toBe('json');
    expect(payloadNode?.kind).toBe('object');
    expect(payloadNode?.stats).toEqual({ added: 0, removed: 0, modified: 1, unchanged: 2 });

    const raw = computeJsonDiff(before, after, { parseNestedStrings: false });
    const rawPayloadNode = raw.children?.[0];
    expect(rawPayloadNode?.nestedFormat).toBeUndefined();
    expect(rawPayloadNode?.kind).toBe('primitive');
    expect(rawPayloadNode?.status).toBe('modified');
  });

  it('diffs URL query parameters structurally', () => {
    const before = 'https://example.com/search?q=mearl&page=1&sort=asc';
    const after = 'https://example.com/search?q=mearl&page=2&lang=zh';

    const diff = computeJsonDiff(before, after);

    expect(hasDiffChanges(diff)).toBe(true);
    expect(diff.nestedFormat).toBe('url');
    const queryNode = diff.children?.find(child => child.key === 'query');
    expect(queryNode?.status).toBe('modified');
    expect(queryNode?.kind).toBe('object');

    const queryChildren = Object.fromEntries(
      (queryNode?.children ?? []).map(child => [child.key, child]),
    );
    expect(queryChildren.q.status).toBe('unchanged');
    expect(queryChildren.page.status).toBe('modified');
    expect(queryChildren.page.before).toBe('1');
    expect(queryChildren.page.after).toBe('2');
    expect(queryChildren.sort.status).toBe('removed');
    expect(queryChildren.lang.status).toBe('added');
  });

  it('aligns object arrays by unique id instead of shifting every subsequent index', () => {
    const before = JSON.stringify([
      { id: 'u1', name: 'Alice' },
      { id: 'u2', name: 'Bob' },
    ]);
    const after = JSON.stringify([
      { id: 'u0', name: 'Zero' },
      { id: 'u1', name: 'Alice' },
      { id: 'u2', name: 'Bobby' },
    ]);

    const diff = computeJsonDiff(before, after);

    expect(diff.kind).toBe('array');
    const u1 = diff.children?.find(child => child.path.includes('id=u1'));
    const u2 = diff.children?.find(child => child.path.includes('id=u2'));
    const u0 = diff.children?.find(child => child.path.includes('id=u0'));

    expect(u1?.status).toBe('unchanged');
    expect(u2?.status).toBe('modified');
    expect(u0?.status).toBe('added');
  });

  it('falls back to index alignment when array IDs collide across number and string types', () => {
    const before = JSON.stringify([
      { id: 1, name: 'num' },
      { id: '1', name: 'str' },
    ]);
    const after = JSON.stringify([
      { id: 1, name: 'num-updated' },
      { id: '1', name: 'str' },
    ]);

    const diff = computeJsonDiff(before, after);

    expect(diff.children).toHaveLength(2);
    expect(diff.children?.map(child => child.path)).toEqual(['$[0]', '$[1]']);
    expect(diff.children?.[0].status).toBe('modified');
    expect(diff.children?.[1].status).toBe('unchanged');
  });

  it('checks equality at maxDepth without false-positive modified status', () => {
    const equalDeep = { a: { b: { c: 1 } } };
    const equalDiff = computeJsonDiff(equalDeep, { a: { b: { c: 1 } } }, { maxDepth: 2 });
    expect(hasDiffChanges(equalDiff)).toBe(false);

    const unequalDiff = computeJsonDiff(equalDeep, { a: { b: { c: 2 } } }, { maxDepth: 2 });
    expect(hasDiffChanges(unequalDiff)).toBe(true);
  });

  it('handles primitive and null root values', () => {
    expect(hasDiffChanges(computeJsonDiff('null', 'null'))).toBe(false);
    const diff = computeJsonDiff('123', '456');
    expect(diff.kind).toBe('primitive');
    expect(diff.status).toBe('modified');
  });
});
