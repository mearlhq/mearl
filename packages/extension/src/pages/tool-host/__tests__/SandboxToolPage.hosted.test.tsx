import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SandboxToolPage } from '../SandboxToolPage';

const mocks = vi.hoisted(() => ({
  invokeCapability: vi.fn(),
  invokeCommand: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('../toolboxHostCapabilities', () => ({
  invokeToolboxHostCapability: mocks.invokeCapability,
  invokeToolboxCommand: mocks.invokeCommand,
}));
vi.mock('../../panel/utils/i18n', () => ({
  getCurrentLanguage: () => 'zh_CN',
  t: (key: string) => key,
}));
vi.mock('../../panel/utils/toast', () => ({
  showToast: mocks.showToast,
}));
vi.mock('../../../shared/hooks/useFontSize', () => ({
  useFontSize: () => 14,
}));

describe('SandboxToolPage hosted mode', () => {
  beforeEach(() => {
    mocks.invokeCapability.mockReset().mockResolvedValue({ ok: true });
    mocks.invokeCommand.mockReset().mockResolvedValue({ ok: true });
    mocks.showToast.mockReset();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
      storage: {
        sync: { get: vi.fn().mockResolvedValue({}) },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects over opaque origin, keeps connection stable across same-URL rerenders, and enforces hosted allowlist', async () => {
    const url = 'https://mearlhq.github.io/mearl/tools/format-converter/';
    const { rerender } = render(
      <SandboxToolPage
        embedded
        toolId="plugin:convert"
        title="Format converter"
        page={{ type: 'hosted', url }}
      />,
    );

    const iframe = screen.getByTitle('Format converter') as HTMLIFrameElement;
    expect(iframe.src).toBe(url);
    expect(iframe.getAttribute('sandbox')).toBe('allow-downloads allow-forms allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');

    let receivedPort: MessagePort | null = null;
    const postMessageSpy = vi.fn(
      (data: unknown, _targetOrigin: string, transfer?: Transferable[]) => {
        if ((data as { type?: string })?.type === 'mearl-plugin-connect' && transfer?.[0]) {
          receivedPort = transfer[0] as MessagePort;
        }
      },
    );
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: { postMessage: postMessageSpy },
    });

    // Non-opaque origin is rejected
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'mearl-plugin-ready' },
          origin: 'https://mearlhq.github.io',
          source: iframe.contentWindow,
        }),
      );
    });
    expect(postMessageSpy).not.toHaveBeenCalled();

    // Opaque origin ('null') succeeds
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'mearl-plugin-ready' },
          origin: 'null',
          source: iframe.contentWindow,
        }),
      );
    });
    expect(postMessageSpy).toHaveBeenCalledTimes(1);
    expect(receivedPort).not.toBeNull();

    // Re-rendering with a new page object reference but identical URL must NOT tear down the port
    rerender(
      <SandboxToolPage
        embedded
        toolId="plugin:convert"
        title="Format converter"
        page={{ type: 'hosted', url }}
      />,
    );

    const replies: Array<Record<string, unknown>> = [];
    receivedPort!.onmessage = event => {
      replies.push(event.data as Record<string, unknown>);
    };
    receivedPort!.start();

    // Allowed host capability succeeds
    receivedPort!.postMessage({
      type: 'invoke',
      requestId: '1',
      command: 'host.clipboard.read',
      input: {},
    });
    // Local plugin command is blocked
    receivedPort!.postMessage({
      type: 'invoke',
      requestId: '2',
      command: 'convert',
      input: { value: '123' },
    });
    // Disallowed host capability is blocked
    receivedPort!.postMessage({
      type: 'invoke',
      requestId: '3',
      command: 'host.tab.active',
      input: {},
    });
    // Non-invoke privileged message is blocked
    receivedPort!.postMessage({
      type: 'agent-panel',
      requestId: '4',
      visible: true,
    });

    await waitFor(() => expect(replies).toHaveLength(4));
    expect(replies.find(r => r.requestId === '1')).toMatchObject({ ok: true });
    expect(replies.find(r => r.requestId === '2')).toMatchObject({
      ok: false,
      error: 'toolboxHostedCommandUnsupported',
    });
    expect(replies.find(r => r.requestId === '3')).toMatchObject({
      ok: false,
      error: 'toolboxHostedCommandUnsupported',
    });
    expect(replies.find(r => r.requestId === '4')).toMatchObject({
      ok: false,
      error: 'toolboxHostedCommandUnsupported',
    });
    expect(mocks.invokeCommand).not.toHaveBeenCalled();
    expect(mocks.invokeCapability).toHaveBeenCalledTimes(1);
    expect(mocks.invokeCapability).toHaveBeenCalledWith(
      'plugin:convert',
      'host.clipboard.read',
      {},
    );
  });

  it('shows timeout error with retry when hosted iframe never signals ready', () => {
    vi.useFakeTimers();
    render(
      <SandboxToolPage
        embedded
        toolId="plugin:convert"
        title="Format converter"
        page={{ type: 'hosted', url: 'https://mearlhq.github.io/mearl/tools/format-converter/' }}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText('toolboxHostedLoadFailed')).toBeInTheDocument();
    const retryButton = screen.getByRole('button', { name: 'retry' });
    fireEvent.click(retryButton);
    expect(screen.queryByText('toolboxHostedLoadFailed')).toBeNull();
  });
});
