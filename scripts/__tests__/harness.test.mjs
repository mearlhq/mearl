import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildChromeArgs,
  createHarnessReport,
  deriveExtensionId,
  generateExtensionKey,
} from '../harness/index.mjs';
import { startInteractionLab } from '../harness/interaction-lab.mjs';

describe('verification harness foundation', () => {
  it('generates deterministic Chrome extension IDs from RSA public keys', () => {
    const generated = generateExtensionKey();
    expect(generated.id).toMatch(/^[a-p]{32}$/);
    expect(deriveExtensionId(generated.base64)).toBe(generated.id);
  });

  it('builds isolated Chrome flags including macOS mock keychain when on darwin', () => {
    const args = buildChromeArgs({
      profileDir: '/tmp/profile',
      extensions: ['/tmp/ext'],
      headless: true,
      ignoreCertErrors: true,
    });
    expect(args).toContain('--headless=new');
    expect(args).toContain('--user-data-dir=/tmp/profile');
    expect(args).toContain('--load-extension=/tmp/ext');
    expect(args).toContain('--disable-extensions-except=/tmp/ext');
    expect(args).toContain('--ignore-certificate-errors');
    if (process.platform === 'darwin') {
      expect(args).toContain('--use-mock-keychain');
    }
  });

  it('writes structured proof.json and artifacts via HarnessReport', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mearl-harness-test-'));
    try {
      const report = await createHarnessReport({ name: 'unit-check', artifactsDir: dir });
      report.setMeta('suite', 'test');
      const val = await report.step('ok-step', async () => ({ count: 2 }));
      expect(val).toEqual({ count: 2 });
      await report.saveArtifact('nested/note.txt', 'hello');
      const summary = await report.finalize({ passed: true });
      expect(summary.passed).toBe(true);
      expect(existsSync(join(dir, 'proof.json'))).toBe(true);
      expect(await readFile(join(dir, 'nested/note.txt'), 'utf8')).toBe('hello');
      const written = JSON.parse(await readFile(join(dir, 'proof.json'), 'utf8'));
      expect(written.name).toBe('unit-check');
      expect(written.steps).toHaveLength(1);
      expect(written.artifacts).toContain('nested/note.txt');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('serves deterministic Interaction Lab routes and API responses', async () => {
    const lab = await startInteractionLab();
    try {
      const home = await fetch(lab.origin + '/');
      assert.equal(home.status, 200);
      const html = await home.text();
      expect(html).toContain('Mearl Interaction Lab');
      expect(html).toContain('multiline-editor');

      const frame = await fetch(lab.origin + '/frame.html');
      assert.equal(frame.status, 200);
      expect(await frame.text()).toContain('Frame Action');

      const api = await (await fetch(lab.origin + '/api/items?view=detail')).json();
      expect(api).toEqual({ source: 'live', view: 'detail', count: 2 });
    } finally {
      await lab.close();
    }
  });
});
