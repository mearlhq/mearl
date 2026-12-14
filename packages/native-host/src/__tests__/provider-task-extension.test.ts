import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProviderTaskExtension } from '../provider-task-extension.js';
import { ControlSessionRegistry } from '../control-session.js';
import { ControlSessionManager } from '../control-session-manager.js';
import { browserConnectionIdentity, type BrowserRecord } from '../browser-registry.js';
import { ExtensionBrowserProvider } from '../builtin-providers/extension.js';

const { socket, browsers, host } = vi.hoisted(() => ({
  socket: vi.fn(),
  browsers: vi.fn(),
  host: vi.fn(),
}));
vi.mock('../browser-socket-request.js', () => ({ requestBrowserSocket: socket }));
vi.mock('../browser-registry.js', async original => ({
  ...(await original<typeof import('../browser-registry.js')>()),
  listRegisteredBrowsers: browsers,
}));
vi.mock('@mearl/provider/host', () => ({ readProviderControlHost: host }));

const task: BrowserRecord = {
  browserId: 'provider:fixture:task',
  browserName: 'Fixture Task',
  pid: 10,
  socketPath: '/provider.sock',
  transport: 'provider',
  providerBrowserId: 'task',
  status: 'connected',
  startedAt: 'now',
  updatedAt: 0,
  details: { taskSessionScope: 'session' },
};
const request = {
  providerControlToken: 'token',
  providerTarget: task.browserId,
  providerPageId: 2,
  providerSourceIdentity: browserConnectionIdentity(task),
  controlSource: 'remote',
};
const operation = {
  operation: 'invoke',
  action: 'page_click',
  data: { tabId: 2, selector: 'button' },
} as const;
function createBridge(extension: Partial<ExtensionBrowserProvider>) {
  const registry = new ControlSessionRegistry(() => 'extension-profile');
  return {
    registry,
    bridge: new ProviderTaskExtension(extension as ExtensionBrowserProvider, registry),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  browsers.mockReturnValue([task]);
  host.mockReturnValue({ ready: true, token: 'token', taskSessionProtocolVersion: 1 });
  socket.mockResolvedValue({ tabId: 2, ready: true, targetId: 'target-a', url: 'about:blank' });
});

it('matches the same native page and forwards the selected extension tab under the original authorization source', async () => {
  const extension = {
    request: vi
      .fn()
      .mockResolvedValueOnce({ tabId: 77 })
      .mockResolvedValueOnce({ tabId: 77 })
      .mockResolvedValueOnce({ tabId: 77, observation: { openedTabs: [{ tabId: 78 }] } }),
  };
  const { bridge } = createBridge(extension as unknown as ExtensionBrowserProvider);
  const response = await bridge.dispatch({ ...request, data: operation });
  expect(extension.request.mock.calls[2]).toEqual([
    'page_click',
    { tabId: 77, selector: 'button', __mearlExpectedTargetId: 'target-a' },
    expect.any(Number),
    true,
    'remote',
    undefined,
  ]);
  expect(response).toEqual({ tabId: 2, observation: { openedTabs: [] } });
  expect(socket).toHaveBeenCalledTimes(2);
});

it('blocks dispatch when the native owner hands off or the caller cannot prove the scope', async () => {
  const extension = { request: vi.fn().mockResolvedValue({ tabId: 77 }) };
  const { bridge } = createBridge(extension as unknown as ExtensionBrowserProvider);
  await expect(
    bridge.dispatch({ ...request, providerControlToken: 'invalid', data: operation }),
  ).rejects.toThrow('Invalid Provider task');
  expect(extension.request).not.toHaveBeenCalled();
  socket
    .mockResolvedValueOnce({ tabId: 2, ready: true, targetId: 'target-a', url: 'about:blank' })
    .mockResolvedValueOnce({ tabId: 2, ready: false });
  await expect(bridge.dispatch({ ...request, data: operation })).rejects.toThrow(
    'EXTERNAL_CONTROL_PAUSED',
  );
  expect(extension.request).toHaveBeenCalledTimes(1);
});

it('checks extension authorization for a destination before a task page exists', async () => {
  const extension = { request: vi.fn().mockResolvedValue({ authorized: true }) };
  const { bridge } = createBridge(extension as unknown as ExtensionBrowserProvider);
  const url = 'https://example.test';
  const data = { operation: 'authorize_open', url } as const;
  await expect(bridge.dispatch({ ...request, providerPageId: undefined, data })).resolves.toEqual({
    authorized: true,
  });
  expect(extension.request).toHaveBeenCalledWith(
    '__provider_task_authorize_open',
    { url },
    expect.any(Number),
    true,
    'remote',
  );
  expect(socket).not.toHaveBeenCalled();
});

it('dispatches browser requests through ordinary extension authorization only while the task owns the page', async () => {
  const send = vi.fn(async (action: string, _payload: any, ..._options: any[]) => {
    if (action === '__provider_task_target') return { tabId: 77 };
    return action === 'send_request' ? { status: 200 } : {};
  });
  const extension = Object.assign(Object.create(ExtensionBrowserProvider.prototype), {
    request: send,
  });
  const { bridge } = createBridge(extension);
  const url = 'https://example.test/data';
  const data = { operation: 'invoke', action: 'send_request', data: { tabId: 2, url } } as const;
  const deadline = Date.now() + 5000;
  await expect(bridge.dispatch({ ...request, data, deadline })).resolves.toEqual({ status: 200 });
  expect(send).toHaveBeenLastCalledWith(
    'send_request',
    { tabId: 77, url, timeout: expect.any(Number) },
    expect.any(Number),
    false,
    'remote',
    true,
  );

  send.mockClear();
  const page = { tabId: 2, ready: true, targetId: 'target-a', url: 'about:blank' };
  socket
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ tabId: 2, ready: false });
  await expect(
    bridge.dispatch({
      ...request,
      deadline,
      data: {
        ...data,
        data: {
          ...data.data,
          method: 'POST',
          bodyFile: { base64: 'eA==', contentType: 'text/plain' },
        },
      },
    }),
  ).rejects.toThrow('EXTERNAL_CONTROL_PAUSED');
  expect(
    send.mock.calls
      .filter(([action]) => action === '__send_request_files')
      .map(([, payload]) => payload.operation),
  ).toEqual(['start', 'chunk', 'abort']);
  expect(send.mock.calls.some(([action]) => action === 'send_request')).toBe(false);
});

it('stages task artifacts for the mapped extension page and removes them after upload', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mearl-task-upload-'));
  const manager = new ControlSessionManager({
    browserId: () => 'extension-profile',
    transport: () => 'extension',
    supportsUploadTransfer: () => true,
    invoke: vi.fn(),
    cleanup: vi.fn(),
    download: vi.fn(),
    notify: vi.fn(),
  });
  let transferId: string | undefined;
  const send = vi.fn(async (action, data) => {
    if (action !== 'page_upload') return { tabId: 77 };
    expect(data).toMatchObject({ tabId: 77, selector: '@e1', __mearlExpectedTargetId: 'target-a' });
    expect(data).not.toHaveProperty('filePaths');
    transferId = data.stagedUpload.id;
    const chunk = await manager.readUploadChunk({
      id: data.stagedUpload.id,
      tabId: 77,
      fileIndex: 0,
      offset: 0,
    });
    expect(Buffer.from(chunk.base64, 'base64').toString()).toBe('fixture');
    return { uploaded: true };
  });
  const extension = { request: send } as unknown as ExtensionBrowserProvider;
  const bridge = new ProviderTaskExtension(extension, manager.registry, manager);
  try {
    const filePath = join(directory, 'fixture.txt');
    await writeFile(filePath, 'fixture');
    const data = {
      operation: 'invoke',
      action: 'page_upload',
      artifactUpload: true,
      data: { tabId: 2, selector: '@e1', filePaths: [filePath] },
    } as const;
    await expect(bridge.dispatch({ ...request, data })).resolves.toEqual({ uploaded: true });
    expect(() =>
      manager.readUploadChunk({ id: transferId!, tabId: 77, fileIndex: 0, offset: 0 }),
    ).toThrow('Unknown page upload transfer');
  } finally {
    await manager.artifacts.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

it('cancels work on a verified task page that has not been reserved yet', async () => {
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<never>();
  const send = vi.fn(async (action: string) => {
    if (action === '__provider_task_target') return { tabId: 77 };
    entered.resolve();
    return pending.promise;
  });
  const deactivate = vi.fn(async () => pending.reject(new Error('CONTROL_SESSION_PAUSED: user')));
  const extension = Object.assign(Object.create(ExtensionBrowserProvider.prototype), {
    request: send,
    deactivate,
  });
  const { bridge, registry } = createBridge(extension);
  const data = {
    operation: 'invoke',
    action: 'send_request',
    data: { tabId: 2, url: 'https://example.test/data' },
  } as const;
  const sending = expect(bridge.dispatch({ ...request, data })).rejects.toThrow(
    'CONTROL_SESSION_PAUSED',
  );
  await entered.promise;
  expect(registry.internalTabs()).toEqual([]);
  await bridge.dispatch({
    ...request,
    providerPageId: undefined,
    data: { operation: 'deactivate' },
  });
  await sending;
  expect(deactivate).toHaveBeenCalledExactlyOnceWith([77]);
});

it('reserves matched tabs against the ordinary extension route through native handoff and cleans retained pages', async () => {
  const extension = {
    request: vi.fn().mockResolvedValue({ tabId: 77 }),
    deactivate: vi.fn(async () => {}),
    cleanup: vi.fn(async () => {}),
  };
  const { bridge, registry } = createBridge(extension as unknown as ExtensionBrowserProvider);
  await bridge.dispatch({ ...request, data: { operation: 'reserve' } });
  expect(registry.list()).toEqual([]);
  expect(registry.internalTabs()).toEqual([77]);
  const run = (tabId: number) =>
    registry.run(undefined, 'page_click', { tabId }, async () => 'clicked');
  await expect(run(77)).rejects.toThrow('TAB_CONTROLLED_BY_SESSION');
  await expect(run(81)).resolves.toBe('clicked');
  await bridge.dispatch({
    ...request,
    providerPageId: undefined,
    data: { operation: 'deactivate' },
  });
  expect(extension.deactivate).toHaveBeenCalledWith([77]);
  await expect(run(77)).rejects.toThrow('TAB_CONTROLLED_BY_SESSION');
  await bridge.dispatch({
    ...request,
    providerPageId: undefined,
    data: { operation: 'cleanup', preserveEnvironment: true, returningToAgent: false },
  });
  expect(extension.cleanup).toHaveBeenCalledExactlyOnceWith([77], true, false);
  browsers.mockReturnValue([]);
  await bridge.prune();
  await expect(run(77)).resolves.toBe('clicked');
});

it('leaves the extension tab available if the native target changes before the queued proof', async () => {
  const { bridge, registry } = createBridge({ request: vi.fn().mockResolvedValue({ tabId: 77 }) });
  socket
    .mockResolvedValueOnce({ tabId: 2, ready: true, targetId: 'target-a', url: 'about:blank' })
    .mockResolvedValueOnce({ tabId: 2, ready: true, targetId: 'target-b', url: 'about:blank' });
  await expect(bridge.dispatch({ ...request, data: { operation: 'reserve' } })).rejects.toThrow(
    'PAGE_IDENTITY_CHANGED',
  );
  expect(registry.internalTabs()).toEqual([]);
  await expect(
    registry.run(undefined, 'page_snapshot', { tabId: 77 }, async () => 'available'),
  ).resolves.toBe('available');
});

it.each(['reserve', 'invoke'] as const)(
  'does not claim a replacement extension tab on %s',
  async operationName => {
    const extension = { request: vi.fn().mockResolvedValueOnce({ tabId: 77 }) };
    const { bridge, registry } = createBridge(extension);
    if (operationName === 'reserve') extension.request.mockResolvedValueOnce({ tabId: 79 });
    else
      extension.request
        .mockResolvedValueOnce({ tabId: 77 })
        .mockRejectedValueOnce(
          new Error('PAGE_IDENTITY_CHANGED: the extension target was replaced'),
        );
    const data = operationName === 'reserve' ? { operation: 'reserve' as const } : operation;
    await expect(bridge.dispatch({ ...request, data })).rejects.toThrow('PAGE_IDENTITY_CHANGED');
    expect(registry.internalTabs()).toEqual([]);
  },
);

it('forwards task downloads through the mapped extension tab and remaps action tabId', async () => {
  const extension = {
    request: vi.fn().mockResolvedValue({ tabId: 77 }),
    download: vi.fn(async () => ({
      filename: 'data.csv',
      filePath: '/tmp/data.csv',
      action: { tabId: 77, observation: { openedTabs: [{ tabId: 99 }] } },
    })),
  };
  const { bridge } = createBridge(extension as unknown as ExtensionBrowserProvider);
  const result = await bridge.dispatch({
    ...request,
    data: { operation: 'download', data: { tabId: 2, trigger: { selector: '#dl' } } },
  });
  expect(extension.download).toHaveBeenCalledWith(
    { tabId: 77, trigger: { selector: '#dl' } },
    'remote',
    expect.any(Function),
    { expectedTargetId: 'target-a', deadline: undefined },
  );
  expect(result).toEqual({
    filename: 'data.csv',
    filePath: '/tmp/data.csv',
    action: { tabId: 2, observation: { openedTabs: [] } },
  });
});

it('isolates task set_rule/get_rules per binding, syncs reserved tabs, detaches closed tabs, and cleans up on end/prune without conflicting with other sessions', async () => {
  const extension = {
    connected: true,
    supportsSessionRules: true,
    request: vi.fn(async (_action: string, data?: { targetId?: string }) => ({
      tabId: data?.targetId === 'target-b' ? 88 : 77,
    })),
    setSessionRule: vi.fn(async () => ({ success: true, ruleId: 999000, scope: 'session' })),
    getSessionRules: vi.fn(async () => ({ enabled: true, scope: 'session', rules: [] })),
    syncSessionRules: vi.fn(async () => ({ updated: true })),
    cleanupSessionRules: vi.fn(async () => ({ removed: 1 })),
    cleanup: vi.fn(async () => {}),
  };
  const { bridge, registry } = createBridge(extension as unknown as ExtensionBrowserProvider);
  // Another ordinary extension session is active concurrently.
  registry.create('extension');

  await bridge.dispatch({
    ...request,
    data: {
      operation: 'invoke',
      action: 'set_rule',
      data: { tabId: 2, actionType: 'block', filter: '^https://ads\\.example\\.test/' },
    },
  });
  expect(extension.setSessionRule).toHaveBeenCalledWith(
    expect.stringMatching(/^s_/),
    [77],
    { actionType: 'block', filter: '^https://ads\\.example\\.test/' },
    'remote',
    undefined,
  );
  const internalSessionId = extension.setSessionRule.mock.calls[0]![0];

  await bridge.dispatch({
    ...request,
    data: { operation: 'invoke', action: 'get_rules', data: { tabId: 2 } },
  });
  expect(extension.getSessionRules).toHaveBeenCalledWith(internalSessionId, 'remote', undefined);

  socket.mockResolvedValue({ tabId: 3, ready: true, targetId: 'target-b', url: 'about:blank' });
  await bridge.dispatch({
    ...request,
    providerPageId: 3,
    data: { operation: 'reserve' },
  });
  expect(extension.syncSessionRules).toHaveBeenCalledWith(internalSessionId, [77, 88], undefined);

  // Closing extension tab 77 removes it from the internal session so cleanup only preserves live tab 88.
  expect(registry.detachRemovedTab(77, 'extension')).toBeUndefined();

  await bridge.dispatch({
    ...request,
    providerPageId: undefined,
    data: { operation: 'cleanup', preserveEnvironment: true, returningToAgent: false },
  });
  expect(extension.cleanupSessionRules).toHaveBeenCalledWith(internalSessionId, [88], undefined);
});

it('rejects session rules in ProviderTaskExtension when extension does not advertise supportsSessionRules', async () => {
  const extension = {
    connected: true,
    supportsSessionRules: false,
    request: vi.fn().mockResolvedValue({ tabId: 77 }),
    setSessionRule: vi.fn(),
  };
  const { bridge } = createBridge(extension as unknown as ExtensionBrowserProvider);
  await expect(
    bridge.dispatch({
      ...request,
      data: {
        operation: 'invoke',
        action: 'set_rule',
        data: { tabId: 2, actionType: 'block', filter: '^https://ads\\.example\\.test/' },
      },
    }),
  ).rejects.toThrow('sessionRules support');
  expect(extension.setSessionRule).not.toHaveBeenCalled();
});
