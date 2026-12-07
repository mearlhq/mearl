// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const mocks = vi.hoisted(() => ({
  settings: {} as any,
  getConfig: vi.fn(),
  updateConfig: vi.fn(),
  requestExtensionService: vi.fn(),
}));
vi.mock('../../utils/browserUiSettings', () => ({
  useBrowserUiSettings: () => mocks.settings,
  useSetupManagement: () => mocks.settings.setup,
}));
vi.mock('../../utils/i18n', () => ({
  t: (key: string, value?: string) => (value ? `${key}: ${value}` : key),
}));
vi.mock('../../utils/config', () => ({
  getConfig: mocks.getConfig,
  updateConfig: mocks.updateConfig,
}));
vi.mock('../../../../shared/extensionServiceRequest', () => ({
  requestExtensionService: mocks.requestExtensionService,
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
import { AgentStatusModal } from '../AgentStatusModal';
beforeEach(() => {
  mocks.settings = {};
  mocks.getConfig.mockReset().mockResolvedValue({});
  mocks.updateConfig.mockReset().mockResolvedValue(undefined);
  mocks.requestExtensionService.mockReset().mockResolvedValue({ connectors: [] });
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

it('preserves autostart after a successful connection through an older host', async () => {
  const endpoint = 'wss://cloud.example.test/ws?token=fixture';
  const launchUrl = endpoint + '#autostart';
  const toast = vi.fn();
  window.addEventListener('mearl-panel-toast', toast);
  mocks.requestExtensionService.mockImplementation(async action =>
    action === 'list_cloud_connectors' ? { connectors: [] } : { success: true, pid: 42 },
  );
  try {
    render(<AgentStatusModal isOpen agentConnected onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'cloudConnections' }));
    const input = screen.getByPlaceholderText('cloudServerPlaceholder');
    fireEvent.change(input, {
      target: {
        value: 'npx @mearl/cloud-connector@3.4.8-beta.1 start --autostart "' + endpoint + '"',
      },
    });
    expect(input).toHaveValue(launchUrl);
    fireEvent.click(screen.getByRole('button', { name: 'connect' }));
    await screen.findByRole('button', { name: 'disconnect' });
    expect(input).toHaveValue(launchUrl);
    expect(mocks.updateConfig).toHaveBeenLastCalledWith({ cloudServerUrl: launchUrl });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({ message: 'cloudConnectorConnectedWithoutAutostart' }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'disconnect' }));
    fireEvent.click(await screen.findByRole('button', { name: 'connect' }));
    await waitFor(() =>
      expect(
        mocks.requestExtensionService.mock.calls.filter(
          ([action]) => action === 'start_cloud_connector',
        ),
      ).toEqual([
        ['start_cloud_connector', { serverUrl: endpoint, autostart: true }],
        ['start_cloud_connector', { serverUrl: endpoint, autostart: true }],
      ]),
    );
    expect(mocks.requestExtensionService).toHaveBeenCalledWith('stop_cloud_connector', {
      serverUrl: endpoint,
    });
  } finally {
    window.removeEventListener('mearl-panel-toast', toast);
  }
});
