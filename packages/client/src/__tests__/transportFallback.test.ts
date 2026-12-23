import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { CloudConnection } from '../cloudConnection.js';
import { invoke as invokeSocket } from '../socket.js';
import {
  BROWSER_TRANSPORT_UNAVAILABLE_CODES,
  createFallbackTransport,
  createTransportError,
  isBrowserTransportUnavailable,
} from '../transportFallback.js';
import {
  pluginExecutionError,
  serializePluginExecutionError,
} from '../plugins/runtime/pluginExecutorProtocol.js';

describe('isBrowserTransportUnavailable', () => {
  it('recognizes all structured pre-dispatch transport codes directly, via cause, and across plugin worker IPC', () => {
    for (const code of BROWSER_TRANSPORT_UNAVAILABLE_CODES) {
      const direct = createTransportError(`err:${code}`, code);
      expect(isBrowserTransportUnavailable(direct)).toBe(true);

      const wrapped = new Error('outer', { cause: direct });
      expect(isBrowserTransportUnavailable(wrapped)).toBe(true);

      const ipcRoundTripped = pluginExecutionError(serializePluginExecutionError(direct));
      expect(ipcRoundTripped.code).toBe(code);
      expect(isBrowserTransportUnavailable(ipcRoundTripped)).toBe(true);
    }
  });

  it('recognizes narrow legacy uncoded host unavailable messages', () => {
    const legacyMessages = [
      'No connected browser. Run mearl browser_list.',
      'No browser matches "b_1234". Run `mearl browser_list`.',
      'No browser host is available.',
      'Provider browser is not connected',
      'Provider browser does not support send_request',
      'Browser Demo [b_1234] does not support send_request',
      'Browser Demo [b_1234] is waiting for device pairing',
    ];
    for (const message of legacyMessages) {
      expect(isBrowserTransportUnavailable(new Error(message))).toBe(true);
    }
  });

  it('rejects raw POSIX errors, cancellations, permission denials, ambiguous selectors, and post-dispatch failures', () => {
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const nodeAbortErr = Object.assign(new Error('Aborted'), { code: 'ABORT_ERR' });
    const cancelledErr = Object.assign(new Error('Plugin execution cancelled'), {
      code: 'PLUGIN_EXECUTION_CANCELLED',
    });
    const permissionErr = Object.assign(new Error('Domain permission required'), {
      code: 'DOMAIN_PERMISSION_REQUIRED',
    });
    const rawFsEnoent = Object.assign(new Error('ENOENT: no such file or directory'), {
      code: 'ENOENT',
    });
    const rawFsEacces = Object.assign(new Error('EACCES: permission denied'), {
      code: 'EACCES',
    });
    const wrappedCancelled = new Error('outer', { cause: cancelledErr });
    const unavailableWrappingPermission = createTransportError(
      'outer',
      'BROWSER_SOCKET_UNAVAILABLE',
      { cause: permissionErr },
    );

    for (const nonFallback of [
      abortErr,
      nodeAbortErr,
      cancelledErr,
      wrappedCancelled,
      permissionErr,
      unavailableWrappingPermission,
      rawFsEnoent,
      rawFsEacces,
      new Error('USER_SCRIPTS_UNSUPPORTED: Browser host does not support user scripts'),
      new Error('Your browser version does not support WebGPU'),
      new Error('Request timed out after 15s'),
      new Error('Socket closed before a response was received'),
      new Error('Browser ID is ambiguous: b_1234'),
      new Error('Browser request deadline exceeded before dispatch'),
      null,
      undefined,
      'plain string',
    ]) {
      expect(isBrowserTransportUnavailable(nonFallback)).toBe(false);
    }
  });

  it('emits structured pre-dispatch codes from real socket and cloud transport throw sites', async () => {
    const missingSocket = join(
      tmpdir(),
      `mearl-missing-${Date.now()}-${Math.random().toString(16).slice(2)}.sock`,
    );
    let socketErr: unknown;
    try {
      await invokeSocket('tab_list', {}, { socketPath: missingSocket, timeoutSec: 1 });
    } catch (error) {
      socketErr = error;
    }
    expect(socketErr).toBeInstanceOf(Error);
    expect((socketErr as { code?: string }).code).toBe('BROWSER_SOCKET_UNAVAILABLE');
    expect((socketErr as { cause?: { code?: string } }).cause?.code).toBe('ENOENT');
    expect(isBrowserTransportUnavailable(socketErr)).toBe(true);

    const cloud = new CloudConnection({ serverUrl: '' });
    let cloudErr: unknown;
    try {
      await cloud.ensureConnected();
    } catch (error) {
      cloudErr = error;
    }
    expect(cloudErr).toBeInstanceOf(Error);
    expect((cloudErr as { code?: string }).code).toBe('CLOUD_TRANSPORT_UNAVAILABLE');
    expect(isBrowserTransportUnavailable(cloudErr)).toBe(true);
  });
});

describe('createFallbackTransport', () => {
  it('uses primary when available and locks to fallback after a pre-dispatch error', async () => {
    const primary = vi
      .fn()
      .mockResolvedValueOnce({ ok: 'primary-1' })
      .mockRejectedValueOnce(
        createTransportError('Browser does not support send_request', 'BROWSER_ACTION_UNSUPPORTED'),
      );
    const fallback = vi
      .fn()
      .mockResolvedValueOnce({ ok: 'fallback-1' })
      .mockResolvedValueOnce({ ok: 'fallback-2' });

    const transport = createFallbackTransport<string, { ok: string }>({ primary, fallback });

    expect(transport.mode).toBe('primary');
    await expect(transport.execute('req-1')).resolves.toEqual({
      value: { ok: 'primary-1' },
      mode: 'primary',
      fellBack: false,
    });
    expect(fallback).not.toHaveBeenCalled();

    const second = await transport.execute('req-2');
    expect(second).toMatchObject({
      value: { ok: 'fallback-1' },
      mode: 'fallback',
      fellBack: true,
    });
    expect(second.primaryError).toBeInstanceOf(Error);
    expect(transport.mode).toBe('fallback');

    // Sticky fallback skips primary on subsequent requests
    await expect(transport.execute('req-3')).resolves.toEqual({
      value: { ok: 'fallback-2' },
      mode: 'fallback',
      fellBack: false,
    });
    expect(primary).toHaveBeenCalledTimes(2);
    expect(fallback).toHaveBeenCalledTimes(2);

    transport.reset();
    expect(transport.mode).toBe('primary');
  });

  it('supports stickyFallback=false, initialMode, and response-predicate fallback', async () => {
    const primary = vi
      .fn()
      .mockResolvedValueOnce({ status: 401 })
      .mockResolvedValueOnce({ status: 200 });
    const fallback = vi.fn().mockResolvedValue({ status: 200 });

    const transport = createFallbackTransport<string, { status: number }>({
      primary,
      fallback,
      stickyFallback: false,
      shouldFallbackOnResult: res => res.status === 401,
      formatPrimaryResultReason: res => `HTTP ${res.status}`,
    });

    await expect(transport.execute('req-1')).resolves.toEqual({
      value: { status: 200 },
      mode: 'fallback',
      fellBack: true,
    });
    expect(transport.mode).toBe('primary');

    await expect(transport.execute('req-2')).resolves.toEqual({
      value: { status: 200 },
      mode: 'primary',
      fellBack: false,
    });
    expect(primary).toHaveBeenCalledTimes(2);
    expect(fallback).toHaveBeenCalledTimes(1);

    const pinnedFallback = createFallbackTransport<string, { status: number }>({
      primary,
      fallback,
      initialMode: 'fallback',
    });
    await expect(pinnedFallback.execute('req-3')).resolves.toEqual({
      value: { status: 200 },
      mode: 'fallback',
      fellBack: false,
    });
    expect(primary).toHaveBeenCalledTimes(2);
  });

  it('does not fall back on non-unavailable errors or cancellations, preserves abort after fallback resolves, and combines dual failures', async () => {
    const permissionErr = Object.assign(new Error('Permission denied'), {
      code: 'DOMAIN_PERMISSION_REQUIRED',
    });
    const cancelledErr = Object.assign(new Error('Plugin execution cancelled'), {
      code: 'PLUGIN_EXECUTION_CANCELLED',
    });

    const primary = vi
      .fn()
      .mockRejectedValueOnce(permissionErr)
      .mockRejectedValueOnce(cancelledErr)
      .mockRejectedValueOnce(createTransportError('No connected browser', 'NO_CONNECTED_BROWSER'))
      .mockResolvedValueOnce({ status: 401 });
    const fallback = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Token missing'), { code: 'AUTH_MISSING' }))
      .mockRejectedValueOnce(cancelledErr);

    const transport = createFallbackTransport<string, { status: number }>({
      primary,
      fallback,
      shouldFallbackOnResult: res => res.status === 401,
    });

    await expect(transport.execute('req-perm')).rejects.toBe(permissionErr);
    await expect(transport.execute('req-cancel')).rejects.toBe(cancelledErr);
    expect(fallback).not.toHaveBeenCalled();

    await expect(transport.execute('req-both-fail')).rejects.toMatchObject({
      message:
        'Primary transport failed (No connected browser); fallback transport also failed (Token missing)',
      code: 'AUTH_MISSING',
    });

    // Cancellation during fallback is rethrown directly without wrapping
    await expect(transport.execute('req-fallback-cancel')).rejects.toBe(cancelledErr);

    // Pre-aborted signal short-circuits before calling primary
    const controller = new AbortController();
    controller.abort(new Error('user aborted'));
    await expect(transport.execute('req-aborted', { signal: controller.signal })).rejects.toThrow(
      'user aborted',
    );

    // If signal aborts while fallback ignores signal and resolves, abort is thrown and mode is not locked
    const lateAbort = new AbortController();
    const lateAbortTransport = createFallbackTransport<string, { ok: true }>({
      primary: async () => {
        throw createTransportError('No connected browser', 'NO_CONNECTED_BROWSER');
      },
      fallback: async () => {
        lateAbort.abort(new Error('aborted during fallback'));
        return { ok: true };
      },
    });
    await expect(
      lateAbortTransport.execute('req-late-abort', { signal: lateAbort.signal }),
    ).rejects.toThrow('aborted during fallback');
    expect(lateAbortTransport.mode).toBe('primary');
  });
});
