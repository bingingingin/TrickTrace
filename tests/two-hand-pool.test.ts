import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { play } from '../src/core/cards';
import { demoBoard } from '../src/core/demo';
import { cancelTwoHandLine, computeTwoHandLine } from '../src/engine/two-hand-pool';

class Coordinator {
  static latest: Coordinator | undefined;
  request!: { args: unknown[]; limit: number };
  onmessage!: (event: { data: object }) => void;
  terminate = vi.fn();
  constructor() { Coordinator.latest = this; }
  postMessage(message: typeof this.request) { this.request = structuredClone(message); }
}

const source = play(demoBoard().position, 'SK');
const args = [source, 128, 42, [], 'contract'];

beforeEach(() => {
  Coordinator.latest = undefined;
  vi.stubGlobal('Worker', Coordinator);
  vi.stubGlobal('navigator', { hardwareConcurrency: 16, deviceMemory: 2 });
});
afterEach(() => {
  cancelTwoHandLine('test cleanup');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('hides both defenders before posting, caps parallelism and ignores late progress after cancellation', async () => {
  const progress = vi.fn();
  const unreadable = structuredClone(source);
  for (const seat of ['E', 'W']) {
    Object.defineProperty(unreadable.hands, seat, { get() { throw Error('read a hidden hand'); } });
  }
  const result = computeTwoHandLine([unreadable, ...args.slice(1)], progress, 10000);
  const worker = Coordinator.latest!;
  expect(worker.request.limit).toBe(2);
  expect(worker.request.args[0]).toMatchObject({ hands: { E: null, W: null }, current: source.current });
  worker.onmessage({ data: { progress: 1 } });
  cancelTwoHandLine('cancelled');
  worker.onmessage({ data: { progress: 2 } });
  worker.onmessage({ data: { result: {} } });
  await expect(result).rejects.toThrow('cancelled');
  expect(progress).toHaveBeenCalledExactlyOnceWith(1);
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('terminates the route on timeout and can immediately start another', async () => {
  vi.useFakeTimers();
  const result = computeTwoHandLine(args, undefined, 50);
  const expired = Coordinator.latest!;
  vi.advanceTimersByTime(50);
  await expect(result).rejects.toThrow('计算超时');
  expect(expired.terminate).toHaveBeenCalledOnce();
  const next = computeTwoHandLine(args, undefined, 50);
  expect(Coordinator.latest).not.toBe(expired);
  Coordinator.latest!.onmessage({ data: { result: { samples: 128 } } });
  await expect(next).resolves.toEqual({ samples: 128 });
  expect(Coordinator.latest!.terminate).toHaveBeenCalledOnce();
});

it('rejects a defense turn before starting a worker', async () => {
  await expect(computeTwoHandLine([play(source, 'SA'), ...args.slice(1)], undefined, 50)).rejects.toThrow('防守方');
  expect(Coordinator.latest).toBeUndefined();
});
