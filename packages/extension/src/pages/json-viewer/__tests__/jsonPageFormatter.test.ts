import { describe, expect, it, vi } from 'vitest';
import {
  formatJsonLossless,
  parseJsonLossless,
  preserveUnsafeIntegers,
} from '../parseJsonLossless';
import {
  JSON_PAGE_FORMATTER_SCRIPT_ID,
  syncJsonPageFormatterRegistration,
} from '../../background/jsonPageFormatterRegistration';

describe('parseJsonLossless', () => {
  it('preserves >53-bit integer IDs while keeping safe numbers and string literals intact', () => {
    const raw =
      '{"id":9007199254740993,"neg":-9223372036854775807,"safe":42,"float":3.14,"text":"id=9007199254740999"}';
    const parsed = parseJsonLossless(raw) as Record<string, unknown>;
    expect(parsed.id).toBe('9007199254740993');
    expect(parsed.neg).toBe('-9223372036854775807');
    expect(parsed.safe).toBe(42);
    expect(parsed.float).toBe(3.14);
    expect(parsed.text).toBe('id=9007199254740999');
    expect(preserveUnsafeIntegers('{"n":123456789012345}')).toBe('{"n":123456789012345}');
    const formatted = formatJsonLossless(raw);
    expect(formatted).toContain('"id": 9007199254740993,');
    expect(formatted).toContain('"neg": -9223372036854775807,');
    expect(formatted).toContain('"text": "id=9007199254740999"');
  });
});

describe('syncJsonPageFormatterRegistration', () => {
  it('registers whenever host permissions exist and unregisters when all host permissions are revoked', async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    const unregister = vi.fn().mockResolvedValue(undefined);
    const getRegistered = vi.fn().mockResolvedValue([]);
    const contains = vi.fn().mockResolvedValue(true);
    const getAll = vi.fn().mockResolvedValue({ origins: [] });

    (globalThis as unknown as { chrome: unknown }).chrome = {
      permissions: { contains, getAll },
      scripting: {
        registerContentScripts: register,
        unregisterContentScripts: unregister,
        getRegisteredContentScripts: getRegistered,
      },
    };

    await syncJsonPageFormatterRegistration();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0][0].id).toBe(JSON_PAGE_FORMATTER_SCRIPT_ID);
    expect(register.mock.calls[0][0][0].runAt).toBe('document_start');

    // Upgrades an existing document_idle registration to document_start
    register.mockClear();
    getRegistered.mockResolvedValue([
      {
        id: JSON_PAGE_FORMATTER_SCRIPT_ID,
        matches: ['http://*/*', 'https://*/*'],
        runAt: 'document_idle',
      },
    ]);
    await syncJsonPageFormatterRegistration();
    expect(unregister).toHaveBeenCalledWith({ ids: [JSON_PAGE_FORMATTER_SCRIPT_ID] });
    expect(register).toHaveBeenCalledTimes(1);

    contains.mockResolvedValue(false);
    getRegistered.mockResolvedValue([{ id: JSON_PAGE_FORMATTER_SCRIPT_ID }]);
    await syncJsonPageFormatterRegistration();
    expect(unregister).toHaveBeenCalledWith({ ids: [JSON_PAGE_FORMATTER_SCRIPT_ID] });
  });
});
