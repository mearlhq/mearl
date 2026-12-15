import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertVaultTargetAllowed,
  getVaultSecret,
  listVaultSecrets,
  matchesVaultOrigin,
  normalizeVaultOrigin,
  redactSecretFromValue,
  redactSecretString,
  removeVaultSecret,
  setVaultSecret,
} from '../vault.js';
import { runVaultCli } from '../vaultCli.js';
import { UnifiedClient } from '../unified.js';

describe('local vault storage, origin guard, and redaction', () => {
  let dir: string;
  const prevDir = process.env.MEARL_VAULT_DIR;
  const prevBackend = process.env.MEARL_VAULT_BACKEND;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mearl-vault-test-'));
    process.env.MEARL_VAULT_DIR = dir;
    process.env.MEARL_VAULT_BACKEND = 'file';
  });

  afterEach(() => {
    if (prevDir === undefined) delete process.env.MEARL_VAULT_DIR;
    else process.env.MEARL_VAULT_DIR = prevDir;
    if (prevBackend === undefined) delete process.env.MEARL_VAULT_BACKEND;
    else process.env.MEARL_VAULT_BACKEND = prevBackend;
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('encrypts secrets at rest and never exposes plaintext in list or metadata', () => {
    const secretValue = 'S3cr3t!Pass#2026';
    const meta = setVaultSecret('staging_pwd', secretValue, {
      origins: ['https://staging.example.com'],
      description: 'Staging admin login',
    });

    expect(meta.name).toBe('staging_pwd');
    expect(meta.origins).toEqual(['https://staging.example.com']);
    expect((meta as any).value).toBeUndefined();

    const rawFile = readFileSync(join(dir, 'vault.enc'), 'utf8');
    expect(rawFile).not.toContain(secretValue);
    expect(rawFile).not.toContain('staging_pwd');

    const listed = listVaultSecrets();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe('staging_pwd');
    expect(JSON.stringify(listed)).not.toContain(secretValue);

    const loaded = getVaultSecret('staging_pwd');
    expect(loaded.value).toBe(secretValue);

    expect(removeVaultSecret('staging_pwd')).toBe(true);
    expect(listVaultSecrets()).toEqual([]);
  });

  it('enforces exact and wildcard origin matching and rejects spoofed or cross-surface targets', () => {
    expect(normalizeVaultOrigin('https://Login.Example.COM/')).toBe('https://login.example.com');
    expect(normalizeVaultOrigin('https://*.Example.COM')).toBe('https://*.example.com');
    expect(() => normalizeVaultOrigin('https://example.com/login')).toThrow(/path/);
    expect(() => normalizeVaultOrigin('javascript:alert(1)')).toThrow(/http or https/);

    expect(matchesVaultOrigin('https://app.example.com/login', 'https://*.example.com')).toBe(true);
    expect(matchesVaultOrigin('https://evil-example.com/login', 'https://*.example.com')).toBe(
      false,
    );
    expect(matchesVaultOrigin('http://app.example.com/login', 'https://*.example.com')).toBe(false);

    const webSecret = setVaultSecret('web_only', 'top-secret', {
      origins: ['https://*.example.com'],
    });
    expect(() =>
      assertVaultTargetAllowed(webSecret, { url: 'https://auth.example.com/signin' }),
    ).not.toThrow();
    expect(() =>
      assertVaultTargetAllowed(webSecret, { url: 'https://phishing.test/signin' }),
    ).toThrow(/not allowed on origin/);
    expect(() => assertVaultTargetAllowed(webSecret, { url: 'file:///etc/passwd' })).toThrow(
      /non-HTTP\(S\)/,
    );
    expect(() =>
      assertVaultTargetAllowed(webSecret, { appId: 'com.apple.Terminal', title: 'Terminal' }),
    ).toThrow(/restricted to web origins/);

    const desktopSecret = setVaultSecret('desktop_only', 'desktop-secret', {
      apps: ['com.example.App'],
    });
    expect(() =>
      assertVaultTargetAllowed(desktopSecret, { appId: 'com.example.App' }),
    ).not.toThrow();
    expect(() => assertVaultTargetAllowed(desktopSecret, { appId: 'com.other.App' })).toThrow(
      /not allowed in desktop app/,
    );
    expect(() =>
      assertVaultTargetAllowed(desktopSecret, { url: 'https://auth.example.com/' }),
    ).toThrow(/restricted to desktop apps/);
  });

  it('deeply redacts secrets from responses and error strings', () => {
    const secret = 'p@ss/word?123';
    const raw = {
      action: { name: 'page_type', success: true },
      observation: {
        effects: {
          focus: { value: secret },
          texts: [{ text: `echo=${encodeURIComponent(secret)}` }],
        },
      },
    };
    const scrubbed = redactSecretFromValue(raw, secret, 'my_pwd');
    expect(JSON.stringify(scrubbed)).not.toContain(secret);
    expect(JSON.stringify(scrubbed)).not.toContain(encodeURIComponent(secret));
    expect(scrubbed.observation.effects.focus.value).toBe('<vault:my_pwd>');
    expect(redactSecretString(`failed typing ${secret}`, secret, 'my_pwd')).toBe(
      'failed typing <vault:my_pwd>',
    );
  });

  it('injects vault secrets in UnifiedClient.invoke page_type with origin verification and redaction', async () => {
    const secretValue = 'MyUltraSecret99!';
    setVaultSecret('corp_login', secretValue, { origins: ['https://login.example.com'] });

    const client = new UnifiedClient();
    const routed = vi.spyOn(client as any, 'invokeRouted');

    // Allowed origin: injects real secret and scrubs any echoed value in observation
    routed.mockImplementation(async (action: string, payload: any) => {
      if (action === 'tab_list') {
        return { tabs: [{ tabId: 7, url: 'https://login.example.com/oauth' }] };
      }
      if (action === 'page_type') {
        expect(payload.text).toBe(secretValue);
        expect(payload.secret).toBeUndefined();
        return {
          action: { name: 'page_type', success: true },
          observation: { effects: { focus: { value: payload.text } } },
        };
      }
      throw new Error(`Unexpected action ${action}`);
    });

    const result = await client.invoke('page_type', {
      tabId: 7,
      selector: '@e6',
      secret: 'corp_login',
    });
    expect(result.vault).toEqual({ key: 'corp_login', redacted: true });
    expect(result.observation.effects.focus.value).toBe('<vault:corp_login>');
    expect(JSON.stringify(result)).not.toContain(secretValue);

    // Disallowed origin: blocked BEFORE page_type is ever sent
    routed.mockReset();
    routed.mockImplementation(async (action: string) => {
      if (action === 'tab_list') {
        return { tabs: [{ tabId: 8, url: 'https://evil.example.org/phish' }] };
      }
      throw new Error('page_type must not be called on disallowed origin');
    });
    await expect(
      client.invoke('page_type', { tabId: 8, selector: '@e1', secret: 'corp_login' }),
    ).rejects.toThrow(/not allowed on origin/);
    expect(routed).toHaveBeenCalledTimes(1);
    expect(routed).toHaveBeenCalledWith('tab_list', {}, expect.any(Object));

    // Error redaction when downstream throws a message containing the secret
    routed.mockReset();
    routed.mockImplementation(async (action: string) => {
      if (action === 'tab_list') {
        return { tabs: [{ tabId: 7, url: 'https://login.example.com/oauth' }] };
      }
      throw new Error(`Input rejected value ${secretValue}`);
    });
    await expect(
      client.invoke('page_type', { tabId: 7, selector: '@e6', secret: 'corp_login' }),
    ).rejects.toThrow('Input rejected value <vault:corp_login>');

    // Both text and secret rejected
    await expect(
      client.invoke('page_type', { tabId: 7, selector: '@e6', text: 'abc', secret: 'corp_login' }),
    ).rejects.toThrow(/either text or secret/);

    // Secret inside run_actions rejected
    await expect(
      client.invoke('run_actions', {
        tabId: 7,
        actions: [{ action: 'page_type', selector: '@e6', secret: 'corp_login' }],
      }),
    ).rejects.toThrow(/must be invoked directly/);
  });

  it('supports vault CLI set (--value-env), list, check, and remove', async () => {
    process.env.TEST_VAULT_SECRET = 'CliSecret#42';
    const stdout: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => {
      stdout.push(String(chunk));
      return true;
    });
    try {
      expect(
        await runVaultCli([
          'set',
          'cli_key',
          '--origin',
          'https://portal.example.com',
          '--value-env',
          'TEST_VAULT_SECRET',
        ]),
      ).toBe(0);
      expect(stdout.join('')).not.toContain('CliSecret#42');

      stdout.length = 0;
      expect(await runVaultCli(['list', '--json'])).toBe(0);
      const parsed = JSON.parse(stdout.join(''));
      expect(parsed.entries).toHaveLength(1);
      expect(parsed.entries[0].name).toBe('cli_key');
      expect(stdout.join('')).not.toContain('CliSecret#42');

      stdout.length = 0;
      expect(
        await runVaultCli(['check', 'cli_key', '--origin', 'https://portal.example.com/home']),
      ).toBe(0);
      expect(JSON.parse(stdout.join('')).allowed).toBe(true);

      stdout.length = 0;
      expect(await runVaultCli(['remove', 'cli_key'])).toBe(0);
      expect(JSON.parse(stdout.join('')).removed).toBe(true);
    } finally {
      delete process.env.TEST_VAULT_SECRET;
    }
  });
});
