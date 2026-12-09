// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { typeIntoElement } from '../domTyping.js';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('typeIntoElement', () => {
  it('sets form input values and dispatches beforeinput, input, and change', () => {
    document.body.innerHTML = '<input id="q" value="old" />';
    const input = document.getElementById('q') as HTMLInputElement;
    const events: string[] = [];
    for (const name of ['beforeinput', 'input', 'change']) {
      input.addEventListener(name, () => events.push(name));
    }

    const result = typeIntoElement(input, 'hello', true);

    expect(result).toEqual({ typed: true, tag: 'input' });
    expect(input.value).toBe('hello');
    expect(events).toEqual(['input', 'beforeinput', 'input', 'change']);
  });

  it('rejects disabled, readOnly, detached, and non-editable elements', () => {
    document.body.innerHTML =
      '<input id="d" disabled /><input id="r" readonly /><div id="p">plain</div>';
    const detached = document.createElement('input');

    expect(typeIntoElement(null, 'a', true).typed).toBe(false);
    expect(typeIntoElement(detached, 'a', true).error).toContain('detached');
    expect(typeIntoElement(document.getElementById('d'), 'a', true).error).toContain('disabled');
    expect(typeIntoElement(document.getElementById('r'), 'a', true).error).toContain('readOnly');
    expect(typeIntoElement(document.getElementById('p'), 'a', true).error).toContain(
      'contenteditable',
    );
  });

  it('uses synthetic paste for multiline contenteditable when handled by an editor', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="true"></div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const pasted: string[] = [];
    const keydowns: string[] = [];
    editor.addEventListener('keydown', e => keydowns.push((e as KeyboardEvent).key));
    editor.addEventListener('paste', event => {
      const clipboard = (event as ClipboardEvent).clipboardData;
      const text = clipboard?.getData('text/plain') ?? '';
      pasted.push(text);
      event.preventDefault();
      editor.textContent = text;
    });
    const execCommand = vi.fn().mockReturnValue(true);
    (document as any).execCommand = execCommand;

    const result = typeIntoElement(editor, 'Line 1\r\nLine 2\nLine 3', true);

    expect(result).toEqual({ typed: true, tag: 'div' });
    expect(pasted).toEqual(['Line 1\nLine 2\nLine 3']);
    expect(editor.textContent).toBe('Line 1\nLine 2\nLine 3');
    expect(keydowns).toEqual([]);
    // Only delete may run for clearing; insertText must never receive raw newlines.
    expect(execCommand.mock.calls.filter(([cmd]) => cmd === 'insertText')).toEqual([]);
  });

  it('splits multiline contenteditable with insertLineBreak when paste is not handled', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="plaintext-only"></div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const calls: Array<[string, unknown, unknown]> = [];
    (document as any).execCommand = vi.fn((cmd: string, showUI?: boolean, value?: string) => {
      calls.push([cmd, showUI, value]);
      if (cmd === 'delete') {
        editor.textContent = '';
        return true;
      }
      if (cmd === 'insertLineBreak') {
        editor.appendChild(document.createElement('br'));
        return true;
      }
      if (cmd === 'insertText') {
        editor.appendChild(document.createTextNode(value ?? ''));
        return true;
      }
      return false;
    });

    const result = typeIntoElement(editor, 'Verse 1\n\nVerse 2', true);

    expect(result).toEqual({ typed: true, tag: 'div' });
    expect(calls).toEqual([
      ['insertText', false, 'Verse 1'],
      ['insertLineBreak', undefined, undefined],
      ['insertLineBreak', undefined, undefined],
      ['insertText', false, 'Verse 2'],
    ]);
    expect(editor.innerHTML).toBe('Verse 1<br><br>Verse 2');
  });

  it('falls back to DOM text and <br> nodes for multiline contenteditable when execCommand fails', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="true">old</div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const inputs: string[] = [];
    editor.addEventListener('input', e => inputs.push((e as InputEvent).inputType));
    (document as any).execCommand = vi.fn(() => false);

    const result = typeIntoElement(editor, 'First\nSecond', true);

    expect(result).toEqual({ typed: true, tag: 'div' });
    expect(editor.innerHTML).toBe('First<br>Second');
    expect(inputs).toEqual(['insertText']);
  });

  it('avoids duplicating synthetic events when single-line execCommand succeeds, and respects framework DOM mutations', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="true"></div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const events: string[] = [];
    editor.addEventListener('beforeinput', () => events.push('beforeinput'));
    editor.addEventListener('input', () => events.push('input'));

    // Simulate a Chromium-like execCommand that succeeds natively.
    (document as any).execCommand = vi.fn((cmd: string, _ui?: boolean, value?: string) => {
      if (cmd === 'insertText') {
        editor.textContent = value ?? '';
        return true;
      }
      return true;
    });
    expect(typeIntoElement(editor, 'hello', true)).toEqual({ typed: true, tag: 'div' });
    expect(editor.textContent).toBe('hello');
    expect(events).toEqual([]);

    // Simulate an editor (e.g. Slate/Lexical) that intercepts beforeinput, mutates DOM, and makes execCommand return false.
    (document as any).execCommand = vi.fn((cmd: string, _ui?: boolean, value?: string) => {
      if (cmd === 'insertText') {
        editor.innerHTML = `<p>${value}</p>`;
        return false;
      }
      return true;
    });
    expect(typeIntoElement(editor, 'world', true)).toEqual({ typed: true, tag: 'div' });
    expect(editor.innerHTML).toBe('<p>world</p>');
    expect(events).toEqual([]);
  });

  it('clears contenteditable cleanly when inputValue is empty string', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="true">existing</div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const inputs: string[] = [];
    editor.addEventListener('input', e => inputs.push((e as InputEvent).inputType));
    (document as any).execCommand = vi.fn(() => false);

    expect(typeIntoElement(editor, '', true)).toEqual({ typed: true, tag: 'div' });
    expect(editor.textContent).toBe('');
    expect(inputs).toEqual(['deleteContentBackward']);
  });

  it('preserves rich-editor placeholder markup when clearing an already-empty editor or when delete is framework-handled', () => {
    document.body.innerHTML = '<div id="editor" contenteditable="true"><p><br></p></div>';
    const editor = document.getElementById('editor') as HTMLDivElement;
    const execCommand = vi.fn(() => false);
    (document as any).execCommand = execCommand;
    editor.addEventListener('paste', event => {
      event.preventDefault();
      const text = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
      editor.innerHTML = text
        .split('\n')
        .map(line => `<p>${line}</p>`)
        .join('');
    });

    // Empty editor must not be wiped or trigger delete before pasting.
    expect(typeIntoElement(editor, 'A\nB', true)).toEqual({ typed: true, tag: 'div' });
    expect(execCommand).not.toHaveBeenCalled();
    expect(editor.innerHTML).toBe('<p>A</p><p>B</p>');

    // Framework-intercepted delete returns false after resetting DOM to <p><br></p>; must not wipe it.
    (document as any).execCommand = vi.fn((cmd: string) => {
      if (cmd === 'delete') {
        editor.innerHTML = '<p><br></p>';
        return false;
      }
      return false;
    });
    expect(typeIntoElement(editor, '', true)).toEqual({ typed: true, tag: 'div' });
    expect(editor.innerHTML).toBe('<p><br></p>');
  });

  it('preserves markup on empty non-clearing write, respects beforeinput.defaultPrevented, and composes paste across shadow roots', () => {
    // 1. clearFirst=false with empty string must not flatten existing HTML.
    document.body.innerHTML = '<div id="rich" contenteditable="true"><p><b>keep</b></p></div>';
    const rich = document.getElementById('rich') as HTMLDivElement;
    (document as any).execCommand = vi.fn(() => false);
    expect(typeIntoElement(rich, '', false)).toEqual({ typed: true, tag: 'div' });
    expect(rich.innerHTML).toBe('<p><b>keep</b></p>');

    // 2. Single-line fallback respects beforeinput.defaultPrevented without clobbering.
    rich.addEventListener('beforeinput', e => e.preventDefault());
    expect(typeIntoElement(rich, 'blocked', false)).toEqual({ typed: true, tag: 'div' });
    expect(rich.innerHTML).toBe('<p><b>keep</b></p>');

    // 3. Synthetic paste propagates across Shadow DOM boundary (composed: true).
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const inner = document.createElement('div');
    inner.setAttribute('contenteditable', 'true');
    shadow.appendChild(inner);
    let hostReceivedComposedPaste = false;
    host.addEventListener('paste', event => {
      hostReceivedComposedPaste = event.composed === true;
      event.preventDefault();
      inner.textContent = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
    });
    expect(typeIntoElement(inner, 'Shadow\nLine', true)).toEqual({ typed: true, tag: 'div' });
    expect(hostReceivedComposedPaste).toBe(true);
    expect(inner.textContent).toBe('Shadow\nLine');
  });
});
