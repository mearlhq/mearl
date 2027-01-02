const TOOLBOX_UNREAD_STORAGE_KEY = 'mearl.toolbox.unread.v1';

export interface ToolboxUnreadState {
  knownIds: string[];
  unreadIds: string[];
}

function uniqueStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || !value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

export function readToolboxUnreadState(): ToolboxUnreadState | null {
  try {
    const raw = window.localStorage.getItem(TOOLBOX_UNREAD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ToolboxUnreadState> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.knownIds)) return null;
    return {
      knownIds: uniqueStrings(parsed.knownIds),
      unreadIds: uniqueStrings(parsed.unreadIds),
    };
  } catch {
    return null;
  }
}

function writeToolboxUnreadState(state: ToolboxUnreadState): void {
  try {
    window.localStorage.setItem(TOOLBOX_UNREAD_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Syncs installed toolbox tool IDs against the persisted baseline.
 * - First run: records existing tools as baseline with zero unread dots (avoids spamming on upgrade).
 * - Subsequent runs: newly registered tools are marked unread; uninstalled tools are pruned.
 */
export function syncToolboxUnreadTools(
  toolIds: string[],
  options?: { pruneMissing?: boolean },
): string[] {
  const currentIds = uniqueStrings(toolIds);
  const previous = readToolboxUnreadState();
  if (!previous) {
    writeToolboxUnreadState({ knownIds: currentIds, unreadIds: [] });
    return [];
  }

  const pruneMissing = options?.pruneMissing !== false;
  const currentSet = new Set(currentIds);
  const prevKnownSet = new Set(previous.knownIds);
  const addedIds = currentIds.filter(id => !prevKnownSet.has(id));
  const nextKnownIds = pruneMissing
    ? currentIds
    : uniqueStrings([...previous.knownIds, ...currentIds]);
  const nextUnreadIds = uniqueStrings([
    ...(pruneMissing ? previous.unreadIds.filter(id => currentSet.has(id)) : previous.unreadIds),
    ...addedIds,
  ]);
  writeToolboxUnreadState({
    knownIds: nextKnownIds,
    unreadIds: nextUnreadIds,
  });
  return nextUnreadIds;
}

export function markToolboxToolRead(toolId: string): string[] {
  if (!toolId) return readToolboxUnreadState()?.unreadIds ?? [];
  const previous = readToolboxUnreadState();
  const knownIds = uniqueStrings([...(previous?.knownIds ?? []), toolId]);
  const unreadIds = (previous?.unreadIds ?? []).filter(id => id !== toolId);
  writeToolboxUnreadState({ knownIds, unreadIds });
  return unreadIds;
}
