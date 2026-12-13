import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ToolboxRequestInput } from '../RequestInspector';
import { RequestInspector } from '../RequestInspector';

const sampleRequests: ToolboxRequestInput[] = [
  {
    id: 1,
    apiName: 'mtop.demo.detail',
    url: 'https://api.example.test/h5/mtop.demo.detail/1.0/?data=%7B%22id%22%3A%2242%22%7D',
    method: 'POST',
    status: 200,
    statusText: 'OK',
    timestamp: '12:00:00',
    timestampMs: 1_700_000_000_000,
    duration: 85,
    source: 'protocol',
    headers: [{ name: 'x-trace-id', value: 'trace-123' }],
    queryString: [{ name: 'data', value: JSON.stringify({ id: 42 }) }],
    postData: { id: 42 },
    responseHeaders: [{ name: 'content-type', value: 'application/json' }],
    responseBody: JSON.stringify({ ret: ['SUCCESS::ok'], data: { title: 'Demo Item' } }),
  },
  {
    id: 2,
    apiName: '/api/health',
    url: 'https://api.example.test/api/health',
    method: 'GET',
    status: 200,
    statusText: 'OK',
    timestamp: '12:00:01',
    timestampMs: 1_700_000_001_000,
    duration: 12,
    source: 'requests',
    headers: [],
    responseHeaders: [{ name: 'content-type', value: 'application/json' }],
    responseBody: JSON.stringify({ ok: true }),
  },
];

describe('RequestInspector (host-overlay toolbox component)', () => {
  it('renders requests, switches across detail tabs, and filters', async () => {
    const onClear = vi.fn();
    render(<RequestInspector requests={sampleRequests} onClear={onClear} modificationEnabled />);

    expect(screen.getByText('mtop.demo.detail')).toBeInTheDocument();
    expect(screen.getByText('/api/health')).toBeInTheDocument();

    fireEvent.click(screen.getByText('mtop.demo.detail'));
    await waitFor(() => {
      expect(screen.getByText('trace-123')).toBeInTheDocument();
    });
    expect(screen.getAllByText('mtop.demo.detail')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'requestTab' }));
    expect(screen.getByText('42')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'responseTab' }));
    expect(screen.getByText(/Demo Item/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'health' } });
    expect(screen.queryByText('mtop.demo.detail')).toBeNull();
    expect(screen.getByText('/api/health')).toBeInTheDocument();
  });

  it('filters by subMode and invokes override cleanup from the status panel', () => {
    const onRemoveOverrideByApiName = vi.fn();
    const onRemoveAllOverrides = vi.fn();
    render(
      <RequestInspector
        requests={sampleRequests}
        subMode="protocol"
        modificationEnabled
        modifiedApis={[{ id: 'mtop.demo.detail', apiName: 'mtop.demo.detail' }]}
        onRemoveOverrideByApiName={onRemoveOverrideByApiName}
        onRemoveAllOverrides={onRemoveAllOverrides}
      />,
    );

    expect(screen.getByText('mtop.demo.detail')).toBeInTheDocument();
    expect(screen.queryByText('/api/health')).toBeNull();

    // Expand bottom status bar and trigger single + clear-all override callbacks.
    fireEvent.click(screen.getByText(/modified_count/));
    fireEvent.click(screen.getByRole('button', { name: 'remove' }));
    expect(onRemoveOverrideByApiName).toHaveBeenCalledExactlyOnceWith(
      'mtop.demo.detail',
      'mtop.demo.detail',
    );
    fireEvent.click(screen.getByRole('button', { name: 'removeAllOverrides' }));
    expect(onRemoveAllOverrides).toHaveBeenCalledOnce();
  });
});
