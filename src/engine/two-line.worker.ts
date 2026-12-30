import { legalCards } from '../core/cards';
import type { Constraint, Position } from '../core/types';
import { createSolver, type DDSModule } from './dds';
import { solveLeadBatch, type LeadBatch } from './lead-batch';
import { twoHandSteps } from './two-hand-line';

type Request = { args: [Position, number, number, Constraint[], 'contract' | 'tricks']; limit: number };

function solveChunk(worker: Worker, positions: Position[], id: number) {
  return new Promise<LeadBatch>((resolve, reject) => {
    worker.onerror = e => reject(Error(e.message || '求解器加载失败'));
    worker.onmessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.error) reject(Error(data.error));
      else resolve(data.result);
    };
    worker.postMessage({ id, method: 'leadBatch', args: [positions, 'exact', true] });
  });
}

self.onmessage = async ({ data: { args, limit } }: MessageEvent<Request>) => {
  const helpers: Worker[] = [];
  let id = 0;
  try {
    const url = new URL('/dds/dds.mjs', self.location.origin).href;
    const { default: create } = await import(/* @vite-ignore */ url);
    const solver = createSolver(await create({ locateFile: (p: string) => '/dds/' + p }) as DDSModule);
    const steps = twoHandSteps(solver, ...args, progress => self.postMessage({ progress }));
    let step = steps.next();
    while (!step.done) {
      const positions = step.value;
      const n = typeof Worker === 'undefined' ? 1 : Math.min(limit, Math.ceil(positions.length / 8));
      // Keep these DDS instances across decisions. Start the helpers first,
      // then solve the first chunk and all defensive plays on this worker.
      while (helpers.length < n - 1) {
        helpers.push(new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' }));
      }
      const offset = (i: number) => Math.floor(i * positions.length / n);
      const requests = helpers.slice(0, n - 1).map((worker, i) =>
        solveChunk(worker, positions.slice(offset(i + 1), offset(i + 2)), ++id));
      const first = solveLeadBatch(solver, positions.slice(0, offset(1)), 'exact', true);
      const batches = [first, ...await Promise.all(requests)];
      const cards = legalCards(positions[0]);
      const totals = new Uint8Array(positions.length * cards.length);
      batches.forEach((batch, i) => {
        if (batch.cards.join() !== cards.join() ||
            batch.totals?.length !== (offset(i + 1) - offset(i)) * cards.length) {
          throw Error('DDS 未返回精确墩数');
        }
        totals.set(batch.totals, offset(i) * cards.length);
      });
      step = steps.next(totals);
    }
    self.postMessage({ result: step.value });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  } finally {
    for (const worker of helpers) worker.terminate();
  }
};
