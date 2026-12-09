/**
 * 通用的"向页面元素输入文本"逻辑，供 extension（chrome.scripting / chrome.debugger）
 * 与 native-host（CDP Runtime.evaluate）共享。
 *
 * ⚠️ 重要约束：本函数会被 .toString() 序列化后注入到目标页面执行，因此：
 *   1. 不能引用任何外部作用域的变量或 import
 *   2. 不能使用 async / generator / 装饰器 / enum / 私有字段（#x）等会引入 TS helper 的语法
 *   3. 所有依赖必须通过参数显式传入
 *
 * 支持三类目标：
 *   - <input>
 *   - <textarea>
 *   - contenteditable 元素（ChatGPT / Notion / Lark / Gemini 等富文本输入）
 *
 * 对于 <input>/<textarea>，使用 prototype 上的原生 setter 写值，并按
 *   beforeinput → input → change 顺序派发事件，兼容 React/Vue/Preact 受控组件
 *   以及 Slate/Lexical/antd 等监听 beforeinput 的框架。
 *
 * 对于 contenteditable：
 *   - 含换行符的多行文本优先派发 ClipboardEvent('paste')（DataTransfer text/plain），
 *     让 Quill/ProseMirror/Lexical/Slate 等富文本框架按自身文档模型安全写入多行，
 *     避免 execCommand('insertText') 遇 \n 触发 insertParagraph/Enter 导致聊天框误提交。
 *   - 未被自定义 paste 处理器消费时，按行切分并用 execCommand('insertText') 与
 *     execCommand('insertLineBreak')（软换行）逐段写入，不支持 execCommand 时降级为
 *     Range/DOM 节点插入并补发 input 事件。
 *   - 单行文本优先 execCommand('insertText')（浏览器原生派发 beforeinput/input），
 *     仅当命令未生效且 DOM 未变化时降级写入并补发 beforeinput/input。
 *   - 不派发 change（contenteditable 标准里没有 change）。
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
    // 必须按目标元素的具体类型挑 prototype，HTMLInputElement 的 setter
    // 对 HTMLTextAreaElement 调用会抛 TypeError，反之亦然。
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
    // 已有文本时才全选并触发 delete，避免在空富文本编辑器（如 <p><br></p>）上误清空结构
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
      // 把光标放到末尾，避免 insertText 插到开头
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
