import { expect, it, vi } from 'vitest';
import { releaseCdpControl } from '../release-control.js';
import type { CdpSession } from '../cdp-session.js';

it('finishes page disposal before closing the host connection and returns the affected tabs', async () => {
  const close = vi.fn();
  const releasePages = vi.fn(async () => expect(close).not.toHaveBeenCalled());
  const session = {
    listOpenPageSessions: () => [{ targetId: 'a' }, { targetId: 'b' }],
    listRegisteredTabIds: () => [1002, 1001],
    hasActiveConnections: () => true,
    releasePages,
    close,
  } as unknown as CdpSession;

  await expect(releaseCdpControl(session)).resolves.toEqual({
    released: true,
    hadActiveControl: true,
    affectedTabIds: [1001, 1002],
  });
  expect(releasePages).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
