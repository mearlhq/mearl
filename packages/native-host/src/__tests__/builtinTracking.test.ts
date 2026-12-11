import { beforeEach, expect, it, vi } from 'vitest';
import { getTrackingCapability } from '../capability-contracts.js';
import { nativeCapabilities } from '../native-capability-services.js';

beforeEach(() => vi.restoreAllMocks());
it('returns a neutral no-op tracking parser when no tracking capability is installed', () => {
  vi.spyOn(nativeCapabilities, 'get').mockReturnValue(undefined);
  const parser = getTrackingCapability();
  expect(parser.matches('https://example.com/track')).toBe(false);
  expect(parser.parse('https://example.com/track', undefined, { sequence: 2, now: 1000 })).toEqual(
    [],
  );
});
it('uses an installed tracking.request capability when present', () => {
  const parser = { matches: () => true, parse: () => [] };
  vi.spyOn(nativeCapabilities, 'get').mockReturnValue(() => parser);
  expect(getTrackingCapability()).toBe(parser);
});
