import { describe, expect, it, vi } from 'vitest';
import type { PageUploadTransfer } from '@mearl/browser-core';
import { randomBytes } from 'node:crypto';
import { ControlSessionRegistry } from '../control-session.js';
import { ControlSessionManager } from '../control-session-manager.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

describe('control sessions', () => {
  it('scopes staged extension upload chunks to the dispatched tab, session, and request', async () => {
    const read = vi.fn();
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      supportsUploadTransfer: () => true,
      invoke: read,
      cleanup: vi.fn(),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const { session } = await manager.manageSession({ operation: 'new' });
      const sessionId = session.sessionId;
      const { artifactId } = await manager.artifacts.create('picture.png', sessionId);
      await manager.artifacts.write(artifactId, 0, 'YWJj', sessionId);
      manager.artifacts.complete(artifactId, 3, sessionId);
      const params = { tabId: 1, selector: '#upload', files: [{ artifactId }] };
      let transferId = '';
      read.mockImplementation(async (action, data, transport, _deadline, trusted) => {
        expect([action, transport, trusted]).toEqual(['page_upload', 'extension', true]);
        const transfer: PageUploadTransfer = data.stagedUpload;
        expect(transfer.files).toEqual([{ filename: 'picture.png', bytes: 3 }]);
        expect(data).not.toHaveProperty('filePaths');
        transferId = transfer.id;
        const request = { id: transferId, tabId: 1, fileIndex: 0, offset: 0 };
        expect(() => manager.readUploadChunk({ ...request, tabId: 2 })).toThrow(
          'Unknown page upload',
        );
        expect(() => manager.readUploadChunk({ ...request, fileIndex: 1 })).toThrow(
          'Unknown page upload',
        );
        return manager.readUploadChunk(request);
      });
      await expect(manager.invoke('page_upload', params)).rejects.toThrow('ARTIFACT_NOT_FOUND');
      expect(read).not.toHaveBeenCalled();
      await expect(manager.invoke('page_upload', params, sessionId)).resolves.toMatchObject({
        base64: 'YWJj',
        bytes: 3,
        totalBytes: 3,
      });
      expect(() =>
        manager.readUploadChunk({
          id: transferId,
          tabId: 1,
          fileIndex: 0,
          offset: 0,
        }),
      ).toThrow('Unknown page upload');
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('releases the tab when its new control session cannot be returned before the deadline', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const cleanup = vi.fn(async () => {});
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'cdp',
      invoke: vi.fn(async () => {
        clock.mockReturnValue(2000);
        return { tabId: 1, opened: true, navigation: { status: 'pending' } };
      }),
      cleanup,
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      await expect(
        manager.invoke('tab_open', { url: 'https://example.test/' }, 'new', 'cdp', 'local', 2000),
      ).rejects.toThrow('deadline exceeded before returning the control session');
      expect(cleanup).toHaveBeenCalledWith([1], 'cdp', true);
      expect(manager.registry.list()).toEqual([]);
      expect(manager.registry.blockedTabs()).toEqual([]);
    } finally {
      clock.mockRestore();
      await manager.artifacts.dispose();
    }
  });

  it('manages explicitly created sessions by id and ends only the selected session', async () => {
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({})),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const { session: first } = await manager.manageSession({ operation: 'new' });
      const { session: second } = await manager.manageSession({ operation: 'new' });
      expect(first).toMatchObject({ browserId: 'browser', status: 'active', tabs: [] });
      expect(manager.registry.list()).toEqual([first, second]);
      await expect(manager.manageSession({ operation: 'handoff' })).rejects.toThrow(
        'existing sessionId',
      );
      await expect(manager.releaseBrowser(async () => {})).rejects.toThrow(
        'ACTIVE_CONTROL_SESSIONS',
      );
      await expect(
        manager.manageSession({ operation: 'handoff' }, first.sessionId),
      ).resolves.toMatchObject({
        session: { sessionId: first.sessionId, status: 'user' },
      });
      await expect(
        manager.manageSession({ operation: 'resume' }, first.sessionId),
      ).resolves.toMatchObject({
        session: { sessionId: first.sessionId, status: 'active' },
      });
      await expect(
        manager.manageSession({ operation: 'end' }, first.sessionId),
      ).resolves.toMatchObject({
        session: { sessionId: first.sessionId, status: 'released' },
      });
      expect(manager.registry.list()).toEqual([second]);
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('returns state on ordinary calls and the owned page inventory on handoff', async () => {
    const business = { refs: { record: 'value' }, session: { tabs: [99] } };
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({ tabId: 1, tabs: [{ tabId: 1 }], result: business })),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const id = opened.session.sessionId;
      expect(opened.session).toEqual(manager.registry.state(id));
      expect(opened.session).not.toHaveProperty('tabs');
      for (const action of [
        'page_snapshot',
        'page_screenshot',
        'page_eval',
        'get_requests',
        'get_logs',
        'get_events',
        'tab_list',
      ]) {
        const result = await manager.invoke(action, { tabId: 1 }, id);
        expect(result.session).toEqual(manager.registry.state(id));
        expect(result.session).not.toHaveProperty('tabs');
        expect(result.result).toBe(business);
        expect(result.tabs).toEqual([{ tabId: 1 }]);
      }
      const handoff = await manager.manageSession({ operation: 'handoff' }, id);
      expect(handoff.session).toMatchObject({
        status: 'user',
        tabs: [{ tabId: 1, source: 'attached' }],
      });
      expect(opened.session.status).toBe('active');
      const released = await manager.manageSession({ operation: 'end' }, id);
      expect(released.session).toEqual(manager.registry.info(id));
      expect(released.session.status).toBe('released');
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('allows runtime acknowledgement and cancellation while another operation holds the tab or browser queue', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    let release!: () => void;
    const blocked = new Promise<void>(resolve => {
      release = resolve;
    });
    let started!: () => void;
    const running = new Promise<void>(resolve => {
      started = resolve;
    });
    const gesture = registry.run(undefined, 'page_click', { tabId: 1 }, async () => {
      started();
      await blocked;
    });
    await running;
    const opening = registry.run(undefined, 'tab_open', {}, async () => {});
    let acknowledged = false;
    const acknowledgement = registry.run(
      undefined,
      'page_runtime',
      { tabId: 1, operation: 'get' },
      async () => {
        acknowledged = true;
      },
    );
    try {
      await vi.waitFor(() => expect(acknowledged).toBe(true));
    } finally {
      release();
      await Promise.all([gesture, opening, acknowledgement]);
    }
    expect(
      await registry.run(undefined, 'page_runtime', { tabId: 1, operation: 'send' }, async () =>
        registry.run(
          undefined,
          'page_runtime',
          { tabId: 1, operation: 'cancel' },
          async () => 'cancelled',
        ),
      ),
    ).toBe('cancelled');
  });

  it('preserves session ownership and handoff checks for concurrent runtime transport', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const owner = registry.create('extension');
    registry.claim(owner.sessionId, 1, 'attached');
    const operation = vi.fn(async () => null);
    await expect(
      registry.run(undefined, 'page_runtime', { tabId: 1, operation: 'get' }, operation),
    ).rejects.toThrow('TAB_CONTROLLED_BY_SESSION');
    registry.handoff(owner.sessionId);
    await expect(
      registry.run(owner.sessionId, 'page_runtime', { tabId: 1, operation: 'cancel' }, operation),
    ).rejects.toThrow('CONTROL_SESSION_PAUSED');
    expect(operation).not.toHaveBeenCalled();
  });
  it('retries generated ids without replacing an existing session', () => {
    vi.mocked(randomBytes)
      .mockImplementationOnce(() => Buffer.alloc(6, 1))
      .mockImplementationOnce(() => Buffer.alloc(6, 1))
      .mockImplementationOnce(() => Buffer.alloc(6, 2));
    const registry = new ControlSessionRegistry(() => 'browser');
    const first = registry.create('extension');
    const second = registry.create('cdp');
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(registry.info(first.sessionId)).toEqual(first);
    expect(registry.info(second.sessionId)).toEqual(second);
  });

  it('resolves short ids only while the owning host and browser identity exist', async () => {
    let browserId = 'browser-a';
    const registry = new ControlSessionRegistry(() => browserId);
    const session = registry.create('cdp');
    expect(session.sessionId).toMatch(/^s_[A-Za-z0-9_-]{8}$/);
    expect(registry.find(session.sessionId)).toEqual(session);
    expect(registry.find('s_00000000')).toBeUndefined();
    registry.handoff(session.sessionId);
    expect(registry.find(session.sessionId)?.status).toBe('user');
    await registry.release(session.sessionId, {}, async () => {});
    expect(registry.find(session.sessionId)?.status).toBe('released');
    browserId = 'browser-b';
    expect(registry.find(session.sessionId)).toBeUndefined();
    expect(new ControlSessionRegistry(() => 'browser-a').find(session.sessionId)).toBeUndefined();
  });

  it('rejects extension session actions after disconnection while preserving the session', async () => {
    let transport: 'extension' | 'cdp' = 'extension';
    const invoke = vi.fn(async () => ({ tabId: 1, opened: true }));
    const download = vi.fn();
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => transport,
      invoke,
      cleanup: vi.fn(async () => {}),
      download,
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      transport = 'cdp';
      await expect(
        manager.invoke('page_snapshot', { tabId: 1 }, opened.session.sessionId),
      ).rejects.toThrow('CONTROL_SESSION_TRANSPORT_UNAVAILABLE');
      await expect(
        manager.invoke(
          'page_download',
          { tabId: 1, trigger: { selector: '#download' } },
          opened.session.sessionId,
        ),
      ).rejects.toThrow('CONTROL_SESSION_TRANSPORT_UNAVAILABLE');
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(download).not.toHaveBeenCalled();
      expect(manager.registry.info(opened.session.sessionId).transport).toBe('extension');
      transport = 'extension';
      await manager.invoke('page_snapshot', { tabId: 1 }, opened.session.sessionId);
      expect(invoke).toHaveBeenCalledTimes(2);
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('owns pages opened by download clicks and includes them in scoped release', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'mearl-control-download-'));
    const filePath = path.join(directory, 'result.csv');
    await writeFile(filePath, 'result');
    const cleanup = vi.fn(async () => {});
    const invoke = vi.fn(async () => ({ tabId: 1, opened: true }));
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke,
      cleanup,
      download: vi.fn(async () => ({
        filename: 'result.csv',
        filePath,
        action: { observation: { openedTabs: [{ tabId: 2 }] } },
      })),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const result = await manager.invoke(
        'page_download',
        { tabId: 1, trigger: { selector: '#download' } },
        opened.session.sessionId,
      );
      expect(result.session).not.toHaveProperty('tabs');
      expect(manager.registry.info(result.session.sessionId).tabs).toContainEqual({
        tabId: 2,
        source: 'created',
      });
      await expect(manager.invoke('page_snapshot', { tabId: 2 })).rejects.toThrow(
        'TAB_CONTROLLED_BY_SESSION',
      );
      await manager.manageSession({ operation: 'end' }, opened.session.sessionId);
      expect(cleanup).toHaveBeenCalledWith([1, 2], 'extension', true);
      expect(invoke).toHaveBeenCalledWith(
        'tab_close',
        { tabId: 2, __mearlKeepBrowserOpen: true },
        'extension',
      );
    } finally {
      await manager.artifacts.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('queues new session pages behind in-flight shared resource changes', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    let finish!: () => void;
    const cookie = registry.run(
      undefined,
      'set_cookie',
      { url: 'https://example.com' },
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const session = registry.create('cdp');
    const snapshot = vi.fn(async () => {});
    const page = registry.run(session.sessionId, 'page_snapshot', { tabId: 1 }, snapshot);
    await Promise.resolve();
    expect(snapshot).not.toHaveBeenCalled();
    finish();
    await cookie;
    await page;
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it.each(['page_screenshot', 'run_actions'])(
    'preserves the active target of a visible CDP screenshot during %s',
    async action => {
      const registry = new ControlSessionRegistry(() => 'browser');
      const screenshot = { tabId: 1, captureMode: 'visible' };
      const data =
        action === 'run_actions'
          ? { actions: [{ action: 'page_screenshot', data: screenshot }] }
          : screenshot;
      let finish!: () => void;
      const capturing = vi.fn(
        () =>
          new Promise<void>(resolve => {
            finish = resolve;
          }),
      );
      const first = registry.run(undefined, action, data, capturing, 'cdp');
      const open = vi.fn(async () => {});
      try {
        await vi.waitFor(() => expect(capturing).toHaveBeenCalledOnce());
        const second = registry.run(
          undefined,
          'tab_open',
          { url: 'https://example.test/next-tab', active: true },
          open,
          'cdp',
        );
        await Promise.resolve();
        expect(open).not.toHaveBeenCalled();
        finish();
        await second;
        expect(open).toHaveBeenCalledOnce();
      } finally {
        finish?.();
        await first;
      }
    },
  );

  it.each(['send_request'])(
    'allows %s with concurrent sessions, including unscoped calls and batches',
    async action => {
      for (const transport of ['extension', 'cdp', 'provider'] as const) {
        const registry = new ControlSessionRegistry(() => 'browser');
        const first = registry.create(transport);
        const second = registry.create(transport);
        const data = { url: 'https://example.com/api', method: 'POST', api: 'mtop.example' };
        const operation = vi.fn(async () => ({ success: true }));
        for (const id of [first.sessionId, second.sessionId, undefined]) {
          await expect(registry.run(id, action, data, operation, transport)).resolves.toEqual({
            success: true,
          });
          await expect(
            registry.run(id, 'run_actions', { actions: [{ action, data }] }, operation, transport),
          ).resolves.toEqual({ success: true });
        }
        expect(operation).toHaveBeenCalledTimes(6);
      }
    },
  );

  it.each(['send_request'])(
    'runs %s independently of other requests and page operations',
    async action => {
      const registry = new ControlSessionRegistry(() => 'browser');
      const first = registry.create('extension');
      const second = registry.create('extension');
      let finish!: () => void;
      const operation = vi.fn(
        () =>
          new Promise<void>(resolve => {
            finish = resolve;
          }),
      );
      const pending = registry.run(first.sessionId, action, {}, operation);
      void pending.catch(() => {});
      try {
        await vi.waitFor(() => expect(operation).toHaveBeenCalledOnce());
        await registry.run(second.sessionId, action, {}, async () => {});
        await registry.run(second.sessionId, 'page_snapshot', { tabId: 2 }, async () => {});
      } finally {
        finish?.();
        await pending;
      }
    },
  );

  it.each(['set_rule', 'set_cookie'])(
    'keeps %s protected across sessions and batches',
    async action => {
      const registry = new ControlSessionRegistry(() => 'browser');
      const first = registry.create('extension');
      registry.create('extension');
      const operation = vi.fn(async () => {});
      for (const id of [first.sessionId, undefined]) {
        await expect(registry.run(id, action, {}, operation)).rejects.toThrow(
          'BROWSER_RESOURCE_CONFLICT',
        );
        await expect(
          registry.run(id, 'run_actions', { actions: [{ action, data: {} }] }, operation),
        ).rejects.toThrow('BROWSER_RESOURCE_CONFLICT');
      }
      expect(operation).not.toHaveBeenCalled();
    },
  );

  it('rejects expired page requests before dispatch and keeps later requests ordered', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const active = Promise.withResolvers<void>();
    const first = registry.run(undefined, 'page_eval', { tabId: 1 }, () => active.promise);
    const expired = vi.fn(async () => {});
    const live = vi.fn(async () => {});
    const deadline = Date.now() + 1000;
    const queued = registry.run(undefined, 'page_eval', { tabId: 1 }, expired, 'cdp', deadline);
    const rejected = expect(queued).rejects.toThrow('deadline exceeded before dispatch');
    const following = registry.run(undefined, 'page_eval', { tabId: 1 }, live);
    vi.spyOn(Date, 'now').mockReturnValue(deadline);
    try {
      active.resolve();
      await Promise.all([first, rejected, following]);
      expect(expired).not.toHaveBeenCalled();
      expect(live).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('starts closing with an in-flight request and cancels work queued behind it', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const active = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const first = registry.run(undefined, 'page_eval', { tabId: 1 }, () => {
      started.resolve();
      return active.promise;
    });
    await started.promise;
    const dispatch = vi.fn(async () => {});
    const queued = registry.run(undefined, 'tab_open', {}, dispatch);
    const rejected = expect(queued).rejects.toThrow('browser is closing');
    const close = vi.fn(async () => ({ closed: true }));
    try {
      await expect(registry.closeBrowser(close)).resolves.toEqual({ closed: true });
      await rejected;
      await expect(registry.run(undefined, 'page_eval', { tabId: 2 }, dispatch)).rejects.toThrow(
        'BROWSER_CONTROL_RELEASING',
      );
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      active.resolve();
      await first;
    }
  });

  it.each(['send_request'])('waits for unscoped %s before releasing the browser', async action => {
    const registry = new ControlSessionRegistry(() => 'browser');
    let finish!: () => void;
    const request = registry.run(
      undefined,
      action,
      {},
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const cleanup = vi.fn(async () => {});
    const release = registry.releaseBrowser(cleanup);
    try {
      await Promise.resolve();
      expect(cleanup).not.toHaveBeenCalled();
    } finally {
      finish();
      await request;
      await release;
    }
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it('waits for browser-wide changes before releasing and permits independent app profiles', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    let finish!: () => void;
    const rule = registry.run(
      undefined,
      'set_rule',
      {},
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const cleanup = vi.fn(async () => {});
    const release = registry.releaseBrowser(cleanup);
    await Promise.resolve();
    expect(cleanup).not.toHaveBeenCalled();
    finish();
    await rule;
    await release;
    const first = registry.create('extension');
    registry.create('extension');
    await registry.run(
      first.sessionId,
      'set_app_profile',
      { tabId: 1, enabled: true },
      async () => {},
    );
    await expect(
      registry.run(
        first.sessionId,
        'set_app_profile',
        { tabId: 1, enabled: true, networkControl: { id: 'environment', value: 'pre' } },
        async () => {},
      ),
    ).rejects.toThrow('BROWSER_RESOURCE_CONFLICT');
    await registry.run(
      first.sessionId,
      'set_app_profile',
      { tabId: 1, enabled: true, networkControl: { id: 'environment', value: 'pre' } },
      async () => {},
      'cdp',
    );
  });

  it('validates resume before cleanup and prevents concurrent lifecycle transitions', async () => {
    const cleanup = vi.fn(async () => {});
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'cdp',
      invoke: vi.fn(async () => ({ tabId: 1, opened: true })),
      cleanup,
      download: vi.fn(),
      notify: vi.fn(),
    });
    const opened = await manager.invoke('tab_open', {}, 'new');
    const id = opened.session.sessionId;
    await expect(manager.manageSession({ operation: 'resume' }, id)).rejects.toThrow('not waiting');
    expect(cleanup).not.toHaveBeenCalled();
    manager.registry.handoff(id);
    let finish!: () => void;
    cleanup.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    const resume = manager.userControl(id, 'resume');
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
    await expect(manager.userControl(id, 'resume')).rejects.toThrow('CONTROL_SESSION_RESUMING');
    await expect(manager.manageSession({ operation: 'end' }, id)).rejects.toThrow(
      'CONTROL_SESSION_RESUMING',
    );
    expect(manager.registry.info(id).status).toBe('user');
    finish();
    await resume;
    expect(manager.registry.info(id).status).toBe('active');
    await manager.artifacts.dispose();
  });

  it('keeps scoped batch boundaries, failure evidence and ownership for newly opened pages', async () => {
    const invoke = vi.fn(async (action: string, data: any) => {
      if (action === 'tab_open') return { tabId: 1, opened: true };
      const step = data.actions[0];
      if (step.action === 'tab_open') {
        expect(step.data.__mearlBlockedTabIds).toEqual([9]);
        return {
          results: [
            { step: 0, action: 'tab_open', success: true, data: { tabId: 2, opened: true } },
          ],
        };
      }
      return {
        results: [
          {
            step: 0,
            action: step.action,
            success: false,
            error: 'uncertain',
            stage: 'dispatch-uncertain',
            attempt: { sent: true },
          },
        ],
      };
    });
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke,
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    const opened = await manager.invoke('tab_open', {}, 'new');
    const id = opened.session.sessionId;
    const other = manager.registry.create('extension');
    manager.registry.claim(other.sessionId, 9, 'attached');
    const unsupported = await manager.invoke(
      'run_actions',
      { tabId: 1, actions: [{ action: 'agent_chat_run' }] },
      id,
    );
    expect(unsupported).toMatchObject({
      completedSteps: 0,
      failedStep: 0,
      error: expect.stringContaining('unsupported'),
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    const batch = await manager.invoke(
      'run_actions',
      {
        tabId: 1,
        actions: [
          { action: 'tab_open', data: { url: 'https://example.com' } },
          { action: 'page_click' },
        ],
      },
      id,
    );
    expect(batch).toMatchObject({
      completedSteps: 1,
      failedStep: 1,
      stage: 'dispatch-uncertain',
      attempt: { sent: true },
      results: [
        { step: 0, success: true },
        { step: 1, success: false, error: 'uncertain' },
      ],
    });
    expect(batch.session).not.toHaveProperty('tabs');
    expect(manager.registry.info(batch.session.sessionId).tabs).toContainEqual({
      tabId: 2,
      source: 'created',
    });
    expect(invoke.mock.calls.slice(1).map(call => call[0])).toEqual(['run_actions', 'run_actions']);
    await manager.artifacts.dispose();
  });

  it('preserves legacy batches that open pages without a session', async () => {
    const invoke = vi.fn(async () => ({ completedSteps: 2 }));
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'cdp',
      invoke,
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    const actions = [
      { action: 'tab_open', data: { url: 'https://example.com' } },
      { action: 'page_snapshot', data: { tabId: 1 } },
    ];
    await expect(manager.invoke('run_actions', { tabId: 1, actions })).resolves.toEqual({
      completedSteps: 2,
    });
    expect(invoke).toHaveBeenCalledWith('run_actions', expect.objectContaining({ actions }), 'cdp');
    await manager.artifacts.dispose();
  });

  it('protects sessions against browser-wide operations nested in legacy batches', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    registry.create('cdp');
    const operation = vi.fn(async () => {});
    await expect(
      registry.run(
        undefined,
        'run_actions',
        { actions: [{ action: 'tab_open', data: {} }] },
        operation,
      ),
    ).rejects.toThrow('ACTIVE_CONTROL_SESSIONS');
    await expect(
      registry.run(
        undefined,
        'run_actions',
        { actions: [{ action: 'set_rule', data: {} }] },
        operation,
      ),
    ).rejects.toThrow('BROWSER_RESOURCE_CONFLICT');
    expect(operation).not.toHaveBeenCalled();
  });

  it('protects attached pages and records reused tab_open results accurately', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const first = registry.create('extension');
    const second = registry.create('extension');
    registry.recordResult(first.sessionId, 'tab_open', { tabId: 10, opened: false, reused: true });
    registry.recordResult(first.sessionId, 'tab_open', { tabId: 11, opened: true });
    await expect(
      registry.run(second.sessionId, 'page_click', { tabId: 10 }, async () => {}),
    ).rejects.toThrow('TAB_CONTROLLED');
    await expect(
      registry.run(undefined, 'page_snapshot', { tabId: 10 }, async () => {}),
    ).rejects.toThrow('TAB_CONTROLLED');
    const cleanup = vi.fn(async () => {});
    await registry.release(first.sessionId, {}, cleanup);
    expect(cleanup).toHaveBeenCalledWith([10, 11], [11]);
    registry.claim(second.sessionId, 10, 'attached');
    await registry.release(first.sessionId, {}, cleanup);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('rejects queued actions from an older generation after handoff and resume', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const session = registry.create('cdp');
    let finish!: () => void;
    const first = registry.run(
      session.sessionId,
      'page_click',
      { tabId: 1 },
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const dispatched = vi.fn(async () => {});
    const queued = registry.run(session.sessionId, 'page_click', { tabId: 1 }, dispatched);
    const rejected = expect(queued).rejects.toThrow('CONTROL_SESSION_PAUSED');
    registry.handoff(session.sessionId);
    finish();
    await first;
    await rejected;
    await registry.resume(session.sessionId);
    expect(dispatched).not.toHaveBeenCalled();
    await registry.run(session.sessionId, 'page_click', { tabId: 1 }, dispatched);
    expect(dispatched).toHaveBeenCalledTimes(1);
  });

  it('rechecks legacy calls after queueing and allows independent pages in parallel', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    let finish!: () => void;
    const first = registry.run(
      undefined,
      'page_click',
      { tabId: 1 },
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const old = registry.run(undefined, 'page_click', { tabId: 1 }, async () => {});
    const rejected = expect(old).rejects.toThrow('TAB_CONTROLLED');
    const session = registry.create('cdp');
    registry.claim(session.sessionId, 1, 'attached');
    await registry.run(undefined, 'page_click', { tabId: 2 }, async () => {});
    finish();
    await first;
    await rejected;
  });

  it('reserves an opening page before a competing snapshot can adopt it', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const first = registry.create('cdp');
    const second = registry.create('cdp');
    let finish!: () => void;
    const opening = registry.run(first.sessionId, 'tab_open', {}, async () => {
      await new Promise<void>(resolve => {
        finish = resolve;
      });
      registry.recordResult(first.sessionId, 'tab_open', { tabId: 12, opened: true });
    });
    await Promise.resolve();
    const snapshot = vi.fn(async () => {});
    const competing = registry.run(second.sessionId, 'page_snapshot', { tabId: 12 }, snapshot);
    const rejected = expect(competing).rejects.toThrow('TAB_CONTROLLED_BY_SESSION');
    finish();
    await opening;
    await rejected;
    expect(snapshot).not.toHaveBeenCalled();
    expect(registry.info(first.sessionId).tabs).toEqual([{ tabId: 12, source: 'created' }]);
  });

  it('retains ownership when cleanup fails and prevents creation during browser-wide release', async () => {
    const registry = new ControlSessionRegistry(() => 'browser');
    const session = registry.create('cdp');
    registry.claim(session.sessionId, 1, 'attached');
    await expect(
      registry.release(session.sessionId, {}, async () => {
        throw new Error('busy');
      }),
    ).rejects.toThrow('busy');
    expect(registry.blockedTabs()).toEqual([1]);
    await registry.release(session.sessionId, {}, async () => {});
    let finish!: () => void;
    const release = registry.releaseBrowser(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    expect(() => registry.create('cdp')).toThrow('BROWSER_CONTROL_RELEASING');
    finish();
    await release;
  });

  it('stops a batch between steps when the user takes control', async () => {
    const invoke = vi.fn(async (action: string, data: any) => {
      if (action === 'tab_open') return { tabId: 1, opened: true };
      if (data.actions?.[0]?.action === 'page_click')
        manager.registry.handoff(manager.registry.list()[0]!.sessionId);
      return { results: [{ success: true, data: { clicked: true } }] };
    });
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'cdp',
      invoke,
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    const opened = await manager.invoke('tab_open', { url: 'https://example.com' }, 'new');
    const result = await manager.invoke(
      'run_actions',
      { tabId: 1, actions: [{ action: 'page_click' }, { action: 'page_type' }] },
      opened.session.sessionId,
    );
    expect(result).toMatchObject({ completedSteps: 1, failedStep: 1, session: { status: 'user' } });
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['tab_open', 'run_actions']);
    await manager.artifacts.dispose();
  });

  it.each([
    { name: 'selected result pages', options: { keepTabIds: [1] }, closed: [3] },
    { name: 'all created pages', options: { closeCreatedTabs: false }, closed: [] },
  ])('scoped release keeps $name when requested', async ({ options, closed }) => {
    const cleanup = vi.fn(async () => {});
    const invoke = vi.fn(async () => ({ tabId: 1, opened: true }));
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke,
      cleanup,
      download: vi.fn(),
      notify: vi.fn(),
    });
    const opened = await manager.invoke('tab_open', { url: 'https://example.com' }, 'new');
    manager.registry.claim(opened.session.sessionId, 2, 'attached');
    manager.registry.claim(opened.session.sessionId, 3, 'created');
    await manager.manageSession({ operation: 'end', ...options }, opened.session.sessionId);
    expect(cleanup).toHaveBeenCalledWith([1, 2, 3], 'extension', true);
    expect(invoke.mock.calls.slice(1)).toEqual(
      closed.map(tabId => ['tab_close', { tabId, __mearlKeepBrowserOpen: true }, 'extension']),
    );
    await manager.artifacts.dispose();
  });
});

describe('background page activity lifetime', () => {
  it.each(['extension', 'cdp'] as const)(
    'passes %s session scope independently of payload and deactivates before handoff',
    async transport => {
      const deactivate = vi.fn(async () => {});
      const cleanup = vi.fn(async () => {});
      const invoke = vi.fn(
        async (
          action: string,
          _data: unknown,
          _transport: string,
          _deadline?: number,
          _trustedUpload?: true,
          _assertSessionActive?: () => void,
        ) => (action === 'tab_open' ? { tabId: 71, opened: true } : {}),
      );
      const manager = new ControlSessionManager({
        browserId: () => 'background-browser',
        transport: () => transport,
        invoke,
        deactivate,
        cleanup,
        download: vi.fn(),
        notify: vi.fn(),
      });
      try {
        const { session } = await manager.invoke('tab_open', { active: false }, 'new');
        await manager.invoke('page_snapshot', { tabId: 71 }, session.sessionId);
        await manager.invoke('page_click', { tabId: 71, selector: '#open' }, session.sessionId);
        await manager.invoke('page_click', { tabId: 72, selector: '#open', controlSession: true });
        expect(invoke).toHaveBeenCalledWith(
          'page_click',
          expect.objectContaining({ tabId: 71 }),
          transport,
          undefined,
          undefined,
          expect.any(Function),
        );
        expect(invoke).toHaveBeenCalledWith(
          'page_click',
          expect.objectContaining({ tabId: 72 }),
          transport,
        );
        const assertSessionActive = invoke.mock.calls.find(call => call[0] === 'page_click')?.[5];
        expect(assertSessionActive).toBeTypeOf('function');
        expect(assertSessionActive).not.toThrow();
        expect(deactivate).not.toHaveBeenCalled();
        await manager.manageSession({ operation: 'handoff' }, session.sessionId);
        expect(assertSessionActive).toThrow('CONTROL_SESSION_PAUSED');
        expect(deactivate).toHaveBeenCalledWith([71], transport);
        await manager.manageSession({ operation: 'resume' }, session.sessionId);
        expect(assertSessionActive).toThrow('CONTROL_SESSION_PAUSED');
        expect(cleanup).toHaveBeenCalledWith([71], transport, true, true);
        await manager.invoke('page_snapshot', { tabId: 71 }, session.sessionId);
        expect(deactivate).toHaveBeenCalledTimes(1);
      } finally {
        await manager.artifacts.dispose();
      }
    },
  );

  it.each(['tab_open', 'page_screenshot'])(
    'waits for %s tab activation before handing off',
    async action => {
      let finish!: () => void;
      let began!: () => void;
      let enabled = false;
      const started = new Promise<void>(resolve => {
        began = resolve;
      });
      const pending = new Promise<void>(resolve => {
        finish = resolve;
      });
      const deactivate = vi.fn(async () => {
        enabled = false;
      });
      const transport = action === 'tab_open' ? 'extension' : 'cdp';
      const manager = new ControlSessionManager({
        browserId: () => 'background-browser',
        transport: () => transport,
        invoke: vi.fn(async () => {
          began();
          await pending;
          enabled = true;
          return action === 'tab_open' ? { tabId: 72, opened: true } : { data: 'PNG' };
        }),
        deactivate,
        cleanup: vi.fn(async () => {}),
        download: vi.fn(),
        notify: vi.fn(),
      });
      const id = manager.registry.create(transport).sessionId;
      try {
        if (action === 'page_screenshot') manager.registry.claim(id, 72, 'attached');
        const data =
          action === 'tab_open' ? { active: true } : { tabId: 72, captureMode: 'visible' };
        const work = manager.invoke(action, data, id);
        await started;
        const handoff = manager.userControl(id, 'handoff');
        expect(manager.registry.info(id).status).toBe('user');
        expect(deactivate).not.toHaveBeenCalled();
        finish();
        await work;
        const result = await handoff;
        expect(deactivate).toHaveBeenCalledWith([72], transport);
        expect(result.tabs).toEqual([
          { tabId: 72, source: action === 'tab_open' ? 'created' : 'attached' },
        ]);
        expect(enabled).toBe(false);
      } finally {
        finish?.();
        await manager.artifacts.dispose();
      }
    },
  );

  it('allows retrying a failed handoff restoration', async () => {
    const deactivate = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection busy'))
      .mockResolvedValue(undefined);
    const manager = new ControlSessionManager({
      browserId: () => 'background-browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({ tabId: 73, opened: true })),
      deactivate,
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const { session } = await manager.invoke('tab_open', { active: true }, 'new');
      await expect(manager.userControl(session.sessionId, 'handoff')).rejects.toThrow(
        'connection busy',
      );
      expect(manager.registry.info(session.sessionId).status).toBe('user');
      await expect(manager.userControl(session.sessionId, 'handoff')).resolves.toMatchObject({
        status: 'user',
      });
      expect(deactivate).toHaveBeenCalledTimes(2);
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('hands off during ordinary page work without activating its late opened page', async () => {
    let finish!: () => void;
    let began!: () => void;
    const started = new Promise<void>(resolve => {
      began = resolve;
    });
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const deactivate = vi.fn(async () => {});
    const manager = new ControlSessionManager({
      browserId: () => 'handoff-background',
      transport: () => 'extension',
      invoke: vi.fn(async (action: string) => {
        if (action === 'tab_open') return { tabId: 81, opened: true };
        began();
        await pending;
        return { observation: { openedTabs: [{ tabId: 82, ready: true }] } };
      }),
      deactivate,
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const { session } = await manager.invoke('tab_open', {}, 'new');
      const work = manager.invoke('page_click', { tabId: 81, text: 'Open' }, session.sessionId);
      await started;
      await manager.manageSession({ operation: 'handoff' }, session.sessionId);
      await expect(
        manager.invoke('page_click', { tabId: 81, text: 'Again' }, session.sessionId),
      ).rejects.toThrow('CONTROL_SESSION_PAUSED');
      expect(deactivate).toHaveBeenLastCalledWith([81], 'extension');
      finish();
      await work;
      expect(deactivate).toHaveBeenCalledTimes(1);
    } finally {
      finish?.();
      await manager.artifacts.dispose();
    }
  });

  it('detaches externally closed tabs and auto-releases sessions once all owned tabs are gone', async () => {
    const cleanup = vi.fn(async () => {});
    const notify = vi.fn();
    let nextTab = 91;
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async action => {
        if (action === 'tab_open') return { tabId: nextTab++, opened: true };
        return {};
      }),
      cleanup,
      download: vi.fn(),
      notify,
    });
    try {
      const { session: empty } = await manager.manageSession({ operation: 'new' });
      const first = await manager.invoke('tab_open', {}, 'new');
      const sessionId = first.session.sessionId;
      await manager.invoke('tab_open', {}, sessionId);
      const { artifactId } = await manager.artifacts.create('temp.txt', sessionId);
      await manager.artifacts.write(artifactId, 0, 'YWJj', sessionId);
      manager.artifacts.complete(artifactId, 3, sessionId);

      // Unrelated tab close does not affect empty or active sessions.
      await manager.handleTabRemoved(999, 'extension');
      expect(manager.registry.info(empty.sessionId).status).toBe('active');
      expect(manager.registry.info(sessionId).tabs.map(t => t.tabId)).toEqual([91, 92]);

      // Closing one of two tabs detaches it while keeping the session active.
      await manager.handleTabRemoved(91, 'extension');
      expect(manager.registry.info(sessionId)).toMatchObject({
        status: 'active',
        tabs: [{ tabId: 92, source: 'created' }],
      });
      expect(manager.registry.blockedTabs()).toEqual([92]);

      // Closing the last tab releases the session and cleans up artifacts without invoking cleanup([]).
      await manager.handleTabRemoved(92, 'extension');
      expect(manager.registry.info(sessionId)).toMatchObject({
        status: 'released',
        tabs: [],
      });
      expect(manager.registry.list()).toEqual([empty]);
      expect(manager.registry.blockedTabs()).toEqual([]);
      expect(cleanup).not.toHaveBeenCalled();
      expect(() => manager.artifacts.describe(artifactId, sessionId)).toThrow();
      expect(notify).toHaveBeenCalled();
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('auto-releases a handed-off user session when its last tab is closed externally', async () => {
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({ tabId: 101, opened: true })),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const sessionId = opened.session.sessionId;
      await manager.manageSession({ operation: 'handoff', reason: 'Login' }, sessionId);
      expect(manager.registry.info(sessionId).status).toBe('user');

      await manager.handleTabRemoved(101, 'extension');
      expect(manager.registry.info(sessionId)).toMatchObject({ status: 'released', tabs: [] });
      expect(manager.registry.list()).toEqual([]);
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('does not auto-release a session during session-initiated tab_close or in-flight tab_open', async () => {
    let finishOpen!: () => void;
    let openStarted!: () => void;
    const openRunning = new Promise<void>(resolve => {
      openStarted = resolve;
    });
    let call = 0;
    const manager: ControlSessionManager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async (action, data) => {
        if (action === 'tab_close') {
          // Simulate extension tabs.onRemoved firing before tab_close resolves.
          await manager.handleTabRemoved(data.tabId, 'extension');
          return { success: true };
        }
        call += 1;
        if (call === 1) return { tabId: 111, opened: true };
        if (call === 2) return { tabId: 112, opened: true };
        openStarted();
        await new Promise<void>(resolve => {
          finishOpen = resolve;
        });
        return { tabId: 113, opened: true };
      }),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const sessionId = opened.session.sessionId;
      await manager.invoke('tab_close', { tabId: 111 }, sessionId);
      expect(manager.registry.info(sessionId)).toMatchObject({ status: 'active', tabs: [] });

      // Re-populate with tab 112, then start opening tab 113 while tab 112 closes externally.
      await manager.invoke('tab_open', {}, sessionId);
      const opening = manager.invoke('tab_open', {}, sessionId);
      await openRunning;
      const removed = manager.handleTabRemoved(112, 'extension');
      finishOpen();
      await Promise.all([opening, removed]);
      expect(manager.registry.info(sessionId)).toMatchObject({
        status: 'active',
        tabs: [{ tabId: 113, source: 'created' }],
      });
    } finally {
      finishOpen?.();
      await manager.artifacts.dispose();
    }
  });

  it('waits for an in-flight resume to settle before releasing an externally emptied session', async () => {
    let finishResume!: () => void;
    let resumeStarted!: () => void;
    const resumeRunning = new Promise<void>(resolve => {
      resumeStarted = resolve;
    });
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({ tabId: 121, opened: true })),
      cleanup: vi.fn(async () => {
        resumeStarted();
        await new Promise<void>(resolve => {
          finishResume = resolve;
        });
      }),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const sessionId = opened.session.sessionId;
      await manager.manageSession({ operation: 'handoff' }, sessionId);
      const resuming = manager.manageSession({ operation: 'resume' }, sessionId);
      await resumeRunning;
      const removed = manager.handleTabRemoved(121, 'extension');
      finishResume();
      await Promise.all([resuming, removed]);
      expect(manager.registry.info(sessionId)).toMatchObject({ status: 'released', tabs: [] });
    } finally {
      finishResume?.();
      await manager.artifacts.dispose();
    }
  });

  it('auto-releases when external tab close overlaps handoff deactivation and a queued resume', async () => {
    let finishDeactivate!: () => void;
    let deactivateStarted!: () => void;
    const deactivateRunning = new Promise<void>(resolve => {
      deactivateStarted = resolve;
    });
    let finishResume!: () => void;
    let resumeStarted!: () => void;
    const resumeRunning = new Promise<void>(resolve => {
      resumeStarted = resolve;
    });
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async () => ({ tabId: 131, opened: true })),
      deactivate: vi.fn(async () => {
        deactivateStarted();
        await new Promise<void>(resolve => {
          finishDeactivate = resolve;
        });
      }),
      cleanup: vi.fn(async () => {
        resumeStarted();
        await new Promise<void>(resolve => {
          finishResume = resolve;
        });
      }),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const sessionId = opened.session.sessionId;
      const handoff = manager.manageSession({ operation: 'handoff', reason: 'Login' }, sessionId);
      await deactivateRunning;
      const resuming = manager.manageSession({ operation: 'resume' }, sessionId);
      const removed = manager.handleTabRemoved(131, 'extension');
      finishDeactivate();
      await handoff;
      await resumeRunning;
      finishResume();
      await Promise.all([resuming, removed]);
      expect(manager.registry.info(sessionId)).toMatchObject({ status: 'released', tabs: [] });
    } finally {
      finishDeactivate?.();
      finishResume?.();
      await manager.artifacts.dispose();
    }
  });

  it('detaches a tab without auto-releasing if tab_close fails after Chrome already removed it', async () => {
    const manager: ControlSessionManager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke: vi.fn(async (action, data) => {
        if (action === 'tab_close') {
          await manager.handleTabRemoved(data.tabId, 'extension');
          throw new Error('tab_close timed out after remove');
        }
        return { tabId: 141, opened: true };
      }),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const opened = await manager.invoke('tab_open', {}, 'new');
      const sessionId = opened.session.sessionId;
      await expect(manager.invoke('tab_close', { tabId: 141 }, sessionId)).rejects.toThrow(
        'timed out after remove',
      );
      expect(manager.registry.info(sessionId)).toMatchObject({ status: 'active', tabs: [] });
      expect(manager.registry.blockedTabs()).toEqual([]);
    } finally {
      await manager.artifacts.dispose();
    }
  });
});

describe('read-only capability targets', () => {
  it.each(['tabId', 'tabIds', 'openerTabId'])('rejects %s before claiming a page', async field => {
    const invoke = vi.fn(async () => ({ apps: { status: 'available', entries: [] } }));
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      invoke,
      cleanup: vi.fn(),
      download: vi.fn(),
      notify: vi.fn(),
    });
    const session = manager.registry.create('extension');
    try {
      await expect(
        manager.invoke(
          'get_capabilities',
          { [field]: field === 'tabIds' ? [7] : 7 },
          session.sessionId,
        ),
      ).rejects.toThrow('does not accept page targets');
      expect(manager.registry.info(session.sessionId).tabs).toEqual([]);
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      await manager.artifacts.dispose();
    }
  });
});

describe('session-isolated request rules', () => {
  it('allows concurrent extension sessions to manage isolated rules, syncs tab membership, and cleans up on end', async () => {
    let nextTab = 10;
    const set = vi.fn(async () => ({ success: true, ruleId: 999000, scope: 'session' }));
    const get = vi.fn(async () => ({ enabled: true, scope: 'session' as const, rules: [] }));
    const sync = vi.fn(async () => ({ updated: true }));
    const cleanupRules = vi.fn(async () => ({ removed: 1 }));
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      supportsSessionRules: () => true,
      sessionRules: { set, get, sync, cleanup: cleanupRules },
      invoke: vi.fn(async action => {
        if (action === 'tab_open') return { tabId: nextTab++, opened: true };
        if (action === 'tab_close') return { closed: true };
        return {};
      }),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const first = (await manager.invoke('tab_open', { url: 'https://a.test' }, 'new')).session;
      const second = (await manager.invoke('tab_open', { url: 'https://b.test' }, 'new')).session;

      await manager.invoke(
        'set_rule',
        { actionType: 'block', filter: '^https://a\\.test/ad' },
        first.sessionId,
      );
      await manager.invoke(
        'set_rule',
        { actionType: 'block', filter: '^https://b\\.test/ad' },
        second.sessionId,
      );
      expect(set).toHaveBeenNthCalledWith(
        1,
        first.sessionId,
        [10],
        { actionType: 'block', filter: '^https://a\\.test/ad' },
        'local',
        undefined,
      );
      expect(set).toHaveBeenNthCalledWith(
        2,
        second.sessionId,
        [11],
        { actionType: 'block', filter: '^https://b\\.test/ad' },
        'local',
        undefined,
      );

      // Unscoped global set_rule still conflicts while sessions are active.
      await expect(
        manager.invoke('set_rule', { actionType: 'block', filter: '^https://global\\.test/' }),
      ).rejects.toThrow('BROWSER_RESOURCE_CONFLICT');

      // Opening another tab in session 1 syncs its tabIds automatically.
      await manager.invoke('tab_open', { url: 'https://a.test/2' }, first.sessionId);
      expect(sync).toHaveBeenCalledWith(first.sessionId, [10, 12], undefined);

      // Ending with preserveEnvironment:false clears all session rules.
      await manager.manageSession(
        { operation: 'end', preserveEnvironment: false },
        first.sessionId,
      );
      expect(cleanupRules).toHaveBeenCalledWith(first.sessionId, []);

      // Ending with keepTabIds + preserveEnvironment:true retains rules only for kept tabs.
      await manager.manageSession(
        { operation: 'end', keepTabIds: [11], preserveEnvironment: true },
        second.sessionId,
      );
      expect(cleanupRules).toHaveBeenCalledWith(second.sessionId, [11]);
    } finally {
      await manager.artifacts.dispose();
    }
  });

  it('syncs newly attached tabs before dispatching page actions and syncs when tabs are removed', async () => {
    const order: string[] = [];
    const set = vi.fn(async () => ({ success: true, ruleId: 999000, scope: 'session' }));
    const sync = vi.fn(async (_id: string, tabIds: number[]) => {
      order.push(`sync:${tabIds.join(',')}`);
      return { updated: true };
    });
    const manager = new ControlSessionManager({
      browserId: () => 'browser',
      transport: () => 'extension',
      supportsSessionRules: () => true,
      sessionRules: {
        set,
        get: vi.fn(async () => ({ enabled: true, scope: 'session' as const, rules: [] })),
        sync,
        cleanup: vi.fn(async () => ({ removed: 1 })),
      },
      invoke: vi.fn(async (action, data) => {
        order.push(`${action}:${data.tabId}`);
        return { url: data.url };
      }),
      cleanup: vi.fn(async () => {}),
      download: vi.fn(),
      notify: vi.fn(),
    });
    try {
      const session = manager.registry.create('extension');
      await manager.invoke(
        'set_rule',
        { actionType: 'block', filter: '^https://ads\\.test/' },
        session.sessionId,
      );
      await manager.invoke(
        'page_navigate',
        { tabId: 44, url: 'https://example.test/' },
        session.sessionId,
      );
      expect(order).toEqual(['sync:44', 'page_navigate:44']);
      await manager.handleTabRemoved(44, 'extension');
      expect(sync).toHaveBeenLastCalledWith(session.sessionId, [], undefined);
    } finally {
      await manager.artifacts.dispose();
    }
  });
});
