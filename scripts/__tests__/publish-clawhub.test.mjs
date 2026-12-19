import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { clawHubMetadata, submitClawHubSkill, writeClawHubConfig } from '../publish-clawhub.mjs';

it('uses the release tag version while preserving the Skill body and Mearl metadata', () => {
  const skill = '---\nname: design-overlay\nversion: "3.1.0"\ndescription: Example\nmetadata:\n  mearl: true\n---\n# 设计稿对比\n\nversion: body\n';
  const result = clawHubMetadata(skill, 'design-overlay', '3.11.1');
  expect(result.slug).toBe('mearl-design-overlay');
  expect(result.displayName).toBe('Mearl 设计稿对比');
  expect(result.markdown).toContain('version: "3.11.1"\n');
  expect(result.markdown).toContain('metadata:\n  mearl: true\n');
  expect(result.markdown).toMatch(/---\n# 设计稿对比\n\nversion: body\n$/);
});

it('keeps the core mearl slug and title without duplicating the Mearl prefix', () => {
  const skill = '---\nname: mearl\nversion: "3.11.0"\ndescription: Core\n---\n# Mearl\n\nBody\n';
  const result = clawHubMetadata(skill, 'mearl', '3.11.1');
  expect(result.slug).toBe('mearl');
  expect(result.displayName).toBe('Mearl');
});

it('skips a conflict only when the registry already has that version', async () => {
  const publish = () => ({ ok: false, error: 'HTTP 409: Version 3.11.1 already exists' });
  await expect(submitClawHubSkill(publish, () => true)).resolves.toEqual({ status: 'already published' });
  await expect(submitClawHubSkill(publish, () => false)).rejects.toThrow('already exists');
});

it('returns published or pending-publication status on success', async () => {
  const publish = () => ({
    ok: true,
    result: { ok: true, status: 'pending-publication', versionId: 'ver_123' },
  });
  await expect(submitClawHubSkill(publish)).resolves.toEqual({
    status: 'pending-publication',
    versionId: 'ver_123',
  });
});

it('retries rate limits with a bounded number of attempts', async () => {
  const delay = vi.fn();
  const limited = { ok: false, error: 'HTTP 429 Too Many Requests' };
  const accepted = { ok: true, result: { ok: true, status: 'published', versionId: 'ver_456' } };
  const publish = vi.fn().mockReturnValueOnce(limited).mockReturnValueOnce(accepted);
  await expect(submitClawHubSkill(publish, null, delay)).resolves.toEqual({
    status: 'published',
    versionId: 'ver_456',
  });
  expect(delay).toHaveBeenCalledExactlyOnceWith(30_000);

  const alwaysLimited = vi.fn().mockReturnValue(limited);
  await expect(submitClawHubSkill(alwaysLimited, null, delay)).rejects.toThrow('429');
  expect(alwaysLimited).toHaveBeenCalledTimes(3);
});

it('writes an isolated ClawHub config file with owner-only permissions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clawhub-config-test-'));
  try {
    const configPath = join(root, 'config.json');
    await writeClawHubConfig(configPath, 'clh_test_token');
    const parsed = JSON.parse(await readFile(configPath, 'utf8'));
    expect(parsed).toEqual({ registry: 'https://clawhub.ai', token: 'clh_test_token' });
    if (process.platform !== 'win32') {
      const info = await stat(configPath);
      expect(info.mode & 0o777).toBe(0o600);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
