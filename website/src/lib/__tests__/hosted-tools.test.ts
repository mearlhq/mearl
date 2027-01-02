import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectStandaloneToolboxSkills, renderHostedToolHtml } from '../hosted-tools.mjs';

const repoRoot = resolve(import.meta.dirname, '../../../..');

describe('hosted-tools website builder', () => {
  it('discovers standalone skills and renders self-contained hosted HTML with Preact and bridge', async () => {
    const skills = await collectStandaloneToolboxSkills(repoRoot);
    expect(skills.some(item => item.skill === 'format-converter')).toBe(true);

    const html = await renderHostedToolHtml(repoRoot, 'format-converter');
    expect(html).toBeTruthy();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain('<script data-mearl-runtime>');
    expect(html).toContain('<script data-mearl-bridge>');
    expect(html).toContain('mearlFormatCodec');
    expect(await renderHostedToolHtml(repoRoot, 'nonexistent-skill')).toBeNull();
  });
});
