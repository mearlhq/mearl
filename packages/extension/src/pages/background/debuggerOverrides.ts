import { ResponseOverride } from '../../shared/types';
import { isSubset } from '../../shared/isSubset';
import { splitMockConditions } from '../../shared/mockConditions';
import { tabStates, ensureTabState } from './debuggerTabState';
import { enableModificationForTab } from './debuggerFetch';

// 生成 override id
function generateOverrideId(): string {
  return crypto.randomUUID();
}

// 设置响应覆盖（id 相同则替换；无 id 时替换同 API 无条件项或追加）
export async function setResponseOverride(tabId: number, override: ResponseOverride) {
  const state = ensureTabState(tabId);
  const key = override.apiName.toLowerCase();
  const list = state.responseOverrides.get(key) || [];

  if (override.id) {
    const idx = list.findIndex(o => o.id === override.id);
    if (idx >= 0) {
      list[idx] = override;
    } else {
      list.push(override);
    }
  } else {
    override.id = generateOverrideId();
    const noCondIdx = list.findIndex(o => !o.conditions || Object.keys(o.conditions).length === 0);
    if (noCondIdx >= 0 && (!override.conditions || Object.keys(override.conditions).length === 0)) {
      list[noCondIdx] = override;
    } else {
      list.push(override);
    }
  }
  state.responseOverrides.set(key, list);
  state.responseOverrideCallCounts.clear();

  if (!state.modificationActive) {
    await enableModificationForTab(tabId);
  }
}

// 移除响应覆盖（传 id 删单条，不传 id 删该 API 全部）
export function removeResponseOverride(tabId: number, apiName: string, id?: string) {
  const state = tabStates.get(tabId);
  if (!state) return;

  const key = apiName.toLowerCase();
  if (!id) {
    state.responseOverrideCallCounts.clear();
    state.responseOverrides.delete(key);
    return;
  }
  const list = state.responseOverrides.get(key);
  if (!list) return;
  const filtered = list.filter(o => o.id !== id);
  if (filtered.length === 0) {
    state.responseOverrides.delete(key);
  } else {
    state.responseOverrides.set(key, filtered);
  }
  if (id) state.responseOverrideCallCounts.clear();
}

// 页面刷新或导航后，顺序 Mock 从第 1 次调用重新开始。
export function resetResponseOverrideCallCounts(tabId: number): void {
  tabStates.get(tabId)?.responseOverrideCallCounts.clear();
}

// 更新响应覆盖的生效条件（按 id 定位）
export function updateOverrideConditions(
  tabId: number,
  apiName: string,
  id: string,
  conditions: Record<string, any> | undefined,
  responseData?: any,
) {
  const state = tabStates.get(tabId);
  if (!state) return;

  const list = state.responseOverrides.get(apiName.toLowerCase());
  if (!list) return;
  const override = list.find(o => o.id === id);
  if (override) {
    override.conditions = conditions && Object.keys(conditions).length > 0 ? conditions : undefined;
    state.responseOverrideCallCounts.clear();
    if (responseData !== undefined) {
      override.modifiedData = responseData;
      override.responseData = responseData;
    }
  }
}

// 尝试将字符串解析为 JSON，失败则返回原字符串
function tryParseJson(value: string): any {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// 检查请求是否满足 override 的生效条件（深度子集匹配）
export function matchesConditions(
  override: ResponseOverride,
  request: { url: string; postData?: string },
): boolean {
  const { requestConditions } = splitMockConditions(override.conditions);
  if (!requestConditions) return true;

  const requestData: Record<string, any> = {};

  try {
    const url = new URL(request.url);
    url.searchParams.forEach((value, key) => {
      requestData[key] = tryParseJson(value);
    });
  } catch {
    /* ignore */
  }

  if (request.postData) {
    try {
      const json = JSON.parse(request.postData);
      if (typeof json === 'object' && json !== null) {
        Object.assign(requestData, json);
      }
    } catch {
      try {
        const decoded = new URLSearchParams(request.postData);
        decoded.forEach((value, key) => {
          requestData[key] = tryParseJson(value);
        });
      } catch {
        /* ignore */
      }
    }
  }

  if (isSubset(requestConditions, requestData)) return true;
  // 兼容简写：条件直接写 data 内层字段时，也尝试匹配 requestData.data
  if (requestData.data && typeof requestData.data === 'object') {
    return isSubset(requestConditions, requestData.data);
  }
  return false;
}

function stableStringify(value: any): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// 先按请求条件选择场景，再按该场景的调用次数选择最近的顺序响应。
export function selectResponseOverride(
  overrides: ResponseOverride[],
  request: { url: string; postData?: string },
  callCounts: Map<string, number>,
): ResponseOverride | undefined {
  const matched = overrides.filter(override => matchesConditions(override, request));
  if (matched.length === 0) return undefined;
  const first = matched.reduce((best, override) => {
    const bestSize = Object.keys(
      splitMockConditions(best.conditions).requestConditions ?? {},
    ).length;
    const currentSize = Object.keys(
      splitMockConditions(override.conditions).requestConditions ?? {},
    ).length;
    return currentSize > bestSize ? override : best;
  });
  const conditionsKey = stableStringify(
    splitMockConditions(first.conditions).requestConditions ?? {},
  );
  const scenarioKey = `${first.apiName.toLowerCase()}\0${conditionsKey}`;
  const sequence = matched
    .filter(
      override =>
        splitMockConditions(override.conditions).sequenceIndex !== undefined &&
        stableStringify(splitMockConditions(override.conditions).requestConditions ?? {}) ===
          conditionsKey,
    )
    .sort(
      (a, b) =>
        splitMockConditions(a.conditions).sequenceIndex! -
        splitMockConditions(b.conditions).sequenceIndex!,
    );
  if (sequence.length === 0) return first;

  const callIndex = callCounts.get(scenarioKey) ?? 0;
  callCounts.set(scenarioKey, callIndex + 1);
  return [...sequence]
    .reverse()
    .find(override => splitMockConditions(override.conditions).sequenceIndex! <= callIndex);
}

// 获取所有覆盖配置（flatten）
export function getOverrides(tabId: number): ResponseOverride[] {
  const state = tabStates.get(tabId);
  if (!state) return [];
  const result: ResponseOverride[] = [];
  for (const list of state.responseOverrides.values()) {
    result.push(...list);
  }
  return result;
}

export function selectAppBridgeResponseOverride(
  tabId: number,
  apiName: string,
  request: { url: string; postData?: string },
): ResponseOverride | undefined {
  const state = tabStates.get(tabId);
  if (!state?.modificationActive) return;
  const overrides = state.responseOverrides.get(apiName.toLowerCase());
  if (overrides)
    return selectResponseOverride(overrides, request, state.responseOverrideCallCounts);
}
