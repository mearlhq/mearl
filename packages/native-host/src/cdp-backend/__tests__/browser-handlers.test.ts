import { describe, expect, it, vi } from 'vitest';
import { resolveEmulationConfig } from '@mearl/browser-core';
import { cdpPageScreenshot } from '../browser-handlers';
import { applyCdpDeviceShell } from '../device-shell.js';

const hiddenStates = [
  { property: '--mearl-side-panel-toggle-display', value: '', priority: '' },
  { property: '--mearl-device-cutout-display', value: '', priority: '' },
];

function createSession(
  options: {
    captureError?: Error;
    visibility?: 'hidden' | 'visible' | 'unknown';
    activatedVisibility?: 'hidden' | 'visible';
    visibleViewportWidth?: number;
  } = {},
) {
  let visibility = options.visibility ?? 'visible';
  const activate = vi.fn(async () => {
    visibility = options.activatedVisibility ?? 'visible';
  });
  const sendCommand = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'Page.captureScreenshot') {
      if (options.captureError) throw options.captureError;
      return { data: 'AQID' };
    }
    if (method === 'Runtime.evaluate') {
      const expression = String(params?.expression);
      if (expression === 'document.visibilityState') {
        return { result: { value: visibility === 'unknown' ? undefined : visibility } };
      }
      if (expression.includes('const properties =')) {
        return { result: { value: hiddenStates } };
      }
      if (expression.includes('JSON.stringify({ url:')) {
        return {
          result: {
            value: JSON.stringify({
              url: 'https://example.test/',
              title: 'Example',
              w: visibility === 'visible' ? (options.visibleViewportWidth ?? 393) : 393,
              h: 852,
              dpr: 3,
              ...(visibility === 'unknown' ? {} : { visibilityState: visibility }),
            }),
          },
        };
      }
      if (expression.includes('const states =')) return {};
    }
    throw new Error(`Unexpected CDP command: ${method}`);
  });
  return {
    activate,
    sendCommand,
    session: { activate, assertRequestDeadline: () => {}, client: { sendCommand } } as any,
  };
}

describe('CDP browser handlers', () => {
  it('hides screenshot-only UI and restores it after viewport capture', async () => {
    const { activate, sendCommand, session } = createSession();

    await expect(cdpPageScreenshot(session, { tabId: 1000, format: 'png' })).resolves.toEqual({
      meta: {
        format: 'png',
        width: 1179,
        height: 2556,
        viewport: {
          width: 393,
          height: 852,
          devicePixelRatio: 3,
        },
        size: 3,
        url: 'https://example.test/',
        title: 'Example',
      },
      data: 'AQID',
    });

    const calls = sendCommand.mock.calls;
    expect(activate).not.toHaveBeenCalled();
    expect(calls.map(([method]) => method)).toEqual([
      'Runtime.evaluate',
      'Runtime.evaluate',
      'Page.captureScreenshot',
      'Runtime.evaluate',
    ]);
    expect(String(calls[0][1]?.expression)).toContain(
      "root.style.setProperty(property, 'none', 'important')",
    );
    expect(String(calls[0][1]?.expression)).toContain('--mearl-device-cutout-display');
    expect(String(calls.at(-1)?.[1]?.expression)).toContain('root.style.removeProperty(property)');
  });

  it('activates a hidden target before reading the viewport for visible capture', async () => {
    const { activate, sendCommand, session } = createSession({
      visibility: 'hidden',
      visibleViewportWidth: 400,
    });

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, captureMode: 'visible' }),
    ).resolves.toMatchObject({
      data: 'AQID',
      meta: { width: 1200 },
    });
    expect(activate).toHaveBeenCalledOnce();
    const visibilityChecks = sendCommand.mock.calls.filter(
      ([method, params]) =>
        method === 'Runtime.evaluate' && params?.expression === 'document.visibilityState',
    );
    expect(visibilityChecks).toHaveLength(2);
    expect(sendCommand).toHaveBeenCalledWith('Page.captureScreenshot', { format: 'png' });
    const activatedAt = activate.mock.invocationCallOrder[0];
    const viewportRead = sendCommand.mock.calls.findIndex(([, params]) =>
      String(params?.expression).includes('JSON.stringify({ url:'),
    );
    expect(activatedAt).toBeLessThan(sendCommand.mock.invocationCallOrder[viewportRead]);
  });

  it('takes a visible screenshot without activating an already visible target', async () => {
    const { activate, session } = createSession();

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, captureMode: 'visible' }),
    ).resolves.toMatchObject({
      data: 'AQID',
    });
    expect(activate).not.toHaveBeenCalled();
  });

  it('fails visibly when the requested target remains hidden after activation', async () => {
    const { sendCommand, session } = createSession({
      visibility: 'hidden',
      activatedVisibility: 'hidden',
    });

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, captureMode: 'visible' }),
    ).rejects.toThrow('Visible capture requires a visible target tab');
    expect(sendCommand.mock.calls.some(([method]) => method === 'Page.captureScreenshot')).toBe(
      false,
    );
  });

  it('does not activate or capture a target whose visibility is unknown', async () => {
    const { activate, sendCommand, session } = createSession({ visibility: 'unknown' });

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, captureMode: 'visible' }),
    ).rejects.toThrow('Could not determine the target tab visibility');
    expect(activate).not.toHaveBeenCalled();
    expect(sendCommand.mock.calls.some(([method]) => method === 'Page.captureScreenshot')).toBe(
      false,
    );
  });

  it('does not change styles after confirming visibility past the deadline', async () => {
    const { sendCommand, session } = createSession();
    session.assertRequestDeadline = () => {
      if (sendCommand.mock.calls.length) throw new Error('Browser request deadline exceeded');
    };

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, captureMode: 'visible' }),
    ).rejects.toThrow('Browser request deadline exceeded');
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith('Runtime.evaluate', {
      expression: 'document.visibilityState',
      returnByValue: true,
    });
  });

  it('suggests visible capture when the default CDP screenshot command times out', async () => {
    const { activate, sendCommand, session } = createSession({
      captureError: new Error('CDP command timeout: Page.captureScreenshot'),
    });

    await expect(cdpPageScreenshot(session, { tabId: 1000 })).rejects.toThrow(
      'retry with captureMode: "visible"',
    );
    expect(sendCommand).toHaveBeenCalledWith('Page.captureScreenshot', { format: 'png' });
    expect(activate).not.toHaveBeenCalled();
  });

  it('uses a shorter timeout and direct guidance when a background tab screenshot times out', async () => {
    const { activate, sendCommand, session } = createSession({
      visibility: 'hidden',
      captureError: new Error('CDP command timeout: Page.captureScreenshot'),
    });

    await expect(cdpPageScreenshot(session, { tabId: 1000 })).rejects.toThrow(
      'The target tab is in the background; retry with captureMode: "visible"',
    );
    expect(sendCommand).toHaveBeenCalledWith('Page.captureScreenshot', { format: 'png' }, 8000);
    expect(activate).not.toHaveBeenCalled();
  });

  it('restores screenshot-only UI when capture fails', async () => {
    const { sendCommand, session } = createSession({ captureError: new Error('capture failed') });

    await expect(cdpPageScreenshot(session, { tabId: 1000 })).rejects.toThrow('capture failed');

    expect(String(sendCommand.mock.calls.at(-1)?.[1]?.expression)).toContain(
      'root.style.removeProperty(property)',
    );
  });

  it.each(['hide', 'capture'])(
    'restores screenshot-only UI when the action expires during %s',
    async stage => {
      const deadlineError = new Error('Browser request deadline exceeded');
      const { sendCommand, session } = createSession({ captureError: deadlineError });
      const deadline = new AbortController();
      session.actionSignal = () => deadline.signal;
      let cleanupActive = false;
      session.client.sendCommand = async (method: string, params?: Record<string, unknown>) => {
        if (!cleanupActive) deadline.signal.throwIfAborted();
        const hiding = String(params?.expression).includes('const properties =');
        if (stage === 'hide' ? hiding : method === 'Page.captureScreenshot')
          deadline.abort(deadlineError);
        return sendCommand(method, params);
      };
      session.actionCleanup =
        <T>(operation: () => Promise<T>) =>
        async () => {
          cleanupActive = true;
          try {
            return await operation();
          } finally {
            cleanupActive = false;
          }
        };

      await expect(cdpPageScreenshot(session, { tabId: 1000 })).rejects.toBe(deadlineError);

      expect(sendCommand.mock.calls.some(([method]) => method === 'Page.captureScreenshot')).toBe(
        stage === 'capture',
      );
      expect(String(sendCommand.mock.calls.at(-1)?.[1]?.expression)).toContain(
        'root.style.removeProperty(property)',
      );
    },
  );

  it('captures selector screenshots in the device-shell business page', async () => {
    const listeners = new Map<string, (params: any) => void>();
    const sendCommand = vi.fn(async (method: string, params?: Record<string, any>) => {
      if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'shell-script' };
      if (method === 'Page.getFrameTree') {
        return {
          frameTree: {
            frame: { id: 'top', url: 'https://example.test/' },
            childFrames: [
              {
                frame: {
                  id: 'root-webview',
                  name: '__mearl_root__',
                  url: 'https://example.test/business',
                },
              },
            ],
          },
        };
      }
      if (method === 'Page.captureScreenshot') return { data: 'AQID' };
      if (method === 'Runtime.evaluate') {
        const expression = String(params?.expression);
        if (expression.includes('const properties =')) return { result: { value: hiddenStates } };
        if (expression.includes('const states =')) return {};
        if (expression.includes('JSON.stringify({ url:')) {
          return {
            result: {
              value: JSON.stringify({
                url: 'https://example.test/business',
                title: 'Business',
                w: 393,
                h: 790,
                dpr: 3,
              }),
            },
          };
        }
        if (expression.includes('document.querySelector')) {
          return {
            result: { value: { x: 10, y: 20, width: 120, height: 80, devicePixelRatio: 3 } },
          };
        }
      }
      return {};
    });
    const client = {
      closed: false,
      sendCommand,
      on: vi.fn((method: string, listener: (params: any) => void) => {
        listeners.set(method, listener);
        return () => listeners.delete(method);
      }),
      createChildSession: vi.fn(),
    };
    const session = { client } as any;
    await applyCdpDeviceShell(
      session,
      resolveEmulationConfig({ enabled: true, preset: 'iphone-17-pro' }),
    );
    listeners.get('Runtime.executionContextCreated')?.({
      context: { id: 77, auxData: { frameId: 'root-webview', isDefault: true } },
    });

    await expect(
      cdpPageScreenshot(session, { tabId: 1000, selector: '.card', format: 'png' }),
    ).resolves.toMatchObject({
      meta: { url: 'https://example.test/business', title: 'Business' },
    });
    expect(sendCommand).toHaveBeenCalledWith(
      'Page.captureScreenshot',
      expect.objectContaining({
        clip: { x: 10, y: 82, width: 120, height: 80, scale: 3 },
        captureBeyondViewport: true,
      }),
    );
    const businessEvaluations = sendCommand.mock.calls.filter(
      ([method, params]) => method === 'Runtime.evaluate' && params?.contextId === 77,
    );
    expect(businessEvaluations).toHaveLength(2);
  });
});
