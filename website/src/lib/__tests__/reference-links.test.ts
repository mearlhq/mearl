import { describe, expect, it, vi } from 'vitest';
import { referenceLinksPlugin } from '../reference-links.mjs';

const root = new URL('../../../../', import.meta.url);
const visitor = referenceLinksPlugin('/mearl/').element;

describe('compiled reference links', () => {
  it.each([
    ['../mcp-server/README.md#configuration', '/mearl/reference/mcp.html#configuration'],
    ['README.zh-CN.md', '/mearl/zh/reference/cli-sdk.html'],
    [
      '../../docs/browser-bundles.md#page-runtimes',
      'https://github.com/mearlhq/mearl/blob/main/docs/browser-bundles.md#page-runtimes',
    ],
    [
      '../../skills/mearl/SKILL.md',
      'https://github.com/mearlhq/mearl/blob/main/skills/mearl/SKILL.md',
    ],
    ['../../skills', 'https://github.com/mearlhq/mearl/tree/main/skills'],
  ])('resolves %s relative to the source file', (href, expected) => {
    const setProperty = vi.fn();
    const node = { properties: { href } };
    visitor.visit(node, { fileURL: new URL('packages/client/README.md', root), setProperty });
    expect(setProperty).toHaveBeenCalledWith(node, 'href', expected);
  });

  it.each(['skills/README.md', 'skills/README.zh-CN.md'])(
    'keeps Skill card anchors consistent in %s',
    source => {
      const setProperty = vi.fn();
      const node = { properties: { href: 'design-overlay/SKILL.md' } };
      visitor.visit(node, { fileURL: new URL(source, root), setProperty });
      expect(setProperty).toHaveBeenCalledWith(node, 'id', 'design-overlay');
      expect(setProperty).toHaveBeenCalledWith(
        node,
        'href',
        'https://github.com/mearlhq/mearl/blob/main/skills/design-overlay/SKILL.md',
      );
    },
  );

  it.each(['#setup', 'https://example.com/'])('preserves %s', href => {
    const setProperty = vi.fn();
    visitor.visit(
      { properties: { href } },
      { fileURL: new URL('packages/client/README.zh-CN.md', root), setProperty },
    );
    expect(setProperty).not.toHaveBeenCalled();
  });
});
