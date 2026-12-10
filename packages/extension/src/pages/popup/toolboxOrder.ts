export const TOOLBOX_ORDER_STORAGE_KEY = 'mearl.popup.toolbox.order';
export const TOOLBOX_PINNED_COUNT_STORAGE_KEY = 'mearl.popup.toolbox.pinnedCount';
export const DEFAULT_PINNED_TOOL_COUNT = 3;

export function readPinnedToolCount(): number {
  try {
    const stored = window.localStorage.getItem(TOOLBOX_PINNED_COUNT_STORAGE_KEY);
    const count = stored === null ? NaN : Number(stored);
    return Number.isSafeInteger(count) && count >= 0 ? count : DEFAULT_PINNED_TOOL_COUNT;
  } catch {
    return DEFAULT_PINNED_TOOL_COUNT;
  }
}

export const BUILT_IN_TOOL_IDS = [
  'builtin:formatter',
  'builtin:chat',
  'builtin:browsers',
  'builtin:rules',
  'builtin:capture',
] as const;

const DEFAULT_TOOL_ORDER_INDEX = new Map<string, number>(
  BUILT_IN_TOOL_IDS.map((id, index) => [id, index]),
);

export function readToolOrder(): string[] {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(TOOLBOX_ORDER_STORAGE_KEY) || '[]',
    );
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function sortToolsByOrder<T extends { id: string }>(tools: T[], order: string[]): T[] {
  const orderIndex = new Map(order.map((id, index) => [id, index]));
  return [...tools].sort((left, right) => {
    const leftCustom = orderIndex.get(left.id) ?? Number.MAX_SAFE_INTEGER;
    const rightCustom = orderIndex.get(right.id) ?? Number.MAX_SAFE_INTEGER;
    if (leftCustom !== rightCustom) return leftCustom - rightCustom;
    return (
      (DEFAULT_TOOL_ORDER_INDEX.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
      (DEFAULT_TOOL_ORDER_INDEX.get(right.id) ?? Number.MAX_SAFE_INTEGER)
    );
  });
}
