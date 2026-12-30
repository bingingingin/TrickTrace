import type {DealModel} from './deal-model';
import type {TwoHandLineResult} from './two-hand-line';
import type {Position, Constraint} from '../core/types';
import {twoHandPosition} from '../core/two-hand';
import {openingLeadPosition, validateOpeningLead} from './sampling';
import {validateConstraints} from './lead-constraints';
import type {LeadBatch} from './lead-batch';
import type {AuctionPrior} from './auction-prior';
import {type LeadResult, type LeadMode, mergeLeadBatches, leadEvidence} from './lead-results';
import {checkpoints} from './statistics';

export * from './lead-results';
export type {LeadBatch} from './lead-batch';
export type SimulationOptions = {adaptive?: boolean; prior?: AuctionPrior; model?: DealModel; preview?: (result: LeadResult) => void};

type Draws = {samples: Position[]; attempts: number; count: number; exhaustive: boolean};
type Saved = {data: LeadBatch; attempts: number; requested: number; exhaustive: boolean};
const cache = new Map<string, Saved>();
const active = new Set<(message:string) => void>();
export function cancelLeadPool(message: string) { for (const cancel of [...active]) cancel(message); }
export const lineCache = new Map<string, TwoHandLineResult>();
const idle: Worker[] = [];
let expiry: ReturnType<typeof setTimeout> | undefined;
export function releaseWorkers() {
  clearTimeout(expiry);
  for (const worker of idle.splice(0)) worker.terminate();
}
export function clearSimulationCache() { cache.clear(); lineCache.clear(); releaseWorkers(); }

function park(worker: Worker) {
  worker.onmessage = null;
  worker.onerror = null;
  if (idle.length >= 8) return worker.terminate();
  idle.push(worker);
  clearTimeout(expiry);
  expiry = setTimeout(releaseWorkers, 15_000);
}

function simulationKey(p: Position, budget: number | 'lead', seed: number, cs: Constraint[], opts: SimulationOptions) {
  return JSON.stringify([budget,p,seed,cs,opts.prior,opts.model]);
}

// Reconstruct the initial decision from raw exact totals, even if the
// objective changed. Subsequent plays always use the route's own public state.
export function initialDecision(p: Position, n: number, seed: number, cs: Constraint[], objective: string, model?: DealModel) {
  const saved = cache.get(simulationKey(p,n,seed,cs,{model})+'exact');
  if (!saved) return;
  const r = mergeLeadBatches([saved.data],saved.attempts,seed,'exact',objective,true,saved.exhaustive);
  return {samples:r.samples, exhaustive:r.exhaustive, moves:r.moves.map(m => ({...m,expected:m.expected!}))};
}

function remember(key: string, saved: Saved) {
  if ((cache.get(key)?.data.masks.length ?? 0) > saved.data.masks.length) return;
  cache.delete(key);
  cache.set(key, saved);
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
}

function prefix(data: LeadBatch, n: number): LeadBatch {
  return {cards: data.cards, masks: data.masks.slice(0,n), totals: data.totals?.slice(0,n*data.cards.length)};
}

function solvePool(
  position: Position, amount: number, seed: number, constraints: Constraint[], objective: string,
  mode: LeadMode, options: SimulationOptions, declaring: boolean,
  progress: ((n:number)=>void) | undefined, timeout: number,
): Promise<LeadResult> {
  validateConstraints(constraints);
  if (!declaring) validateOpeningLead(position, amount);
  if (declaring && (!Number.isInteger(amount) || amount < 16 || amount > 2000)) throw Error('样本数需在 16–2000 之间');
  if (mode !== 'beat' && mode !== 'exact') throw Error('未知首攻求解模式');
  if (!Number.isSafeInteger(seed)) throw Error('随机种子必须是整数');
  // A small two-hand ending can switch to exact enumeration as the budget changes.
  const key = simulationKey(position,declaring ? amount : 'lead',seed,constraints,options);
  const cached = cache.get(key + mode);
  const exact = mode === 'beat' ? cache.get(key+'exact') : undefined;
  const saved = exact && exact.data.masks.length > (cached?.data.masks.length ?? 0) ? exact : cached;
  const adaptive = mode === 'beat' && !!options.adaptive;
  const stages = checkpoints(amount, adaptive);
  const start = performance.now();

  return new Promise((resolve, reject) => {
    const workers: Worker[] = [];
    let finished = false, seq = 0;
    const cleanup = (success = false) => {
      finished = true;
      clearTimeout(timer);
      active.delete(cancel);
      workers.forEach(w => success ? park(w) : w.terminate());
    };
    const cancel = (message:string) => { if (!finished) { cleanup(); reject(Error(message)); } };
    const timer = setTimeout(() => cancel('计算超时，可重试或缩小分析范围'), timeout);
    active.add(cancel);
    const create = () => {
      const worker = idle.pop() ?? new Worker(new URL('./solver.worker.ts',import.meta.url), {type:'module'});
      workers.push(worker);
      return worker;
    };
    const call = <T>(worker: Worker, method: string, args: unknown[]) =>
      new Promise<T>((yes,no) => {
        const id = ++seq;
        worker.onerror = e => no(Error(e.message || '首攻求解线程加载失败'));
        worker.onmessage = ({data}) => {
          if (data.id !== id || finished) return;
          if (data.error) no(Error(data.error));
          else yes(data.result);
        };
        worker.postMessage({id, method, args});
      });
    void (async () => {
      try {
        const available = saved?.data.masks.length ?? 0;
        const reuseOnly = saved && saved.requested === amount;
        // Load the solver while generating a new batch instead of serializing
        // module startup behind proposal selection. Do not load on cache hits.
        const memory = (navigator as Navigator & {deviceMemory?:number}).deviceMemory ?? 4;
        const limit = Math.min(memory <= 2 ? 2 : memory <= 4 ? 4 : 8, Math.max(1,(navigator.hardwareConcurrency || 2)-1));
        if (!reuseOnly && options.model && amount > available) {
          const count = Math.min(limit, Math.ceil((amount-available)/8));
          while (workers.length < count) create();
        }
        const draws: Draws = reuseOnly
          ? {samples: [], attempts: saved.attempts, count: saved.exhaustive ? available : Math.min(available, amount), exhaustive: saved.exhaustive}
          : await call<Draws>(workers[0] ?? create(), declaring ? 'twoDeals' : 'leadDeals',
              [position, amount, seed, constraints, options.prior, available, options.model]);
        const solveStart = performance.now();
        const {count, attempts, exhaustive} = draws;
        const reused = Math.min(available, count);
        const cards = saved?.data.cards ?? [];
        let data: LeadBatch | undefined;
        if (saved) {
          data = {cards, masks: new Uint16Array(count), totals: mode === 'exact' ? new Uint8Array(count*cards.length) : undefined};
          data.masks.set(saved.data.masks.subarray(0,reused));
          if (data.totals) data.totals.set(saved.data.totals!.subarray(0, reused * cards.length));
        }
        let cursor = reused, done = reused;
        // Preview the first 64 draws in seed order, never the 64 fastest.
        // There is no scheduling barrier or second DDS call. The provisional
        // ranking neither changes the stopping rule nor populates the cache.
        const preview = !declaring && count > 64 && reused < count ? options.preview : undefined;
        const previewSize = Math.max(reused,64);
        let prefixDone = reused, shown = false;
        const showPrefix = () => {
          if (!preview || shown || finished || !data || prefixDone < previewSize || done === count) return;
          shown = true;
          const partial = mergeLeadBatches([prefix(data,previewSize)],attempts,seed,mode,objective,
            false,false,stages.length,position.contract.strain);
          partial.workers = workers.length;
          partial.samplingMs = solveStart - start;
          partial.solveMs = performance.now() - solveStart;
          partial.reused = reused;
          preview(partial);
        };
        if (reused) progress?.(reused);
        showPrefix();
        for (const target of (exhaustive ? [count] : stages)) {
          const end = Math.min(count,target);
          const needed = Math.min(limit, Math.ceil((end - cursor)/(count <= 16 ? 8 : 4)));
          while (workers.length < needed) create();
          // Batches may arrive out of order. Never rank an incomplete prefix.
          await Promise.all(workers.map(async worker => {
            while (cursor < end && !finished) {
              const offset = cursor;
              const size = Math.min(12, Math.ceil((end-offset)/(2*workers.length)));
              cursor += size;
              const chunk = draws.samples.slice(offset-reused,offset-reused+size);
              const batch = await call<LeadBatch>(worker,'leadBatch',[chunk,mode,declaring]);
              if (!data) data = {cards: batch.cards, masks: new Uint16Array(count),
                totals: mode === 'exact' ? new Uint8Array(count * batch.cards.length) : undefined};
              if (batch.masks.length !== size || batch.cards.join() !== data.cards.join() ||
                (data.totals && batch.totals?.length !== size * data.cards.length)) throw Error('DDS 未返回精确墩数');
              data.masks.set(batch.masks,offset);
              if (data.totals) data.totals.set(batch.totals!,offset*data.cards.length);
              done += size;
              prefixDone += Math.max(0, Math.min(size, previewSize - offset));
              progress?.(done);
              showPrefix();
            }
          }));
          if (finished) return;
          if (!data || done < end) throw Error('没有可汇总的模拟结果');
          const rows = prefix(data,end);
          const result = mergeLeadBatches([rows],attempts,seed,mode,objective,declaring,exhaustive,stages.length,position.contract.strain);
          if (end < count && !leadEvidence(result,objective).confirmed) continue;
          result.early = end < count;
          result.workers = workers.length;
          result.samplingMs = solveStart - start;
          result.solveMs = performance.now() - solveStart;
          result.reused = Math.min(reused,end);
          // An early prefix is not a completed fixed-size request.
          if (end > reused) remember(key+mode,{data: rows,attempts,requested: result.early ? -1 : amount,exhaustive});
          cleanup(true);
          resolve(result);
          return;
        }
      } catch (e) { cancel(e instanceof Error ? e.message : String(e)); }
    })();
  });
}

export async function computeOpeningLead(args: unknown[], progress: ((n:number)=>void)|undefined, timeout: number) {
  const [source,n,seed,cs,objective,mode='beat',options={}] =
    args as [Position,number,number,Constraint[],string,LeadMode?,SimulationOptions?];
  return solvePool(openingLeadPosition(source),n,seed,cs,objective,mode,options,false,progress,timeout);
}

export async function computeTwoHand(args: unknown[], progress: ((n:number)=>void)|undefined, timeout:number) {
  const [source,n,seed,cs,objective,model] = args as [Position,number,number,Constraint[],string,DealModel?];
  return solvePool(twoHandPosition(source),n,seed,cs,objective,'exact',{model},true,progress,timeout);
}
