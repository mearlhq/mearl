import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HeadersTab } from '../HeadersTab';
import type { CapturedRequest } from '../../../types';

const uiSettings = vi.hoisted(() => ({
  value: {
    operations: { 'tracking.ttidName': { hook: 'ttid' } },
    fieldDecorators: [
      {
        target: 'queryParam' as const,
        name: 'ttid',
        kind: 'metadataLookup' as const,
        setting: 'trackingMetadataEnabled',
        operation: 'tracking.ttidName',
        title: { en: 'Query client channel' },
      },
    ],
  },
}));
vi.mock('../../../utils/i18n', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'en' }));
vi.mock('../../../utils/browserUiSettings', () => ({
  useBrowserUiSettings: () => uiSettings.value,
  getBrowserUiSettings: () => uiSettings.value,
  callBrowserUiOperation: vi.fn(),
}));

const request: CapturedRequest = {
  id: 1,
  timestamp: '2026/10/12',
  timestampMs: 1,
  method: 'GET',
  url: 'https://example.com/?ttid=client-ttid',
  apiName: 'mtop.test',
  status: 200,
  statusText: 'OK',
  headers: [],
  responseHeaders: [],
  queryString: [{ name: 'ttid', value: 'client-ttid' }],
  postData: null,
  responseBody: null,
  isProxy: false,
  proxyRequestUrl: null,
  proxyData: null,
};

const props = {
  request,
  collapsedSections: {},
  toggleSection: vi.fn(),
  expandedPaths: {},
  onToggleExpand: vi.fn(),
  onTabChange: vi.fn(),
  onOpenModal: vi.fn(),
};

describe('Field decorator query in request headers', () => {
  it('keeps the raw value and hides its query action when disabled', () => {
    render(<HeadersTab {...props} trackingMetadataEnabled={false} />);
    expect(screen.getByText('client-ttid')).toBeInTheDocument();
    expect(screen.queryByTitle('Query client channel')).toBeNull();
  });

  it('shows the query action while enabled and hides it immediately on disable', () => {
    const view = render(<HeadersTab {...props} trackingMetadataEnabled />);
    expect(screen.getByTitle('Query client channel')).toBeInTheDocument();
    view.rerender(<HeadersTab {...props} trackingMetadataEnabled={false} />);
    expect(screen.queryByTitle('Query client channel')).toBeNull();
  });
});

describe('Request timestamp', () => {
  it.each(['qa-east.2', 'constructor', 'toString'])(
    'renders a plugin environment ID as text: %s',
    environment => {
      render(<HeadersTab {...props} request={{ ...request, environment }} />);
      expect(screen.getByText(environment)).toBeInTheDocument();
    },
  );

  it('formats a background SSE timestamp as local time', () => {
    const date = new Date(2026, 9, 15, 15, 32, 27, 730);
    render(
      <HeadersTab
        {...props}
        request={{
          ...request,
          timestamp: date.toISOString(),
          timestampMs: date.getTime(),
          isSSE: true,
          isProxy: true,
        }}
      />,
    );

    expect(screen.getByText('2026/10/15 15:32:27')).toBeInTheDocument();
    expect(screen.queryByText(date.toISOString())).not.toBeInTheDocument();
  });
});
