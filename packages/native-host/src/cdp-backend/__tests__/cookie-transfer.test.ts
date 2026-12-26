import { describe, expect, it } from 'vitest';
import {
  cookieMatchesDomain,
  normalizeCookieDomain,
  normalizeCookieDomains,
} from '../../browser-cookie-copy.js';

describe('cookie domain handling', () => {
  it('normalizes hostnames and URLs', () => {
    expect(normalizeCookieDomain('.Example.COM')).toBe('example.com');
    expect(normalizeCookieDomain('https://Sub.Example.com/path')).toBe('sub.example.com');
    expect(normalizeCookieDomains(['example.com', 'https://example.com/a'])).toEqual([
      'example.com',
    ]);
  });

  it('rejects empty, TLD, public-suffix, and malformed domains', () => {
    expect(() => normalizeCookieDomain('')).toThrow('non-empty');
    expect(() => normalizeCookieDomain('https://')).toThrow('Invalid cookie domain');
    expect(() => normalizeCookieDomain('com')).toThrow('Invalid cookie domain');
    expect(() => normalizeCookieDomain('co.uk')).toThrow('Invalid cookie domain');
    expect(() => normalizeCookieDomain('127.0.0.1')).toThrow('Invalid cookie domain');
    expect(() => normalizeCookieDomains('example.com')).toThrow('must be an array');
  });

  it('matches parent, exact, and child cookie domains', () => {
    expect(cookieMatchesDomain('.example.com', 'example.com')).toBe(true);
    expect(cookieMatchesDomain('login.example.com', 'example.com')).toBe(true);
    expect(cookieMatchesDomain('example.com', 'login.example.com')).toBe(true);
    expect(cookieMatchesDomain('notexample.com', 'example.com')).toBe(false);
  });
});
