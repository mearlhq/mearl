import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizePluginToolboxContribution } from '../pluginRegistry';

const toolbox = {
  version: 1,
  title: 'Tool',
  page: { type: 'sandbox', entry: 'assets/toolbox/index.html', commands: ['read'] },
};

const tempDirs: string[] = [];

function createTempSkill(): { root: string; entry: string } {
  const root = mkdtempSync(join(tmpdir(), 'mearl-icon-test-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  const entry = join(root, 'scripts', 'main.mjs');
  writeFileSync(entry, 'export default () => {};\n');
  return { root, entry };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('plugin toolbox icon metadata', () => {
  it.each([
    'wrench',
    'https://example.com/tool.svg',
    'http://example.com/tool.png',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="blue" d="M0 0h4v4"/></svg>',
    'data:image/png;base64,aGVsbG8=',
  ])('preserves a valid icon source during registration: %s', icon => {
    expect(normalizePluginToolboxContribution({ ...toolbox, icon: ` ${icon} ` })?.icon).toBe(icon);
  });

  it.each([
    'javascript:alert(1)',
    'file:///tmp/a.svg',
    'https://user:secret@example.com/icon.png',
    '<div>not svg</div>',
    'x'.repeat(32769),
  ])('rejects unsupported icon metadata', icon => {
    expect(() => normalizePluginToolboxContribution({ ...toolbox, icon })).toThrow('toolbox.icon');
  });

  it('inlines relative SVG and PNG icon files from the skill directory', () => {
    const { root, entry } = createTempSkill();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>';
    writeFileSync(join(root, 'assets', 'icon.svg'), `  ${svg}\n`);
    writeFileSync(join(root, 'assets', 'icon.png'), Buffer.from('fake-png-bytes'));

    expect(
      normalizePluginToolboxContribution(
        { ...toolbox, icon: 'assets/icon.svg' },
        { pluginEntry: entry },
      )?.icon,
    ).toBe(svg);

    expect(
      normalizePluginToolboxContribution(
        { ...toolbox, icon: './assets/icon.png' },
        { pluginEntry: entry },
      )?.icon,
    ).toBe(`data:image/png;base64,${Buffer.from('fake-png-bytes').toString('base64')}`);
  });

  it('rejects missing, escaping, symlink-escaping, or invalid relative icon files', () => {
    const { root, entry } = createTempSkill();
    const outsideDir = mkdtempSync(join(tmpdir(), 'mearl-icon-outside-'));
    tempDirs.push(outsideDir);
    const outsideSvg = join(outsideDir, 'secret.svg');
    writeFileSync(outsideSvg, '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    symlinkSync(outsideSvg, join(root, 'assets', 'escape.svg'));
    writeFileSync(join(root, 'assets', 'bad.svg'), '<div>not svg</div>');

    expect(() =>
      normalizePluginToolboxContribution(
        { ...toolbox, icon: 'assets/missing.svg' },
        { pluginEntry: entry },
      ),
    ).toThrow('toolbox.icon file not found');

    expect(() =>
      normalizePluginToolboxContribution(
        { ...toolbox, icon: '../secret.svg' },
        { pluginEntry: entry },
      ),
    ).toThrow('toolbox.icon');

    expect(() =>
      normalizePluginToolboxContribution(
        { ...toolbox, icon: 'assets/escape.svg' },
        { pluginEntry: entry },
      ),
    ).toThrow('inside the skill directory');

    expect(() =>
      normalizePluginToolboxContribution(
        { ...toolbox, icon: 'assets/bad.svg' },
        { pluginEntry: entry },
      ),
    ).toThrow('must be a valid SVG or image');
  });
});
