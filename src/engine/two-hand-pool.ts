import { twoHandPosition } from '../core/two-hand';
import type { Position } from '../core/types';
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
      resolve(data.result);
    };
    try {
      worker.postMessage({ args: [p, ...args.slice(1)], limit });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
