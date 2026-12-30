import type {DealModel} from './deal-model';
import { legalCards } from '../core/cards';
import type { Constraint, Position } from '../core/types';
import { createSolver, type DDSModule } from './dds';
import { solveLeadBatch, type LeadBatch } from './lead-batch';
import { twoHandSteps } from './two-hand-line';

type Request = { args: [Position, number, number, Constraint[], 'contract' | 'tricks']; limit: number; model?: DealModel; first?: Parameters<typeof twoHandSteps>[8] };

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

self.onmessage = async ({ data: { args, limit, model, first } }: MessageEvent<Request>) => {
  const helpers: Worker[] = [];
  let id = 0;
  try {
    const url = new URL('/dds/dds.mjs', self.location.origin).href;
    const { default: create } = await import(/* @vite-ignore */ url);
    const solver = createSolver(await create({ locateFile: (p: string) => '/dds/' + p }) as DDSModule);
    const steps = twoHandSteps(solver, ...args, progress => self.postMessage({ progress }), model, first);
    let step = steps.next();
    while (!step.done) {
      const positions = step.value;
      const n = typeof Worker === 'undefined' ? 1 : Math.min(limit, Math.ceil(positions.length / (positions[0].history.length >= 7 ? 16 : 4)));
      // Keep these DDS instances across decisions. Start the helpers first,
      // then solve the first chunk and all defensive plays on this worker.
      while (helpers.length < n - 1) {
        helpers.push(new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' }));
      }
      const cards = legalCards(positions[0]);
      const totals = new Uint8Array(positions.length * cards.length);
      const put = (offset: number, size: number, batch: LeadBatch) => {
        if (batch.cards.join() !== cards.join() || batch.totals?.length !== size * cards.length) {
          throw Error('DDS 未返回精确墩数');
        }
        totals.set(batch.totals, offset * cards.length);
      };
      // Early positions vary widely in search cost. Keep a short shared queue
      // for helpers, with fixed output offsets independent of completion order.
      const dynamic = n > 1 && positions[0].history.length < 6;
      const local = dynamic ? Math.max(1,Math.floor(positions.length / (2*n))) : Math.ceil(positions.length/n);
      let cursor = local;
      const requests = helpers.slice(0, n - 1).map(async worker => {
        while (cursor < positions.length) {
          const start = cursor;
          const size = dynamic ? Math.ceil((positions.length - start) / (2*(n-1))) : local;
          cursor = Math.min(positions.length, start + size);
          const chunk = positions.slice(start, cursor);
          put(start, chunk.length, await solveChunk(worker, chunk, ++id));
        }
      });
      put(0, local, solveLeadBatch(solver, positions.slice(0,local), 'exact', true));
      await Promise.all(requests);
      step = steps.next(totals);
    }
    self.postMessage({ result: step.value });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  } finally {
    for (const worker of helpers) worker.terminate();
  }
};
