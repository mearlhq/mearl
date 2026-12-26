// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const assets = join(process.cwd(), 'skills/host-manager/assets/toolbox');

afterEach(() => {
  document.body.innerHTML = '';
  delete window.mearl;
  vi.restoreAllMocks();
});

async function mount({ initialState, systemSnapshot } = {}) {
  const html = await readFile(join(assets, 'index.html'), 'utf8');
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');

  let state = initialState ?? {
    hostsPath: '/etc/hosts',
    permission: { hostsPath: '/etc/hosts', platform: 'darwin', writable: false, hasAcl: false, canGrantAcl: true, method: 'elevated' },
    profiles: [
      {
        id: 'p1',
        name: '预发环境',
        type: 'local',
        enabled: true,
        content: '192.0.2.10 pre.example.com',
        url: '',
        entryCount: 1,
        lastSyncedAt: null,
        lastSyncError: null,
      },
      {
        id: 'p2',
        name: '日常环境',
        type: 'local',
        enabled: true,
        content: '198.51.100.20 pre.example.com',
        url: '',
        entryCount: 1,
        lastSyncedAt: null,
        lastSyncError: null,
      },
    ],
    conflicts: [
      {
        domain: 'pre.example.com',
        effectiveIp: '192.0.2.10',
        effectiveProfile: '预发环境',
        entries: [
          { profileId: 'p1', profileName: '预发环境', ip: '192.0.2.10', line: 1 },
          { profileId: 'p2', profileName: '日常环境', ip: '198.51.100.20', line: 1 },
        ],
      },
    ],
    activeCount: 2,
    activeEntriesCount: 2,
    backupsCount: 1,
  };

  let onChange;
  const invoke = vi.fn(async (command, input) => {
    if (command === 'state-get') return state;
    if (command === 'system-read') {
      return systemSnapshot ?? {
        hostsPath: '/etc/hosts',
        content: '127.0.0.1 localhost\n\n# --- MEARL HOSTS START ---\n192.0.2.10 pre.example.com\n# --- MEARL HOSTS END ---\n',
        entryCount: 2,
      };
    }
    if (command === 'profile-toggle') {
      state = {
        ...state,
        profiles: state.profiles.map(item => (item.id === input.id ? { ...item, enabled: input.enabled } : item)),
        conflicts: [],
        activeCount: state.profiles.filter(item => (item.id === input.id ? input.enabled : item.enabled)).length,
      };
      const profile = state.profiles.find(item => item.id === input.id);
      return { profile, applied: true, state };
    }
    if (command === 'profile-create') {
      const created = {
        id: 'p3',
        name: input.name,
        type: input.type || 'local',
        enabled: Boolean(input.enabled),
        content: input.content || '',
        url: input.url || '',
        entryCount: 1,
      };
      state = { ...state, profiles: [...state.profiles, created] };
      return { profile: created, applied: created.enabled, state };
    }
    if (command === 'permission-grant') {
      state = {
        ...state,
        permission: { ...state.permission, writable: true, hasAcl: true, method: 'acl' },
      };
      return state.permission;
    }
    if (command === 'permission-revoke') {
      state = {
        ...state,
        permission: { ...state.permission, writable: false, hasAcl: false, method: 'elevated' },
      };
      return state.permission;
    }
    if (command === 'profile-delete') {
      const deleted = state.profiles.find(item => item.id === input.id);
      state = {
        ...state,
        profiles: state.profiles.filter(item => item.id !== input.id),
      };
      return { deleted, applied: true, state };
    }
    if (command === 'dns-flush') {
      return { flushed: true, command: 'dscacheutil -flushcache' };
    }
    return {};
  });

  window.mearl = {
    ready: async () => ({ locale: 'zh_CN' }),
    invoke,
    onContextChange(callback) {
      onChange = callback;
      callback({ locale: 'zh_CN' });
    },
  };

  await import(`data:text/javascript;base64,${Buffer.from(await readFile(join(assets, 'app.js'), 'utf8')).toString('base64')}#${Math.random()}`);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('state-get', {}));
  await vi.waitFor(() => expect(document.getElementById('app').getAttribute('aria-busy')).toBe('false'));
  return { invoke, onChange };
}

describe('host-manager toolbox UI', () => {
  it('renders profiles, conflicts, toggles switches, and inspects system hosts', async () => {
    const { invoke, onChange } = await mount();

    expect(document.querySelectorAll('#profile-list .list-item')).toHaveLength(2);
    expect(document.getElementById('conflict-banner').hidden).toBe(false);
    expect(document.getElementById('permission-label').textContent).toBe('免密授权');

    document.getElementById('conflict-toggle').click();
    expect(document.getElementById('conflict-list').hidden).toBe(false);

    const firstToggle = document.querySelector('#profile-list input[type="checkbox"]');
    firstToggle.checked = false;
    firstToggle.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('profile-toggle', { id: 'p1', enabled: false }));
    expect(invoke).toHaveBeenCalledWith('host.toast', expect.objectContaining({ type: 'success' }));
    expect(document.getElementById('conflict-banner').hidden).toBe(true);

    document.getElementById('system-item').click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('system-read', {}));
    expect(document.getElementById('system-content').value).toContain('127.0.0.1 localhost');

    document.getElementById('permission-btn').click();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('permission-grant', {}));
    await vi.waitFor(() => expect(document.getElementById('permission-label').textContent).toBe('已免密'));

    onChange({ locale: 'en_US' });
    expect(document.querySelector('.section-title').textContent).toBe('Profiles');
  });

  it('creates a new local profile from the editor form', async () => {
    const { invoke } = await mount();

    document.getElementById('new-btn').click();
    document.getElementById('editor-name').value = '本地联调';
    document.getElementById('editor-content').value = '127.0.0.1 dev.example.com';
    document.getElementById('editor-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('profile-create', {
      name: '本地联调',
      type: 'local',
      url: '',
      content: '127.0.0.1 dev.example.com',
      enabled: true,
    }));
    expect(document.querySelectorAll('#profile-list .list-item')).toHaveLength(3);
  });

  it('uses in-page dialog confirmation for delete and revoke ACL (no window.confirm)', async () => {
    const confirmSpy = vi.fn(() => {
      throw new Error('window.confirm must not be used in sandboxed toolbox');
    });
    const originalConfirm = window.confirm;
    window.confirm = confirmSpy;
    try {
      const { invoke } = await mount({
        initialState: {
          hostsPath: '/etc/hosts',
          permission: { hostsPath: '/etc/hosts', platform: 'darwin', writable: true, hasAcl: true, canGrantAcl: true, method: 'acl' },
          profiles: [
            { id: 'p1', name: '预发环境', type: 'local', enabled: true, content: '11.1.1.1 a.com', url: '', entryCount: 1 },
          ],
          conflicts: [],
          activeCount: 1,
          activeEntriesCount: 1,
          backupsCount: 0,
        },
      });

      // Click profile item to open detail view, then click delete and confirm via <dialog>.
      document.querySelector('#profile-list .item-main').click();
      document.getElementById('delete-btn').click();
      expect(document.getElementById('confirm-message').textContent).toContain('预发环境');
      document.getElementById('confirm-ok').click();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('profile-delete', { id: 'p1' }));

      // Revoke ACL via <dialog>.
      document.getElementById('permission-btn').click();
      document.getElementById('confirm-ok').click();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('permission-revoke', {}));
      expect(confirmSpy).not.toHaveBeenCalled();
    } finally {
      window.confirm = originalConfirm;
    }
  });
});
