// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const mocks = vi.hoisted(() => ({ settings: {} as any }));
vi.mock('../../utils/browserUiSettings', () => ({
  useBrowserUiSettings: () => mocks.settings,
  useSetupManagement: () => mocks.settings.setup,
}));
vi.mock('../../utils/i18n', () => ({
  t: (key: string, value?: string) => (value ? `${key}: ${value}` : key),
}));
vi.mock('../../utils/config', () => ({
  getConfig: async () => ({}),
  updateConfig: async () => {},
}));
vi.mock('../../hooks/useCloudConnectorStatus', () => ({
  useCloudConnectorStatus: () => ({ state: { connected: false }, loading: false }),
}));
vi.mock('../modal/Modal', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
  ModalHeader: ({ title, actions }: { title: ReactNode; actions: ReactNode }) => (
    <header>
      {title}
      {actions}
    </header>
  ),
  ModalContent: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  ModalFooter: ({ children }: { children: ReactNode }) => <footer>{children}</footer>,
}));
import { SettingsModal } from '../SettingsModal';
import { AgentCdpPanel } from '../AgentCdpPanel';
import { AgentStatusModal } from '../AgentStatusModal';
import { AGENT_INTEGRATION_MODE_STORAGE_KEY } from '../../../../shared/constants';
import * as clipboard from '../../utils/clipboard';
beforeEach(() => {
  mocks.settings = {};
  localStorage.clear();
  chrome.runtime.getURL = vi.fn(() => 'about:blank');
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true });
});
afterEach(() => vi.restoreAllMocks());
it.each([undefined, 'https://docs.example.test/manual'])(
  'keeps the settings manual link and permits an installed destination %s',
  manual => {
    mocks.settings = { links: { manual } };
    render(<SettingsModal onClose={() => {}} />);
    expect(screen.getByRole('link', { name: 'userManual' })).toHaveAttribute(
      'href',
      manual ?? 'https://mearlhq.github.io/mearl/',
    );
  },
);
it.each([undefined, 'https://docs.example.test/agent'])(
  'keeps agent setup controls with public Skills and an installed guide %s',
  guide => {
    mocks.settings = { links: { agentDocs: guide, skillSetup: guide } };
    render(<AgentStatusModal isOpen agentConnected={false} onClose={() => {}} />);
    expect(screen.getByRole('link', { name: 'agentFullDocs' })).toHaveAttribute(
      'href',
      guide ?? 'https://github.com/mearlhq/mearl',
    );
    expect(screen.getByText('npx @mearl/setup')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'skillSetupAgent' }));
    expect(
      screen.getByText(`skillSetupAgentPrompt: ${guide ?? 'https://github.com/mearlhq/mearl'}`),
    ).toBeInTheDocument();
  },
);

it('uses the preset registry for both setup display and copy', async () => {
  mocks.settings = {
    setup: {
      package: '@example/setup',
      version: 'latest',
      registry: 'https://registry.example.test/',
    },
  };
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<AgentStatusModal isOpen agentConnected={false} onClose={() => {}} />);
  const command = 'npx --registry=https://registry.example.test/ @example/setup';
  const code = screen.getByText(command);
  expect(code).toBeInTheDocument();
  fireEvent.click(code.parentElement!.querySelector('button')!);
  expect(writeText).toHaveBeenCalledWith(command);
});

it('falls back to Skills on Chrome 124 if CDP was the last selected tab', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/124.0.0.0');
  localStorage.setItem(AGENT_INTEGRATION_MODE_STORAGE_KEY, 'cdp');
  render(<AgentStatusModal isOpen agentConnected onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: 'CDP' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Skills' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'MCP' })).toBeInTheDocument();
});

it('opens, copies and revokes the current profile CDP endpoint inside Agent Integration', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/125.0.0.0');
  const url = 'ws://127.0.0.1:41239/private-token/devtools/browser/browser';
  const rotatedUrl = 'ws://127.0.0.1:41240/rotated-token/devtools/browser/browser';
  let currentUrl = url;
  const clipboardWrite = Promise.withResolvers<void>();
  const writeText = vi.fn().mockReturnValue(clipboardWrite.promise);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  let opened = false;
  const send = vi.mocked(chrome.runtime.sendMessage);
  send.mockClear().mockImplementation(async (message: unknown) => {
    const { action, data } = message as { action: string; data: { operation: string } };
    if (action === 'browser_manage') {
      opened = data.operation === 'export_cdp';
      return { success: true, data: opened ? { webSocketUrl: currentUrl } : { closed: true } };
    }
    return {
      success: true,
      data: {
        browserAccess: opened ? { kind: 'extension-cdp', url: currentUrl, sensitive: true } : null,
      },
    };
  });
  render(<AgentStatusModal isOpen agentConnected onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'CDP' }));
  expect(screen.getByText('agent-browser', { exact: true })).toBeInTheDocument();
  expect(screen.getByText('Playwright', { exact: true })).toBeInTheDocument();
  const titleRow = within(screen.getByText('agentCdpEndpoint').parentElement!);
  fireEvent.click(await titleRow.findByRole('button', { name: 'agentCdpExport' }));
  const address = await screen.findByText(url);
  expect(address).toBeVisible();
  currentUrl = rotatedUrl;
  fireEvent.click(within(address.parentElement!).getByRole('button', { name: 'copy' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(rotatedUrl));
  expect(screen.getByText(rotatedUrl)).toBeVisible();
  const revoke = titleRow.getByRole('button', { name: 'agentCdpRevoke' });
  expect(revoke).toBeDisabled();
  await act(async () => clipboardWrite.resolve());
  expect(revoke).toBeEnabled();
  fireEvent.click(revoke);
  await titleRow.findByRole('button', { name: 'agentCdpExport' });
  expect(screen.queryByText(rotatedUrl)).not.toBeInTheDocument();
  expect(
    (send.mock.calls as unknown as Array<[{ action: string }]>)
      .map(([message]) => message)
      .filter(message => message.action === 'browser_manage'),
  ).toEqual([
    { action: 'browser_manage', data: { operation: 'export_cdp' } },
    { action: 'browser_manage', data: { operation: 'revoke_cdp' } },
  ]);
});

it('ignores a clipboard failure reported after the CDP panel disconnects', async () => {
  const url = 'ws://127.0.0.1:41239/private-token/devtools/browser/browser';
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({
    success: true,
    data: { browserAccess: { kind: 'extension-cdp', url, sensitive: true } },
  });
  const clipboardWrite = Promise.withResolvers<boolean>();
  const copy = vi.spyOn(clipboard, 'copyToClipboard').mockReturnValue(clipboardWrite.promise);
  const { rerender } = render(<AgentCdpPanel agentConnected />);
  fireEvent.click(await screen.findByRole('button', { name: 'copy' }));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(url));
  rerender(<AgentCdpPanel agentConnected={false} />);
  await act(async () => clipboardWrite.resolve(false));
  expect(screen.queryByText(url)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps the CDP toggle in place with its label visible while requests are pending', async () => {
  const opening = Promise.withResolvers<void>();
  const revoking = Promise.withResolvers<void>();
  const manage = vi.fn();
  vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (message: unknown) => {
    const { action, data } = message as { action: string; data: { operation: string } };
    if (action === 'get_browser_access_url')
      return { success: true, data: { browserAccess: null } };
    manage(data.operation);
    if (data.operation === 'export_cdp') {
      await opening.promise;
      return { success: true, data: { webSocketUrl: 'ws://127.0.0.1:41239/example' } };
    }
    await revoking.promise;
    return { success: true, data: { closed: true } };
  });
  render(<AgentCdpPanel agentConnected />);
  const toggle = await screen.findByRole('button', { name: 'agentCdpExport' });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-busy', 'true');
  expect(toggle).toHaveAttribute('aria-disabled', 'true');
  expect(toggle).toHaveTextContent('agentCdpExport');
  expect(toggle.querySelector('svg')).toBeNull();
  expect(manage).toHaveBeenCalledExactlyOnceWith('export_cdp');
  await act(async () => opening.resolve());
  expect(screen.getByRole('button', { name: 'agentCdpRevoke' })).toBe(toggle);
  expect(fireEvent.keyDown(toggle, { key: 'Enter', repeat: true })).toBe(false);

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-busy', 'true');
  expect(toggle).toHaveTextContent('agentCdpRevoke');
  expect(toggle.querySelector('svg')).toBeNull();
  await act(async () => revoking.resolve());
  expect(screen.getByRole('button', { name: 'agentCdpExport' })).toBe(toggle);
  expect(toggle).not.toHaveAttribute('aria-busy');
});
