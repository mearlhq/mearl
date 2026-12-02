import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalCdpBridge } from '../externalCdpBridge';

const { getAllowAll, setAllowAll, requestPermission, contains } = vi.hoisted(() => ({
  getAllowAll: vi.fn<() => Promise<boolean>>(),
  setAllowAll: vi.fn<(allowed: boolean) => Promise<void>>(),
  requestPermission:
    vi.fn<
      (
        url: string,
        id: string,
        width: number,
        height: number,
        signal: AbortSignal,
      ) => Promise<{ granted: boolean }>
    >(),
  contains: vi.fn<() => Promise<boolean>>(),
}));

vi.mock('../../../shared/proxyPermissions', () => ({
  ALL_URLS_ORIGIN: '<all_urls>',
  getAgentAllowAllDomains: getAllowAll,
  setAgentAllowAllDomains: setAllowAll,
}));
vi.mock('../../../shared/chromiumVersion', () => ({ getChromiumMajorVersion: () => 125 }));
vi.mock('../permissionRequestWindow', () => ({ requestPermissionInWindow: requestPermission }));

describe('CDP relay authorization', () => {
  let bridge: ExternalCdpBridge;
  const signal = new AbortController().signal;
  const authorize = { operation: 'version', requestId: 'cdp-request' } as const;

  beforeEach(() => {
    vi.resetAllMocks();
    getAllowAll.mockResolvedValue(false);
    setAllowAll.mockResolvedValue(undefined);
    contains.mockResolvedValue(true);
    vi.stubGlobal('chrome', {
      runtime: { getURL: (path: string) => `chrome-extension://mearl/${path}` },
      permissions: { contains },
    });
    vi.stubGlobal('navigator', { userAgent: 'Chrome/125.0.0.0' });
    bridge = new ExternalCdpBridge(vi.fn());
  });

  afterEach(() => vi.unstubAllGlobals());

  it('prompts on first use and saves a confirmed Chrome grant', async () => {
    requestPermission.mockResolvedValue({ granted: true });
    await expect(bridge.handle(authorize, signal)).resolves.toMatchObject({
      product: 'Chrome/125.0.0.0',
    });
    expect(requestPermission).toHaveBeenCalledWith(
      expect.stringContaining('?cdp=1&requestId=cdp-request'),
      'cdp-request',
      420,
      300,
      expect.any(AbortSignal),
    );
    expect(contains).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    expect(setAllowAll).toHaveBeenCalledWith(true);
  });

  it('uses a saved grant without opening a window', async () => {
    getAllowAll.mockResolvedValue(true);
    await expect(bridge.handle(authorize, signal)).resolves.toMatchObject({
      product: 'Chrome/125.0.0.0',
    });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(setAllowAll).not.toHaveBeenCalled();
  });

  it('handles older hosts without opening an unanswerable prompt', async () => {
    const legacy = { operation: 'version' } as const;
    await expect(bridge.handle(legacy, signal)).rejects.toThrow('Update the local Mearl service');
    getAllowAll.mockResolvedValue(true);
    await expect(bridge.handle(legacy, signal)).resolves.toMatchObject({
      product: 'Chrome/125.0.0.0',
    });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('closes the pending permission window at the caller deadline', async () => {
    requestPermission.mockImplementation(
      (_url, _id, _width, _height, requestSignal) =>
        new Promise(resolve =>
          requestSignal.addEventListener('abort', () => resolve({ granted: false })),
        ),
    );
    await expect(
      bridge.handle({ ...authorize, deadline: Date.now() + 150 }, signal),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(setAllowAll).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'leaves the relay closed without a Chrome grant (prompt granted=%s)',
    async granted => {
      contains.mockResolvedValue(false);
      requestPermission.mockResolvedValue({ granted });
      await expect(bridge.handle(authorize, signal)).rejects.toThrow(
        'CDP authorization was not granted',
      );
      await expect(bridge.handle({ operation: 'targets' }, signal)).rejects.toThrow(
        'CDP authorization is no longer available',
      );
      expect(setAllowAll).not.toHaveBeenCalled();
    },
  );

  it('cancels the matching pending request before saving permission', async () => {
    const pending = Promise.withResolvers<{ granted: boolean }>();
    const shown = Promise.withResolvers<AbortSignal>();
    requestPermission.mockImplementation((_url, _id, _width, _height, requestSignal) => {
      shown.resolve(requestSignal);
      return pending.promise;
    });
    const opening = bridge.handle(authorize, signal);
    const result = expect(opening).rejects.toMatchObject({ name: 'AbortError' });
    const requestSignal = await shown.promise;
    await bridge.handle({ operation: 'cancel_authorization', requestId: 'other' }, signal);
    expect(requestSignal.aborted).toBe(false);
    await bridge.handle({ ...authorize, operation: 'cancel_authorization' }, signal);
    expect(requestSignal.aborted).toBe(true);
    pending.resolve({ granted: true });
    await result;
    expect(setAllowAll).not.toHaveBeenCalled();
  });
});
