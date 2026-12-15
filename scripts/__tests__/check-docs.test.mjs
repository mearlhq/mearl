import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDocsCheck } from '../check-docs.mjs';

const tempDirs = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function createFixture(files) {
  const dir = await mkdtemp(join(tmpdir(), 'mearl-check-docs-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content);
  }
  return dir;
}

describe('check-docs', () => {
  it('passes on a clean bilingual repo', async () => {
    const dir = await createFixture({
      'README.md': '# Demo\n\n## 开始\n\n见 [指南](docs/guide.md#细节)。\n\n## 许可证\n\nApache-2.0\n',
      'README.en.md': '# Demo\n\n## Start\n\nSee [guide](docs/guide.en.md#details).\n\n## License\n\nApache-2.0\n',
      'docs/guide.md': '# 指南\n\n## 细节\n\nOK\n',
      'docs/guide.en.md': '# Guide\n\n## Details\n\nOK\n',
      'packages/client/README.md': '# Client\n\n## Usage\n\nHello\n\n## License\n\nApache-2.0\n',
      'packages/client/README.en.md': '# Client\n\n## Usage\n\nHello\n\n## License\n\nApache-2.0\n',
      'packages/client/guides/related-skills.md': '# Skills\n\n{{setup}} plugin install\n',
    });
    expect(runDocsCheck(dir)).toEqual([]);
  });

  it('catches post-License content, bilingual drift, broken links, oversized READMEs, and guide issues', async () => {
    const dir = await createFixture({
      'plugins/example/README.md': '[Plugin](gone.md)',
      'website/README.md': '[Website](gone.md)',
      'packages/demo/README.md': [
        '# Demo',
        '## Intro',
        'See [missing](docs/nope.md) and [bad anchor](../../docs/ref.md#missing).',
        '## License',
        'Apache-2.0',
        '### Stranded section',
        'Extra trailing content.',
        ...Array.from({ length: 260 }, (_, i) => `line ${i}`),
      ].join('\n'),
      'packages/demo/README.en.md': '# Demo\n\n## Intro\n\nOnly one section.\n',
      'docs/ref.md': '# Ref\n\n## Real\n',
      'packages/client/guides/related-skills.md': '# Skills\n\n## Contents\n\nnpx @mearl/setup plugin install\n',
    });
    const errors = runDocsCheck(dir);
    expect(errors.some(e => e.includes('exceeds the 260-line'))).toBe(true);
    expect(errors.some(e => e.includes('heading after "## License"'))).toBe(true);
    expect(errors.some(e => e.includes('section count mismatch'))).toBe(true);
    for (const file of ['packages/demo/README.md', 'plugins/example/README.md', 'website/README.md']) {
      expect(errors.some(e => e.includes(file) && e.includes('broken relative link'))).toBe(true);
    }
    expect(errors.some(e => e.includes('missing anchor "#missing"'))).toBe(true);
    expect(errors.some(e => e.includes('omit "## Contents"'))).toBe(true);
    expect(errors.some(e => e.includes('use the {{setup}} placeholder'))).toBe(true);
  });
});
