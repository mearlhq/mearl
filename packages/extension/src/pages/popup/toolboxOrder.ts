export const TOOLBOX_ORDER_STORAGE_KEY = 'mearl.popup.toolbox.order';
export const TOOLBOX_PINNED_COUNT_STORAGE_KEY = 'mearl.popup.toolbox.pinnedCount';
export const DEFAULT_PINNED_TOOL_COUNT = 4;

export interface ToolboxDragItem {
  id: string;
  source: 'header' | 'toolbox';
}

export function readPinnedToolCount(): number {
  try {
    const stored = window.localStorage.getItem(TOOLBOX_PINNED_COUNT_STORAGE_KEY);
    const count = stored === null ? NaN : Number(stored);
    return Number.isSafeInteger(count) && count >= 0 ? count : DEFAULT_PINNED_TOOL_COUNT;
  } catch {
    return DEFAULT_PINNED_TOOL_COUNT;
  }
}

export function writePinnedToolCount(count: number): void {
  try {
    window.localStorage.setItem(TOOLBOX_PINNED_COUNT_STORAGE_KEY, String(Math.max(0, count)));
  } catch {
    // 存储不可用时保留当前 Popup 内的顶部展示数量。
  }
}

export const BUILT_IN_TOOL_IDS = [
  'builtin:formatter',
  'builtin:chat',
  'builtin:rules',
  'plugin:browser-manager',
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

export function writeToolOrder(ids: string[]): void {
  try {
    if (ids.length === 0) {
      window.localStorage.removeItem(TOOLBOX_ORDER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TOOLBOX_ORDER_STORAGE_KEY, JSON.stringify(ids));
    }
  } catch {
    // 存储不可用时保留当前 Popup 内的排序。
  }
}

export function reorderToolIds(
  visibleIds: string[],
  persistedOrder: string[],
  id: string,
  targetIndex: number,
): string[] | null {
  const next = [...visibleIds];
  const from = next.indexOf(id);
  if (from < 0 || from === targetIndex) return null;
  next.splice(from, 1);
  next.splice(targetIndex, 0, id);
  const visibleSet = new Set(next);
  for (const hiddenId of persistedOrder) {
    if (!visibleSet.has(hiddenId)) next.push(hiddenId);
  }
  return next;
}

export function pinToolInOrder(
  visibleIds: string[],
  persistedOrder: string[],
  pinnedCount: number,
  id: string,
  headerInsertIndex: number,
): { order: string[]; pinnedCount: number } | null {
  const effectivePinned = Math.max(0, Math.min(pinnedCount, visibleIds.length));
  const from = visibleIds.indexOf(id);
  if (from < effectivePinned) return null;
  const clampedTarget = Math.max(0, Math.min(headerInsertIndex, effectivePinned));
  const next = [...visibleIds];
  next.splice(from, 1);
  next.splice(clampedTarget, 0, id);
  const visibleSet = new Set(next);
  for (const hiddenId of persistedOrder) {
    if (!visibleSet.has(hiddenId)) next.push(hiddenId);
  }
  return { order: next, pinnedCount: effectivePinned + 1 };
}

export function unpinToolInOrder(
  visibleIds: string[],
  persistedOrder: string[],
  pinnedCount: number,
  id: string,
  gridInsertIndex: number,
): { order: string[]; pinnedCount: number } | null {
  const effectivePinned = Math.max(0, Math.min(pinnedCount, visibleIds.length));
  const from = visibleIds.indexOf(id);
  if (from < 0 || from >= effectivePinned) return null;
  const unpinnedLength = visibleIds.length - effectivePinned;
  const clampedGridIndex = Math.max(0, Math.min(gridInsertIndex, unpinnedLength));
  const targetIndex = effectivePinned - 1 + clampedGridIndex;
  const next = [...visibleIds];
  next.splice(from, 1);
  next.splice(targetIndex, 0, id);
  const visibleSet = new Set(next);
  for (const hiddenId of persistedOrder) {
    if (!visibleSet.has(hiddenId)) next.push(hiddenId);
  }
  return { order: next, pinnedCount: effectivePinned - 1 };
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
