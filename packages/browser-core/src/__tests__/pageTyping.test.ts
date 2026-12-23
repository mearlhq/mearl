import { describe, expect, it } from 'vitest';

import {
  buildKeyboardTypeSteps,
  focusElementForKeyboardType,
  resolvePageTypeInput,
} from '../pageTyping.js';

describe('resolvePageTypeInput', () => {
  it('defaults to keyboard mode without clearFirst when selector is omitted', () => {
    expect(resolvePageTypeInput({ tabId: 1, text: 'whoami\n' })).toEqual({
      text: 'whoami\n',
      clearFirst: false,
      requestedMode: 'auto',
      effectiveMode: 'keyboard',
    });
  });

  it('defaults to dom mode with clearFirst when selector is provided', () => {
    expect(resolvePageTypeInput({ tabId: 1, selector: '#search', text: 'hello' })).toEqual({
      selector: '#search',
      text: 'hello',
      clearFirst: true,
      requestedMode: 'auto',
      effectiveMode: 'dom',
    });
  });

  it('supports explicit keyboard mode with a selector', () => {
    expect(
      resolvePageTypeInput({
        tabId: 1,
        selector: '@e3',
        text: 'hello',
        typeMode: 'keyboard',
        clearFirst: false,
      }),
    ).toEqual({
      selector: '@e3',
      text: 'hello',
      clearFirst: false,
      requestedMode: 'keyboard',
      effectiveMode: 'keyboard',
    });
  });

  it('rejects dom mode without selector and invalid typeMode/text', () => {
    expect(() => resolvePageTypeInput({ tabId: 1, text: 'hello', typeMode: 'dom' })).toThrow(
      '"selector" is required',
    );
    expect(() => resolvePageTypeInput({ tabId: 1, selector: '', text: 'hello' })).toThrow();
    expect(() =>
      resolvePageTypeInput({ tabId: 1, text: 'hello', typeMode: 'invalid' as any }),
    ).toThrow('typeMode');
    expect(() => resolvePageTypeInput({ tabId: 1, text: 123 as any })).toThrow(
      '"text" must be a string',
    );
  });
});

describe('buildKeyboardTypeSteps', () => {
  it('maps ASCII characters, shifted symbols, newlines, tabs, and coalesces non-ASCII text', () => {
    const steps = buildKeyboardTypeSteps('aA|1\t\r\n你好世界!');
    expect(steps).toEqual([
      {
        kind: 'key',
        descriptor: { key: 'a', code: 'KeyA', keyCode: 65, text: 'a' },
        modifierFlags: 0,
      },
      {
        kind: 'key',
        descriptor: { key: 'A', code: 'KeyA', keyCode: 65, text: 'A', shiftKey: true },
        modifierFlags: 8,
      },
      {
        kind: 'key',
        descriptor: { key: '|', code: 'Backslash', keyCode: 220, text: '|', shiftKey: true },
        modifierFlags: 8,
      },
      {
        kind: 'key',
        descriptor: { key: '1', code: 'Digit1', keyCode: 49, text: '1' },
        modifierFlags: 0,
      },
      { kind: 'key', descriptor: { key: 'Tab', code: 'Tab', keyCode: 9 }, modifierFlags: 0 },
      {
        kind: 'key',
        descriptor: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
        modifierFlags: 0,
      },
      { kind: 'insertText', text: '你好世界' },
      {
        kind: 'key',
        descriptor: { key: '!', code: 'Digit1', keyCode: 49, text: '!', shiftKey: true },
        modifierFlags: 8,
      },
    ]);
  });
});

describe('focusElementForKeyboardType', () => {
  it('selects non-empty input values and skips selection on non-editable targets', () => {
    let selected = false;
    let focused = false;
    const inputEl = {
      nodeType: 1,
      tagName: 'INPUT',
      value: 'old',
      focus: () => {
        focused = true;
      },
      select: () => {
        selected = true;
      },
    } as unknown as HTMLElement;

    expect(focusElementForKeyboardType(inputEl, true)).toEqual({
      tag: 'input',
      hasSelection: true,
    });
    expect(focused).toBe(true);
    expect(selected).toBe(true);

    const canvasEl = {
      nodeType: 1,
      tagName: 'CANVAS',
      focus: () => {},
    } as unknown as HTMLElement;
    expect(focusElementForKeyboardType(canvasEl, true)).toEqual({
      tag: 'canvas',
      hasSelection: false,
    });
  });
});
