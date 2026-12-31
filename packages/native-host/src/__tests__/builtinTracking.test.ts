import { beforeEach, expect, it, vi } from 'vitest';
import { getTrackingCapability } from '../capability-contracts.js';
import { nativeCapabilities } from '../native-capability-services.js';

beforeEach(() => vi.restoreAllMocks());
it('falls back to the built-in tracking parser when no tracking capability is installed', () => {
  vi.spyOn(nativeCapabilities, 'get').mockReturnValue(undefined);
  const parser = getTrackingCapability();
  expect(parser.matches('https://example.com/track')).toBe(false);
  expect(parser.parse('https://example.com/track', undefined, { sequence: 2, now: 1000 })).toEqual(
    [],
  );

  const aplusUrl = 'https://gm.mmstat.com/demo.clk?gmkey=CLK&gokey=spm%3D181.100.card.btn';
  expect(parser.matches(aplusUrl)).toBe(true);
  expect(parser.parse(aplusUrl, undefined, { sequence: 3, now: 2000 })).toMatchObject([
    { source: 'aplus', event_type: 'CLK', name: '181.100.card.btn' },
  ]);
});
it('uses an installed tracking.request capability when present', () => {
  const parser = { matches: () => true, parse: () => [] };
  vi.spyOn(nativeCapabilities, 'get').mockReturnValue(() => parser);
  expect(getTrackingCapability()).toBe(parser);
});
