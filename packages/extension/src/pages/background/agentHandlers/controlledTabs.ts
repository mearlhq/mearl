/**
 * 受控标签页登记表。
 *
 * Agent 操作过的标签页统一登记在这里（storage.session 持久化，Service Worker
 * 重启后不丢），作为功能上的唯一事实来源：
 *   - tab_open 的 closeExisting 依据它找到所有 agent 标签页并关闭
 *   - 新开的 agent 标签页优先进入已有受控标签页所在的窗口，保持聚拢
 *   - tab_list 依据它标记 controlled 字段
 */

// ─── 登记表（tabId → 登记时间戳） ────────────────────────────────────────────

const REGISTRY_STORAGE_KEY = 'agentControlledTabs';

/** storage.session 不可用时（如测试环境）的内存兜底 */
let fallbackRegistry: Record<string, number> = {};
let registryQueue: Promise<void> = Promise.resolve();

async function readRegistry(): Promise<Record<string, number>> {
  if (!chrome.storage?.session) return { ...fallbackRegistry };
  const stored = await chrome.storage.session.get(REGISTRY_STORAGE_KEY);
  return stored[REGISTRY_STORAGE_KEY] ?? {};
}

async function writeRegistry(registry: Record<string, number>): Promise<void> {
  fallbackRegistry = { ...registry };
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [REGISTRY_STORAGE_KEY]: registry });
  }
}

/** 串行化读改写，防止并发登记互相覆盖 */
function mutateRegistry(mutator: (registry: Record<string, number>) => boolean): Promise<void> {
  registryQueue = registryQueue
    .catch(() => {})
    .then(async () => {
      const registry = await readRegistry();
      if (mutator(registry)) {
        await writeRegistry(registry);
      }
    });
  return registryQueue;
}

/** 返回所有已登记的受控 tabId，按登记时间从新到旧排列 */
export async function listControlledTabIds(): Promise<number[]> {
  const registry = await readRegistry();
  return Object.entries(registry)
    .sort((a, b) => b[1] - a[1])
    .map(([tabId]) => Number(tabId));
}

function unregisterControlledTab(tabId: number): Promise<void> {
  return mutateRegistry(registry => {
    if (!(String(tabId) in registry)) return false;
    delete registry[String(tabId)];
    return true;
  });
}

/**
 * 选择受控标签页所在的 normal 窗口，供 tab_open 决定新标签页开在哪。
 * 优先最近登记且仍然存活的标签页；没有可用窗口时返回 undefined。
 */
export async function getControlledWindowId(): Promise<number | undefined> {
  for (const tabId of await listControlledTabIds()) {
    try {
      const tab = await chrome.tabs.get(tabId);
      const win = await chrome.windows.get(tab.windowId);
      if (win.type === 'normal') return tab.windowId;
    } catch {
      // 标签页或窗口已关闭 — 跳过过期条目
    }
  }
  return undefined;
}

// ─── 对外入口 ────────────────────────────────────────────────────────────────

/**
 * 把标签页登记为受控。
 *
 * 幂等且 best-effort，供 agent 消息分发器对每个操作标签页的动作调用。
 * 任何失败（标签页已关等）都不应阻断 agent 动作本身。
 */
export async function markTabControlled(tabId: number | null | undefined): Promise<void> {
  if (typeof tabId !== 'number' || tabId < 0) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || tab.id === undefined) return;
    await mutateRegistry(registry => {
      registry[String(tabId)] = Date.now();
      return true;
    });
  } catch (error) {
    console.warn('[AgentBridge] Failed to mark tab as controlled:', error);
  }
}

/** 释放浏览器控制时使用：撤销受控登记，保留标签页。 */
export async function releaseControlledTab(tabId: number): Promise<void> {
  await unregisterControlledTab(tabId);
}

/** 标签页关闭时的清理：撤销登记 */
export function cleanupControlledTab(tabId: number): void {
  void unregisterControlledTab(tabId);
}
