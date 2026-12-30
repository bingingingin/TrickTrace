import {initialDecision, lineCache, releaseWorkers} from './lead-pool';
import type {DealModel} from './deal-model';
import { twoHandPosition } from '../core/two-hand';
import type { Position, Constraint } from '../core/types';
import type { TwoHandLineResult } from './two-hand-line';

const active = new Set<(message: string) => void>();

export function cancelTwoHandLine(message: string) {
  for (const cancel of active) cancel(message);
}

export async function computeTwoHandLine(
  args: unknown[], progress: ((n: number) => void) | undefined, timeout: number,
): Promise<TwoHandLineResult> {
  // Strip the stored defense before the browser ever serializes the message.
  const p = twoHandPosition(args[0] as Position);
  const [,n,seed,cs,objective,model] = args as [Position,number,number,Constraint[],string,DealModel?];
  const key = JSON.stringify([p,n,seed,cs,objective,model]);
  const cached = lineCache.get(key);
  if (cached) return structuredClone(cached);
  const first = initialDecision(p,n,seed,cs,objective,model);
  // The route owns a nested worker pool. Do not retain a second idle pool.
  releaseWorkers();
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const limit = Math.min(memory <= 2 ? 2 : memory <= 4 ? 4 : 8,
    Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./two-line.worker.ts', import.meta.url), { type: 'module' });
    // Terminating this dedicated worker also stops the nested DDS workers it owns.
    const cleanup = () => {
      clearTimeout(timer);
      active.delete(cancel);
      worker.terminate();
    };
    const cancel = (message: string) => {
      if (!active.has(cancel)) return;
      cleanup();
      reject(Error(message));
    };
    const timer = setTimeout(() => cancel('计算超时，可重试或缩小分析范围'), timeout);
    active.add(cancel);
    worker.onerror = e => cancel(e.message || '求解器加载失败');
    worker.onmessage = ({ data }) => {
      if (!active.has(cancel)) return;
      if (data.error) return cancel(data.error);
      if (data.progress !== undefined) return progress?.(data.progress);
      cleanup();
      if (data.result?.decisions?.length) {
        lineCache.set(key,structuredClone(data.result));
        if (lineCache.size > 4) lineCache.delete(lineCache.keys().next().value!);
      }
      resolve(data.result);
    };
    try {
      worker.postMessage({ args: [p,n,seed,cs,objective], model, first, limit });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
