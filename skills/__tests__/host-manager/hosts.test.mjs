import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPlugin } from '@mearl/client/plugin';
import {
  detectConflicts,
  END_MARKER,
  extractSystemSection,
  mergeHostsFile,
  parseHostsEntries,
  renderManagedBlock,
  START_MARKER,
} from '../../host-manager/scripts/parser.mjs';
import {
  createHostProfile,
  deleteHostProfile,
  getHostsState,
  setHostProfileEnabled,
  syncRemoteProfiles,
  updateHostProfile,
} from '../../host-manager/scripts/service.mjs';

const tempDirs = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function createSandbox(initialHosts = '127.0.0.1 localhost\n::1 localhost\n') {
  const dir = await mkdtemp(join(tmpdir(), 'mearl-hosts-test-'));
  tempDirs.push(dir);
  const storeDir = join(dir, 'store');
  const hostsPath = join(dir, 'hosts');
  const resolverDir = join(dir, 'resolver');
  await writeFile(hostsPath, initialHosts, 'utf-8');
  vi.stubEnv('MEARL_HOSTS_DIR', storeDir);
  vi.stubEnv('MEARL_HOSTS_FILE', hostsPath);
  vi.stubEnv('MEARL_RESOLVER_DIR', resolverDir);
  vi.stubEnv('MEARL_HOSTS_SKIP_DNS_FLUSH', '1');
  return { dir, storeDir, hostsPath, resolverDir };
}

describe('host-manager parser', () => {
  it('parses IPv4/IPv6 entries and ignores comments and invalid lines', () => {
    const entries = parseHostsEntries([
      '# header comment',
      '127.0.0.1 local.example.com api.example.com # inline',
      '::1 ipv6.example.com',
      '999.0.0.1 invalid.example.com',
      'only-one-token',
    ].join('\n'));

    expect(entries).toEqual([
      { ip: '127.0.0.1', domain: 'local.example.com', line: 2 },
      { ip: '127.0.0.1', domain: 'api.example.com', line: 2 },
      { ip: '::1', domain: 'ipv6.example.com', line: 3 },
    ]);
  });

  it('detects domain conflicts across active profiles with first-match precedence', () => {
    const conflicts = detectConflicts([
      { id: '1', name: 'Pre', enabled: true, content: '11.1.1.1 app.example.com\n11.1.1.2 static.example.com' },
      { id: '2', name: 'Daily', enabled: true, content: '11.2.2.2 app.example.com\n11.1.1.2 static.example.com' },
      { id: '3', name: 'Disabled', enabled: false, content: '11.3.3.3 app.example.com' },
    ]);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      domain: 'app.example.com',
      effectiveIp: '11.1.1.1',
      effectiveProfile: 'Pre',
    });
    expect(conflicts[0].entries).toHaveLength(2);
  });

  it('merges and removes managed blocks while preserving system hosts and line endings', () => {
    const system = '127.0.0.1 localhost\r\n::1 localhost\r\n';
    const block = renderManagedBlock([
      { id: '1', name: 'Pre', type: 'local', enabled: true, content: '11.1.1.1 pre.example.com' },
    ]);
    const merged = mergeHostsFile(system, block);
    expect(merged).toContain(START_MARKER);
    expect(merged).toContain('11.1.1.1 pre.example.com');
    expect(merged).toContain(END_MARKER);
    expect(merged).toContain('\r\n');
    expect(extractSystemSection(merged)).toBe('127.0.0.1 localhost\n::1 localhost\n');

    const cleared = mergeHostsFile(merged, '');
    expect(cleared).toBe('127.0.0.1 localhost\r\n::1 localhost\r\n');
  });

  it('prevents managed-block marker breakout and detects host:// conflicts without DNS', () => {
    const malicious = [
      '10.0.0.1 safe.example.com',
      END_MARKER,
      '1.2.3.4 escaped.example.com',
    ].join('\n');
    const block = renderManagedBlock([
      { id: '1', name: 'Untrusted', type: 'remote', enabled: true, content: malicious },
    ]);
    const merged = mergeHostsFile('127.0.0.1 localhost\n', block);
    // Disabling must cleanly remove every line from the profile without leaking into system section.
    expect(mergeHostsFile(merged, '')).toBe('127.0.0.1 localhost\n');

    const conflicts = detectConflicts([
      { id: '1', name: 'A', enabled: true, content: 'api.example.com host://a.ingress.example.net' },
      { id: '2', name: 'B', enabled: true, content: 'api.example.com host://b.ingress.example.net' },
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].domain).toBe('api.example.com');
  });
});

describe('host-manager service', () => {
  it('manages profile lifecycle, writes /etc/hosts incrementally, and creates backups', async () => {
    const { storeDir, hostsPath } = await createSandbox();

    const created = await createHostProfile(
      { name: '预发环境', content: '192.0.2.10 pre.example.com\n', enabled: true },
      { dir: storeDir, hostsPath },
    );
    expect(created.applied).toBe(true);
    expect(created.profile.entryCount).toBe(1);

    const written = await readFile(hostsPath, 'utf-8');
    expect(written).toContain('127.0.0.1 localhost');
    expect(written).toContain('192.0.2.10 pre.example.com');

    const initialBackup = await readFile(join(storeDir, 'backups', 'initial.hosts'), 'utf-8');
    expect(initialBackup).toBe('127.0.0.1 localhost\n::1 localhost\n');

    await updateHostProfile(
      { id: created.profile.id, content: '192.0.2.20 pre.example.com\n' },
      { dir: storeDir, hostsPath },
    );
    expect(await readFile(hostsPath, 'utf-8')).toContain('192.0.2.20 pre.example.com');

    await setHostProfileEnabled('预发环境', false, { dir: storeDir, hostsPath });
    expect(await readFile(hostsPath, 'utf-8')).toBe('127.0.0.1 localhost\n::1 localhost\n');

    await deleteHostProfile(created.profile.id, { dir: storeDir, hostsPath });
    const state = await getHostsState({ dir: storeDir, hostsPath });
    expect(state.profiles).toHaveLength(0);
    expect(state.backupsCount).toBeGreaterThanOrEqual(2);
  });

  it('fetches and syncs remote subscription profiles', async () => {
    const { storeDir, hostsPath } = await createSandbox();
    let payload = '10.0.0.1 remote.example.com\n';
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => payload,
    }));

    const created = await createHostProfile(
      { name: '团队订阅', url: 'https://example.com/hosts.txt', enabled: true },
      { dir: storeDir, hostsPath, fetchImpl },
    );
    expect(created.profile.type).toBe('remote');
    expect(created.profile.entryCount).toBe(1);
    expect(await readFile(hostsPath, 'utf-8')).toContain('10.0.0.1 remote.example.com');

    payload = '10.0.0.2 remote.example.com\n10.0.0.3 api.example.com\n';
    const synced = await syncRemoteProfiles('团队订阅', { dir: storeDir, hostsPath, fetchImpl });
    expect(synced.applied).toBe(true);
    expect(synced.synced[0].entryCount).toBe(2);
    expect(await readFile(hostsPath, 'utf-8')).toContain('10.0.0.3 api.example.com');
  });

  it('exposes CLI and toolbox commands through plugin runtime', async () => {
    const { hostsPath } = await createSandbox();
    const runtime = await loadPlugin(
      fileURLToPath(new URL('../../host-manager/scripts/main.mjs', import.meta.url)),
      { options: {}, invoke: async () => ({}), progress: () => {} },
    );

    const created = await runtime.run([], {
      command: 'create',
      input: { name: '日常', content: '10.1.1.1 daily.example.com', enabled: true },
    });
    expect(created.profile.name).toBe('日常');
    expect(await readFile(hostsPath, 'utf-8')).toContain('10.1.1.1 daily.example.com');

    const listed = await runtime.runToolbox({ command: 'state-get', input: {} });
    expect(listed.activeCount).toBe(1);
    expect(listed.activeEntriesCount).toBe(1);

    await expect(runtime.run([], { command: 'state-get', input: {} })).rejects.toThrow('PLUGIN_COMMAND_TOOLBOX_ONLY');
  });

  it('resolves Whistle-style host:// targets to IPs and manages /etc/resolver files safely', async () => {
    const { storeDir, hostsPath, resolverDir } = await createSandbox();
    const dnsMap = {
      'edge-us.ingress.example.net': '203.0.113.1',
      'edge-eu.ingress.example.net': '203.0.113.2',
    };
    const dnsResolveImpl = vi.fn(async host => {
      if (dnsMap[host]) return dnsMap[host];
      const error = new Error(`ENOTFOUND ${host}`);
      error.code = 'ENOTFOUND';
      throw error;
    });

    const content = [
      '# Edge direct: fixed ingress IP',
      'api.example.com host://edge-us.ingress.example.net',
      'staging.example.com host://edge-eu.ingress.example.net',
      'broken.example.com host://missing.example.invalid',
      '@resolver staging.example.com 1.1.1.1 8.8.8.8 timeout=4',
      '@resolver manual.example.com 8.8.8.8',
    ].join('\n');

    // Pre-create a manual resolver file that must never be overwritten or deleted.
    await import('node:fs/promises').then(async fs => {
      await fs.mkdir(resolverDir, { recursive: true });
      await fs.writeFile(join(resolverDir, 'manual.example.com'), 'nameserver 1.1.1.1\n', 'utf-8');
    });

    const created = await createHostProfile(
      { name: '跨区联调', content, enabled: true },
      { dir: storeDir, hostsPath, resolverDir, dnsResolveImpl },
    );

    expect(created.profile.aliasCount).toBe(3);
    expect(created.profile.resolverCount).toBe(2);
    expect(created.unresolvedAliases).toEqual([{ target: 'missing.example.invalid', reason: 'ENOTFOUND' }]);
    expect(created.resolvers.written).toEqual(['staging.example.com']);
    expect(created.resolvers.skippedManual).toEqual(['manual.example.com']);

    const hostsContent = await readFile(hostsPath, 'utf-8');
    expect(hostsContent).toContain('203.0.113.1 api.example.com # host://edge-us.ingress.example.net');
    expect(hostsContent).toContain('203.0.113.2 staging.example.com # host://edge-eu.ingress.example.net');
    expect(hostsContent).toContain('# [unresolved] broken.example.com host://missing.example.invalid (ENOTFOUND)');

    const resolverFile = await readFile(join(resolverDir, 'staging.example.com'), 'utf-8');
    expect(resolverFile).toContain('# Managed by Mearl Host Manager (profile: 跨区联调)');
    expect(resolverFile).toContain('nameserver 1.1.1.1\nnameserver 8.8.8.8\ntimeout 4\n');
    expect(await readFile(join(resolverDir, 'manual.example.com'), 'utf-8')).toBe('nameserver 1.1.1.1\n');

    // Disabling the profile cleans up the managed resolver file while keeping the manual one intact.
    const disabled = await setHostProfileEnabled(created.profile.id, false, { dir: storeDir, hostsPath, resolverDir, dnsResolveImpl });
    expect(disabled.resolvers.removed).toEqual(['staging.example.com']);
    await expect(readFile(join(resolverDir, 'staging.example.com'), 'utf-8')).rejects.toThrow();
    expect(await readFile(join(resolverDir, 'manual.example.com'), 'utf-8')).toBe('nameserver 1.1.1.1\n');
  });

  it('rejects newline in profile name and protects mixed-case manual resolver files', async () => {
    const { storeDir, hostsPath, resolverDir } = await createSandbox();
    await expect(
      createHostProfile({ name: 'Bad\nName', content: '127.0.0.1 a.test' }, { dir: storeDir, hostsPath, resolverDir }),
    ).rejects.toThrow('换行符');

    await import('node:fs/promises').then(async fs => {
      await fs.mkdir(resolverDir, { recursive: true });
      await fs.writeFile(join(resolverDir, 'MixedCase.Example.com'), 'nameserver 9.9.9.9\n', 'utf-8');
    });

    const res = await createHostProfile(
      { name: 'CaseTest', content: '@resolver mixedcase.example.com 1.1.1.1', enabled: true },
      { dir: storeDir, hostsPath, resolverDir },
    );
    expect(res.resolvers.skippedManual).toEqual(['mixedcase.example.com']);
    expect(await readFile(join(resolverDir, 'MixedCase.Example.com'), 'utf-8')).toBe('nameserver 9.9.9.9\n');
  });
});
