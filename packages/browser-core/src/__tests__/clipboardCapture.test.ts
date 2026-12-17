import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildClipboardCaptureInstallExpression,
  buildClipboardCaptureFinishExpression,
  normalizePageClickClipboardCapture,
} from '../clipboardCapture.js';

describe('clipboardCapture', () => {
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;

  function evalExpr<T = unknown>(expr: string): T {
    return (0, eval)(expr) as T;
  }

  beforeEach(() => {
    const nativeWriteText = vi.fn(async () => {
      throw new Error('Document is not focused.');
    });
    const nativeWrite = vi.fn(async () => {
      throw new Error('Document is not focused.');
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: nativeWriteText,
          write: nativeWrite,
        },
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    delete (globalThis as Record<string, unknown>).__mearlClipboardCapture;
  });

  it('captures navigator.clipboard.writeText without calling the native method and restores it', async () => {
    const originalWriteText = navigator.clipboard.writeText;
    expect(evalExpr(buildClipboardCaptureInstallExpression('cap-1'))).toBe(true);

    await navigator.clipboard.writeText('https://example.com/share/123');
    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-1', 50),
    );

    expect(captured).toEqual({
      text: 'https://example.com/share/123',
      source: 'clipboard-writeText',
    });
    expect(originalWriteText).not.toHaveBeenCalled();
    expect(navigator.clipboard.writeText).toBe(originalWriteText);
    expect((globalThis as Record<string, unknown>).__mearlClipboardCapture).toBeUndefined();
  });

  it('captures async navigator.clipboard.writeText within the wait window', async () => {
    evalExpr(buildClipboardCaptureInstallExpression('cap-async'));
    setTimeout(() => {
      void navigator.clipboard.writeText('https://example.com/async-link');
    }, 20);

    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-async', 200),
    );
    expect(captured).toEqual({
      text: 'https://example.com/async-link',
      source: 'clipboard-writeText',
    });
  });

  it('captures text/plain from navigator.clipboard.write', async () => {
    evalExpr(buildClipboardCaptureInstallExpression('cap-write'));
    await navigator.clipboard.write([
      {
        types: ['text/plain'],
        getType: async () => ({ text: async () => 'copied-via-write' }),
      } as unknown as ClipboardItem,
    ]);

    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-write', 50),
    );
    expect(captured).toEqual({
      text: 'copied-via-write',
      source: 'clipboard-write',
    });
  });

  it('captures document.execCommand("copy") from copy event clipboardData and passes through other commands', async () => {
    const listeners = new Map<string, Array<(event: Event) => void>>();
    const nativeExecCommand = vi.fn(() => true);
    const body = {
      dispatchEvent(event: Event) {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
        return true;
      },
    };
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: null,
        body,
        execCommand: nativeExecCommand,
      },
      configurable: true,
      writable: true,
    });
    listeners.set('copy', [
      event => {
        (event as any).clipboardData?.setData('text/plain', 'https://example.com/copy-event');
      },
    ]);

    evalExpr(buildClipboardCaptureInstallExpression('cap-event'));
    expect(document.execCommand('bold')).toBe(true);
    expect(nativeExecCommand).toHaveBeenCalledWith('bold', undefined, undefined);

    expect(document.execCommand('copy')).toBe(true);
    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-event', 50),
    );
    expect(captured).toEqual({
      text: 'https://example.com/copy-event',
      source: 'execCommand-copy',
    });
    expect(document.execCommand).toBe(nativeExecCommand);
  });

  it('captures document.execCommand("copy") from selected textarea value', async () => {
    const nativeExecCommand = vi.fn(() => false);
    const textarea = {
      tagName: 'TEXTAREA',
      value: 'prefix https://example.com/selected suffix',
      selectionStart: 7,
      selectionEnd: 35,
      dispatchEvent: () => true,
    };
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: textarea,
        body: textarea,
        execCommand: nativeExecCommand,
      },
      configurable: true,
      writable: true,
    });

    evalExpr(buildClipboardCaptureInstallExpression('cap-sel'));
    expect(document.execCommand('copy')).toBe(true);
    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-sel', 50),
    );
    expect(captured).toEqual({
      text: 'https://example.com/selected',
      source: 'execCommand-copy',
    });
    expect(nativeExecCommand).not.toHaveBeenCalled();
  });

  it('falls back to window.getSelection when activeElement is a non-text input and returns false on empty copy without calling native execCommand', async () => {
    const nativeExecCommand = vi.fn(() => true);
    const buttonInput = {
      tagName: 'INPUT',
      type: 'button',
      value: 'Copy Link',
      selectionStart: null,
      selectionEnd: null,
      dispatchEvent: () => true,
    };
    let currentSelection = 'https://example.com/dom-selection';
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: buttonInput,
        body: buttonInput,
        execCommand: nativeExecCommand,
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        getSelection: () => ({ toString: () => currentSelection }),
      },
      configurable: true,
      writable: true,
    });

    evalExpr(buildClipboardCaptureInstallExpression('cap-btn-sel'));
    expect(document.execCommand('copy')).toBe(true);
    const captured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-btn-sel', 50),
    );
    expect(captured).toEqual({
      text: 'https://example.com/dom-selection',
      source: 'execCommand-copy',
    });
    expect(nativeExecCommand).not.toHaveBeenCalled();

    // Empty copy returns false and still avoids mutating the OS clipboard via native execCommand.
    currentSelection = '';
    evalExpr(buildClipboardCaptureInstallExpression('cap-empty'));
    expect(document.execCommand('copy')).toBe(false);
    const emptyCaptured = await evalExpr<Promise<unknown>>(
      buildClipboardCaptureFinishExpression('cap-empty', 0),
    );
    expect(emptyCaptured).toBeNull();
    expect(nativeExecCommand).not.toHaveBeenCalled();
  });

  it('normalizes valid and invalid clipboard capture payloads', () => {
    expect(
      normalizePageClickClipboardCapture({ text: 'abc', source: 'clipboard-writeText' }),
    ).toEqual({ text: 'abc', source: 'clipboard-writeText' });
    expect(normalizePageClickClipboardCapture({ text: 'abc', source: 'unknown' })).toBeUndefined();
    expect(normalizePageClickClipboardCapture(null)).toBeUndefined();
  });
});
