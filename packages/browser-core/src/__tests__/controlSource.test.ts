import { describe, expect, it } from 'vitest';

import { normalizeControlSource, toControlSourceWireValue } from '../controlSource';

describe('control source compatibility', () => {
  it('normalizes the stable cloud wire value to remote control', () => {
    expect(normalizeControlSource('local')).toBe('local');
    expect(normalizeControlSource('remote')).toBe('remote');
    expect(normalizeControlSource('cloud')).toBe('remote');
    expect(normalizeControlSource(undefined)).toBe('local');
  });

  it('preserves the stable wire value for mixed package versions', () => {
    expect(toControlSourceWireValue('local')).toBe('local');
    expect(toControlSourceWireValue('remote')).toBe('cloud');
  });
});
