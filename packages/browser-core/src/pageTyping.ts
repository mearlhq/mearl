import type { PageTypeParams } from './browserActionProtocol.js';
import { validatePageElementSelector } from './domSelectors.js';
import {
  PAGE_PRESS_KEY_DESCRIPTORS,
  resolveKeyDescriptor,
  type PagePressKeyDescriptor,
} from './pagePressing.js';

export type PageTypeMode = 'auto' | 'dom' | 'keyboard';
export type PageTypeEffectiveMode = 'dom' | 'keyboard';

export interface ResolvedPageTypeInput {
  selector?: string;
  text: string;
  clearFirst: boolean;
  requestedMode: PageTypeMode;
  effectiveMode: PageTypeEffectiveMode;
}

export type KeyboardTypeStep =
  | {
      kind: 'key';
      descriptor: PagePressKeyDescriptor;
      modifierFlags: number;
    }
  | {
      kind: 'insertText';
      text: string;
    };

const SHIFT_MODIFIER_FLAG = 8;

export function resolvePageTypeInput(data: PageTypeParams): ResolvedPageTypeInput {
  if (!data || typeof data !== 'object') {
    throw new Error('page_type: payload is required');
  }
  if (typeof data.text !== 'string') {
    throw new Error('"text" must be a string.');
  }
  if (data.typeMode !== undefined && !['auto', 'dom', 'keyboard'].includes(data.typeMode)) {
    throw new Error('page_type: "typeMode" must be one of auto, dom, keyboard');
  }

  const requestedMode: PageTypeMode = data.typeMode ?? 'auto';
  const hasSelector = data.selector !== undefined;
  if (hasSelector) {
    validatePageElementSelector(data.selector, 'page_type');
  } else if (requestedMode === 'dom') {
    throw new Error('page_type: "selector" is required when typeMode is "dom".');
  }

  const effectiveMode: PageTypeEffectiveMode = !hasSelector
    ? 'keyboard'
    : requestedMode === 'keyboard'
      ? 'keyboard'
      : 'dom';

  return {
    ...(hasSelector ? { selector: data.selector } : {}),
    text: data.text,
    clearFirst: data.clearFirst ?? hasSelector,
    requestedMode,
    effectiveMode,
  };
}

/**
 * Converts a string into ordered CDP keyboard steps.
 * Printable ASCII, newlines, and tabs map to keyDown/keyUp descriptors so canvas
 * and remote-desktop streams that only handle keyboard events receive every key.
 * Non-ASCII runs are coalesced into Input.insertText steps.
 */
export function buildKeyboardTypeSteps(text: string): KeyboardTypeStep[] {
  const steps: KeyboardTypeStep[] = [];
  let nonAsciiBuffer = '';

  const flushNonAscii = (): void => {
    if (!nonAsciiBuffer) return;
    steps.push({ kind: 'insertText', text: nonAsciiBuffer });
    nonAsciiBuffer = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\r') {
      flushNonAscii();
      if (text[i + 1] === '\n') i += 1;
      steps.push({ kind: 'key', descriptor: PAGE_PRESS_KEY_DESCRIPTORS.Enter, modifierFlags: 0 });
      continue;
    }
    if (ch === '\n') {
      flushNonAscii();
      steps.push({ kind: 'key', descriptor: PAGE_PRESS_KEY_DESCRIPTORS.Enter, modifierFlags: 0 });
      continue;
    }
    if (ch === '\t') {
      flushNonAscii();
      steps.push({ kind: 'key', descriptor: PAGE_PRESS_KEY_DESCRIPTORS.Tab, modifierFlags: 0 });
      continue;
    }

    const descriptor = resolveKeyDescriptor(ch);
    if (descriptor) {
      flushNonAscii();
      steps.push({
        kind: 'key',
        descriptor,
        modifierFlags: descriptor.shiftKey ? SHIFT_MODIFIER_FLAG : 0,
      });
      continue;
    }

    nonAsciiBuffer += ch;
  }

  flushNonAscii();
  return steps;
}

export interface FocusKeyboardTypeResult {
  tag: string;
  hasSelection: boolean;
  error?: string;
}

/**
 * Scrolls an element into view, focuses it, and optionally selects existing editable content.
 * Returns hasSelection=true only when non-empty editable content was selected so callers do not
 * send Backspace to non-editable targets (such as canvas or terminal containers).
 *
 * Serialized with .toString() and injected into the target page; must not reference outer scope.
 */
export function focusElementForKeyboardType(
  node: Node | null | undefined,
  shouldClear: boolean,
): FocusKeyboardTypeResult {
  const el = node ? (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement) : null;
  if (!el) return { tag: '', hasSelection: false, error: 'Cannot resolve element to focus' };
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  if (typeof el.focus === 'function') el.focus();

  let hasSelection = false;
  if (shouldClear) {
    if (
      (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') &&
      typeof (el as HTMLInputElement).select === 'function'
    ) {
      const inputEl = el as HTMLInputElement;
      if (inputEl.value.length > 0) {
        inputEl.select();
        hasSelection = true;
      }
    } else if (el.isContentEditable && (el.textContent ?? '').length > 0) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      hasSelection = true;
    }
  }
  return {
    tag: el.tagName ? el.tagName.toLowerCase() : '',
    hasSelection,
  };
}

export const FOCUS_ELEMENT_FOR_KEYBOARD_TYPE_SOURCE = focusElementForKeyboardType.toString();
