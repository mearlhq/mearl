import type { HeatmapRenderPayload } from '../../shared/heatmap';
import { isExternalServiceEnabled } from './externalServices';
import { sendTabMessageToFramesSafe } from './frameMessaging';
import { ensureFrameVisualRuntime } from './frameVisualRuntime';
import { resolveToolboxPageFrame } from './toolboxPageFrame';

export interface PageDomAttributeQuery {
  selector: string;
  attribute: string;
}

interface OverlayOwner {
  tabId: number;
  setting?: string;
}

const activeOverlays = new Map<string, OverlayOwner>();
const attributePattern = /^[a-zA-Z0-9_-]{1,64}$/;

export async function queryPageDomAttributes(
  tabId: number,
  queries: unknown,
): Promise<Array<string | null>> {
  if (!Array.isArray(queries) || !queries.length || queries.length > 16)
    throw new Error('Expected 1-16 DOM attribute queries');
  const validated: PageDomAttributeQuery[] = queries.map(entry => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      typeof (entry as Record<string, unknown>).selector !== 'string' ||
      !(entry as Record<string, unknown>).selector ||
      ((entry as Record<string, unknown>).selector as string).length > 128 ||
      typeof (entry as Record<string, unknown>).attribute !== 'string' ||
      !attributePattern.test((entry as Record<string, unknown>).attribute as string)
    )
      throw new Error('Invalid DOM attribute query');
    return {
      selector: (entry as Record<string, unknown>).selector as string,
      attribute: (entry as Record<string, unknown>).attribute as string,
    };
  });
  const frameId = await resolveToolboxPageFrame(tabId);
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    args: [validated],
    func: (items: PageDomAttributeQuery[]): Array<string | null> =>
      items.map(({ selector, attribute }) => {
        try {
          return document.querySelector(selector)?.getAttribute(attribute) ?? null;
        } catch {
          return null;
        }
      }),
  });
  return Array.isArray(frame?.result) ? frame.result : validated.map(() => null);
}

function validateHeatmapPayload(input: unknown): HeatmapRenderPayload {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Expected a heatmap overlay payload');
  const value = input as Record<string, unknown>;
  if (
    !Array.isArray(value.measures) ||
    !value.measures.length ||
    value.measures.length > 32 ||
    !Array.isArray(value.points) ||
    value.points.length > 10000
  )
    throw new Error('Invalid heatmap overlay payload');
  const measures = value.measures.map(measure => {
    if (
      !measure ||
      typeof measure !== 'object' ||
      Array.isArray(measure) ||
      typeof (measure as Record<string, unknown>).id !== 'string' ||
      !(measure as Record<string, unknown>).id ||
      !['number', 'percent'].includes(String((measure as Record<string, unknown>).format))
    )
      throw new Error('Invalid heatmap overlay measure');
    return {
      id: (measure as Record<string, unknown>).id as string,
      format: (measure as Record<string, unknown>).format as 'number' | 'percent',
    };
  });
  const points = value.points.map(point => {
    if (
      !point ||
      typeof point !== 'object' ||
      Array.isArray(point) ||
      typeof (point as Record<string, unknown>).spm !== 'string' ||
      !(point as Record<string, unknown>).spm ||
      !(point as Record<string, unknown>).measures ||
      typeof (point as Record<string, unknown>).measures !== 'object' ||
      Array.isArray((point as Record<string, unknown>).measures)
    )
      throw new Error('Invalid heatmap overlay point');
    const raw = point as Record<string, unknown>;
    const rawMeasures = raw.measures as Record<string, unknown>;
    const measureEntries = Object.entries(rawMeasures);
    if (measureEntries.length > 32) {
      throw new Error('Invalid heatmap overlay point');
    }
    const cleanMeasures: Record<string, number> = {};
    for (const [key, val] of measureEntries) {
      if (
        !key ||
        key.length > 64 ||
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype' ||
        typeof val !== 'number' ||
        !Number.isFinite(val)
      ) {
        throw new Error('Invalid heatmap overlay point');
      }
      cleanMeasures[key] = val;
    }
    return {
      spm: raw.spm as string,
      spmName: typeof raw.spmName === 'string' ? raw.spmName : null,
      measures: cleanMeasures,
    };
  });
  return { measures, points };
}

export async function renderPageHeatmapOverlay(
  instanceId: string,
  tabId: number,
  payload: unknown,
  setting?: string,
): Promise<{ delivered: number }> {
  const validated = validateHeatmapPayload(payload);
  if (setting && !(await isExternalServiceEnabled(setting))) {
    throw new Error('Overlay service is disabled');
  }
  await ensureFrameVisualRuntime(tabId);
  const delivered = await sendTabMessageToFramesSafe(tabId, {
    action: 'renderHeatmap',
    payload: validated,
  });
  if (delivered.length === 0) throw new Error('No reachable content-script frame');
  activeOverlays.set(instanceId, { tabId, setting });
  return { delivered: delivered.length };
}

export async function clearPageOverlayForTab(tabId: number, instanceId?: string): Promise<void> {
  if (instanceId) {
    const owner = activeOverlays.get(instanceId);
    if (!owner || owner.tabId !== tabId) return;
    activeOverlays.delete(instanceId);
  } else {
    for (const [id, owner] of activeOverlays.entries()) {
      if (owner.tabId === tabId) activeOverlays.delete(id);
    }
  }
  await sendTabMessageToFramesSafe(tabId, { action: 'stopHeatmap' }).catch(() => []);
}

export async function clearPageOverlayForInstance(instanceId: string): Promise<void> {
  const owner = activeOverlays.get(instanceId);
  if (!owner) return;
  activeOverlays.delete(instanceId);
  await sendTabMessageToFramesSafe(owner.tabId, { action: 'stopHeatmap' }).catch(() => []);
}

export async function reconcilePageOverlays(): Promise<void> {
  if (!activeOverlays.size) return;
  await Promise.all(
    [...activeOverlays.entries()].map(async ([instanceId, owner]) => {
      if (owner.setting && !(await isExternalServiceEnabled(owner.setting))) {
        await clearPageOverlayForInstance(instanceId);
      }
    }),
  );
}
