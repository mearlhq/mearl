/**
 * Generic "type text into a page element" logic, shared by extension (chrome.scripting / chrome.debugger)
 * and native-host (CDP Runtime.evaluate).
 *
 * ⚠️ Important constraint: this function is serialized with .toString() and injected into the target page, so:
 *   1. It must not reference variables or imports from outer scope
 *   2. It must not use syntax that introduces TS helpers (async / generators / decorators / enum / private fields (#x))
 *   3. All dependencies must be passed explicitly as parameters
 *
 * Supports three kinds of targets:
 *   - <input>
 *   - <textarea>
 *   - contenteditable elements (rich-text inputs such as ChatGPT / Notion / Lark / Gemini)
 *
 * For <input>/<textarea>, the value is written with the native setter on the prototype, and events are dispatched in the order
 *   beforeinput → input → change in that order, supporting React/Vue/Preact controlled components
 *   and frameworks that listen to beforeinput such as Slate/Lexical/antd.
 *
 * For contenteditable:
 *   - Multi-line text with newlines first dispatches ClipboardEvent('paste') (DataTransfer text/plain),
 *     letting rich-text frameworks such as Quill/ProseMirror/Lexical/Slate write multiple lines safely via their own document model,
 *     and avoiding execCommand('insertText') turning \n into insertParagraph/Enter, which could submit a chat box by mistake.
 *   - If no custom paste handler consumes it, split by line and write each part with execCommand('insertText') and
 *     execCommand('insertLineBreak') (soft break); if execCommand is unsupported, fall back to
 *     Range/DOM node insertion and dispatch input events manually.
 *   - Single-line text prefers execCommand('insertText') (the browser dispatches beforeinput/input natively),
 *     falling back to a direct write plus manual beforeinput/input only if the command had no effect and the DOM is unchanged.
 *   - Does not dispatch change (contenteditable has no change event in the standard).
 */
export function typeIntoElement(
  el: Element | null,
  inputValue: string,
  shouldClear: boolean,
): { typed: boolean; tag: string; error?: string } {
  if (!el) return { typed: false, tag: '', error: 'Element is null' };
  if (!el.isConnected) {
    return { typed: false, tag: '', error: 'Element is detached from the document' };
  }

  const tagName = el.tagName ? el.tagName.toLowerCase() : '';
  const isInput = el instanceof HTMLInputElement;
  const isTextArea = el instanceof HTMLTextAreaElement;
  const isFormField = isInput || isTextArea;
  const htmlEl = el as HTMLElement;
  const contentEditableAttr = el.getAttribute('contenteditable');
  const isEditable =
    !isFormField &&
    (htmlEl.isContentEditable ||
      contentEditableAttr === 'true' ||
      contentEditableAttr === 'plaintext-only');

  if (!isFormField && !isEditable) {
    return {
      typed: false,
      tag: tagName,
      error: 'Element <' + tagName + '> is neither an input/textarea nor contenteditable',
    };
  }

  if (isFormField) {
    const f = el as HTMLInputElement | HTMLTextAreaElement;
    if (f.disabled) return { typed: false, tag: tagName, error: 'Element is disabled' };
    if ((f as HTMLInputElement).readOnly)
      return { typed: false, tag: tagName, error: 'Element is readOnly' };
  }

  htmlEl.scrollIntoView({ block: 'center', behavior: 'instant' });
  htmlEl.focus();

  // ── 1. <input> / <textarea> ────────────────────────────────────────────
  if (isFormField) {
    const f = el as HTMLInputElement | HTMLTextAreaElement;
    // The prototype must be chosen by the element's concrete type: the HTMLInputElement setter
    // throws TypeError when called on an HTMLTextAreaElement, and vice versa.
    const proto = isTextArea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const setVal = (v: string) => {
      if (nativeSetter) nativeSetter.call(f, v);
      else f.value = v;
    };

    if (shouldClear && f.value !== '') {
      setVal('');
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }

    setVal(inputValue);
    f.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        data: inputValue,
        inputType: 'insertText',
      }),
    );
    f.dispatchEvent(
      new InputEvent('input', { bubbles: true, data: inputValue, inputType: 'insertText' }),
    );
    f.dispatchEvent(new Event('change', { bubbles: true }));

    return { typed: true, tag: tagName };
  }

  // ── 2. contenteditable ────────────────────────────────────────────────
  const selection = window.getSelection();

  if (shouldClear) {
    // Select all and delete only when text exists, to avoid wiping the structure of an empty rich-text editor (e.g. <p><br></p>)
    const existingText = htmlEl.textContent ?? '';
    if (existingText !== '') {
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(htmlEl);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const beforeClearHtml = htmlEl.innerHTML;
      let cleared: boolean;
      try {
        cleared = document.execCommand('delete');
      } catch {
        cleared = false;
      }
      const clearUnchanged =
        !cleared &&
        (htmlEl.textContent ?? '') === existingText &&
        htmlEl.innerHTML === beforeClearHtml;
      if (clearUnchanged) htmlEl.textContent = '';
      if (inputValue === '') {
        if (clearUnchanged) {
          htmlEl.dispatchEvent(
            new InputEvent('input', {
              bubbles: true,
              composed: true,
              data: null,
              inputType: 'deleteContentBackward',
            }),
          );
        }
        return { typed: true, tag: tagName };
      }
    } else if (inputValue === '') {
      return { typed: true, tag: tagName };
    }
  } else {
    if (inputValue === '') {
      return { typed: true, tag: tagName };
    }
    if (selection) {
      // Move the caret to the end so insertText does not insert at the start
      const range = document.createRange();
      range.selectNodeContents(htmlEl);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  const hasNewline = /[\r\n]/.test(inputValue);
  if (hasNewline) {
    const normalized = inputValue.replace(/\r\n?/g, '\n');
    const beforeText = htmlEl.textContent ?? '';
    const beforeHtml = htmlEl.innerHTML;
    let pasteHandled = false;

    if (typeof ClipboardEvent === 'function' && typeof DataTransfer === 'function') {
      try {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData('text/plain', normalized);
        const pasteEvent = new ClipboardEvent('paste', {
          clipboardData: dataTransfer,
          bubbles: true,
          cancelable: true,
          composed: true,
        });
        if (
          pasteEvent.clipboardData &&
          pasteEvent.clipboardData.getData('text/plain') === normalized
        ) {
          htmlEl.dispatchEvent(pasteEvent);
          if (
            pasteEvent.defaultPrevented ||
            (htmlEl.textContent ?? '') !== beforeText ||
            htmlEl.innerHTML !== beforeHtml
          ) {
            pasteHandled = true;
          }
        }
      } catch {
        pasteHandled = false;
      }
    }

    if (pasteHandled) {
      return { typed: true, tag: tagName };
    }

    const insertFallbackNode = (node: Node) => {
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        if (htmlEl.contains(range.commonAncestorContainer)) {
          range.deleteContents();
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
      }
      htmlEl.appendChild(node);
    };

    const lines = normalized.split('\n');
    let fallbackMutated = false;
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0) {
        const preBreakText = htmlEl.textContent ?? '';
        const preBreakHtml = htmlEl.innerHTML;
        let lineBreakInserted: boolean;
        try {
          lineBreakInserted = document.execCommand('insertLineBreak');
        } catch {
          lineBreakInserted = false;
        }
        if (
          !lineBreakInserted &&
          (htmlEl.textContent ?? '') === preBreakText &&
          htmlEl.innerHTML === preBreakHtml
        ) {
          insertFallbackNode(document.createElement('br'));
          fallbackMutated = true;
        }
      }
      const line = lines[i]!;
      if (line.length > 0) {
        const preLineText = htmlEl.textContent ?? '';
        const preLineHtml = htmlEl.innerHTML;
        let lineInserted: boolean;
        try {
          lineInserted = document.execCommand('insertText', false, line);
        } catch {
          lineInserted = false;
        }
        if (
          !lineInserted &&
          (htmlEl.textContent ?? '') === preLineText &&
          htmlEl.innerHTML === preLineHtml
        ) {
          insertFallbackNode(document.createTextNode(line));
          fallbackMutated = true;
        }
      }
    }

    if (fallbackMutated) {
      htmlEl.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          data: normalized,
          inputType: 'insertText',
        }),
      );
    }

    return { typed: true, tag: tagName };
  }

  const beforeText = htmlEl.textContent ?? '';
  const beforeHtml = htmlEl.innerHTML;
  let inserted: boolean;
  try {
    inserted = document.execCommand('insertText', false, inputValue);
  } catch {
    inserted = false;
  }
  if (!inserted && (htmlEl.textContent ?? '') === beforeText && htmlEl.innerHTML === beforeHtml) {
    const beforeInputEvent = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      composed: true,
      data: inputValue,
      inputType: 'insertText',
    });
    htmlEl.dispatchEvent(beforeInputEvent);
    if (
      !beforeInputEvent.defaultPrevented &&
      (htmlEl.textContent ?? '') === beforeText &&
      htmlEl.innerHTML === beforeHtml
    ) {
      htmlEl.textContent = beforeText + inputValue;
      htmlEl.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          composed: true,
          data: inputValue,
          inputType: 'insertText',
        }),
      );
    }
  }

  return { typed: true, tag: tagName };
}
