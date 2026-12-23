import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@mearl/daemon-core', async importOriginal => ({
  ...(await importOriginal<typeof import('@mearl/daemon-core')>()),
  readDefaultBrowser: () => undefined,
}));

const { createConnectionMock, spawnMock } = vi.hoisted(() => ({
  createConnectionMock: vi.fn(),
  spawnMock: vi.fn(),
}));

vi.mock('node:net', () => ({
  default: {
    createConnection: createConnectionMock,
  },
}));

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}));

vi.mock('../browserRegistry.js', () => ({
  listLiveBrowsers: vi.fn(() => []),
  findBrowser: vi.fn(() => null),
  describeBrowser: vi.fn(),
}));

import { invoke } from '../socket.js';

function createPermissionErrorSocket(): EventEmitter & {
  end: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
} {
  const socket = new EventEmitter() as EventEmitter & {
    end: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
  };
  socket.end = vi.fn();
  socket.write = vi.fn();
  queueMicrotask(() => {
    socket.emit('error', Object.assign(new Error('operation not permitted'), { code: 'EPERM' }));
  });
  return socket;
}

describe('socket permission errors', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('uses the configured native-host socket and explains sandbox EPERM failures', async () => {
    const socketPath = '/tmp/mearl-agent-42.sock';
    vi.stubEnv('MEARL_SOCKET_PATH', socketPath);
    createConnectionMock.mockImplementation(() => createPermissionErrorSocket());

    await expect(invoke('tab_list')).rejects.toThrow(
      [
        `Socket connection blocked by the execution environment: ${socketPath}`,
        'The current process lacks permission to access this Mearl Unix socket (EPERM).',
      ].join('\n'),
    );

    expect(createConnectionMock).toHaveBeenCalledWith(socketPath);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('preserves the permission check result from the native host', async () => {
    vi.stubEnv('MEARL_SOCKET_PATH', '/tmp/mearl-permission.sock');
    const errorDetails = {
      code: 'DOMAIN_PERMISSION_REQUIRED',
      requestDispatched: false,
      domain: 'example.test',
      action: 'tab_open',
    };
    createConnectionMock.mockImplementation(() => {
      const socket = Object.assign(new EventEmitter(), {
        end: vi.fn(),
        write: vi.fn((request: string) => {
          const { id } = JSON.parse(request);
          queueMicrotask(() =>
            socket.emit(
              'data',
              Buffer.from(
                JSON.stringify({
                  id,
                  success: false,
                  error: 'Permission required',
                  errorDetails,
                }) + '\n',
              ),
            ),
          );
        }),
      });
      queueMicrotask(() => socket.emit('connect'));
      return socket;
    });
    await expect(invoke('tab_open', { url: 'https://example.test/' })).rejects.toMatchObject({
      ...errorDetails,
      message: 'Permission required',
    });
  });
});
