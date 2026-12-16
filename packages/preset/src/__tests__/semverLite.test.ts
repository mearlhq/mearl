import { describe, expect, it } from 'vitest';
import { satisfies, subset, valid, validRange } from '../semverLite.js';

describe('semverLite', () => {
  it('validates exact versions and rejects invalid inputs', () => {
    expect(valid('1.2.3')).toBe('1.2.3');
    expect(valid('v3.0.0-beta.10')).toBe('3.0.0-beta.10');
    expect(valid('1.0.0+build.123')).toBe('1.0.0');
    expect(valid('1.2.3-9007199254740993')).toBe('1.2.3-9007199254740993');
    expect(valid('01.2.3')).toBeNull();
    expect(valid('1.2')).toBeNull();
    expect(valid('not-a-version')).toBeNull();
    expect(valid(null)).toBeNull();
  });

  it('validates and evaluates semver ranges', () => {
    expect(validRange('^1.2.3')).toBeTruthy();
    expect(validRange('>=3.0.0-beta.8 <4.0.0')).toBeTruthy();
    expect(validRange('3.0.x || 3.1.x')).toBeTruthy();
    expect(validRange('1.0.0 - 2.0.0')).toBeTruthy();
    expect(validRange('>0.x')).toBe('>=1.0.0');
    expect(validRange('invalid range')).toBeNull();
    expect(validRange('> = 1.0.0')).toBeNull();
    expect(validRange('1.x.3')).toBeNull();
    expect(validRange('^1.x.3')).toBeNull();

    expect(satisfies('1.9.0', '^1.2.3')).toBe(true);
    expect(satisfies('2.0.0', '^1.2.3')).toBe(false);
    expect(satisfies('0.2.5', '^0.2.3')).toBe(true);
    expect(satisfies('0.3.0', '^0.2.3')).toBe(false);
    expect(satisfies('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfies('1.3.0', '~1.2.3')).toBe(false);
    expect(satisfies('3.0.5', '3.0.x')).toBe(true);
    expect(satisfies('3.1.0', '3.0.x')).toBe(false);
    expect(satisfies('3.1.2', '3.0.x || 3.1.x')).toBe(true);
    expect(satisfies('1.5.0', '1.0.0 - 2.0.0')).toBe(true);
  });

  it('handles prerelease matching rules accurately', () => {
    expect(satisfies('3.0.0-beta.9', '>=3.0.0-beta.8 <4.0.0')).toBe(true);
    expect(satisfies('3.0.0-beta.7', '>=3.0.0-beta.8 <4.0.0')).toBe(false);
    expect(satisfies('3.1.0-beta.1', '>=3.0.0-beta.8 <4.0.0')).toBe(false);
    expect(satisfies('1.0.0-alpha.1', '>0.x')).toBe(false);
    expect(satisfies('0.2.0-alpha.1', '>0.1.x')).toBe(false);
    expect(satisfies('3.1.0-beta.1', '>=3.0.0-beta.8 <4.0.0', { includePrerelease: true })).toBe(
      true,
    );
    expect(satisfies('3.0.0-beta.9', '3.0.x', { includePrerelease: true })).toBe(true);
    expect(satisfies('3.0.0-beta.9', '3.x', { includePrerelease: true })).toBe(true);
    expect(satisfies('3.0.0-beta.10', '>3.0.0-beta.2')).toBe(true);
  });

  it('evaluates range subset relationships consistent with node-semver', () => {
    expect(subset('3.1.x', '>=3.0.0-beta.8 <4.0.0', { includePrerelease: true })).toBe(true);
    expect(subset('3.0.x', '>=3.0.0-beta.8 <4.0.0', { includePrerelease: true })).toBe(false);
    expect(subset('2.22.x', '>=3.0.0-beta.8 <4.0.0', { includePrerelease: true })).toBe(false);
    expect(subset('3.0.x', '>=3.0.0 <3.0.10', { includePrerelease: true })).toBe(false);
    expect(subset('1.2.3-alpha.1', '>=1.0.0 <2.0.0')).toBe(false);
    expect(subset('^3.1.0', '>=3.0.0 <4.0.0')).toBe(true);
    expect(subset('^3.1.0', '>=3.2.0 <4.0.0')).toBe(false);
    expect(subset('3.0.1', '3.0.x || 3.1.x')).toBe(true);
  });
});
