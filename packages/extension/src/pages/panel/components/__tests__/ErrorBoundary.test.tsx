import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { ErrorBoundary } from '../ErrorBoundary';
import { trackEvent } from '../../../../shared/analytics';

vi.mock('../../../../shared/analytics', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../shared/analytics')>();
  return {
    ...actual,
    trackEvent: vi.fn(() => Promise.resolve()),
  };
});

function Boom(): never {
  throw new TypeError('Token failed for user@example.com?token=secret123');
}

describe('ErrorBoundary analytics reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports sanitized exception metadata without raw stack or GA reserved keys', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>,
      );

      expect(trackEvent).toHaveBeenCalledWith('exception', {
        fatal: true,
        error_source: 'react',
        error_name: 'TypeError',
        description: 'Token failed for [email]?token=[redacted]',
      });
    } finally {
      errorSpy.mockRestore();
    }
  });
});
