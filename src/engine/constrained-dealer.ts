import { SUITS, type Card, type Seat, type Constraint } from '../core/types';
import { suit } from '../core/cards';

type Allocation = { counts: number[]; weight: number };
type State = { total: number; branches: { counts: number[]; mass: number; next: State }[] };

const factorial = [1];
for (let i = 1; i <= 13; i++) factorial[i] = factorial[i - 1] * i;

// Count labelled-card assignments, not shapes. Enumerate the splits of each
// suit just once, in seat order, so fixed seeds keep the original draw order.
function allocations(size: number, bounds: [number, number][]): Allocation[] {
  const splits: Allocation[] = [];
  const counts: number[] = [];
  function walk(i: number, left: number, denominator: number) {
    if (i === bounds.length) {
      if (!left) splits.push({ counts: [...counts], weight: factorial[size] / denominator });
      return;
    }
    const [lo, hi] = bounds[i];
    for (let n = i === bounds.length - 1 ? Math.max(left, lo) : lo; n <= Math.min(hi, left); n++) {
      counts[i] = n;
      walk(i + 1, left - n, denominator * factorial[n]);
    }
  }
  walk(0, size, 1);
  return splits;
}

export function constrainedDealer(
  pool: Card[], seats: Seat[], sizes: number[], constraints: Constraint[],
  played: Record<Seat, Card[]>, voids: Record<Seat, Set<string>>, rng: () => number,
) {
  const groups = SUITS.map(s => pool.filter(card => suit(card) === s));
  const splits = SUITS.map((s, k) => {
    const bounds = seats.map((seat, i): [number, number] => {
      const used = played[seat].filter(card => suit(card) === s).length;
      let lo = 0, hi = voids[seat].has(s) ? 0 : sizes[i];
      for (const c of constraints) {
        const range = c.seat === seat && c.lengths?.[s];
        if (!range) continue;
        lo = Math.max(lo, range[0] - used);
        hi = Math.min(hi, range[1] - used);
      }
      return [lo, hi];
    });
    return allocations(groups[k].length, bounds);
  });

  // Store viable transitions alongside their completion counts. Drawing a deal
  // then follows four references, without recomputing any remaining capacities.
  const memo = SUITS.map(() => new Map<string, State>());
  const complete: State = { total: 1, branches: [] };
  const impossible: State = { total: 0, branches: [] };
  function compile(k: number, remaining: number[]): State {
    if (k === groups.length) return remaining.every(n => n === 0) ? complete : impossible;
    const key = remaining.join(',');
    const cached = memo[k].get(key);
    if (cached) return cached;
    const state: State = { total: 0, branches: [] };
    for (const { counts, weight } of splits[k]) {
      if (counts.some((n, i) => n > remaining[i])) continue;
      const next = compile(k + 1, remaining.map((n, i) => n - counts[i]));
      if (!next.total) continue;
      const mass = weight * next.total;
      state.total += mass;
      state.branches.push({ counts, mass, next });
    }
    memo[k].set(key, state);
    return state;
  }
  const root = compile(0, sizes);
  if (!root.total) throw Error('花色长度、缺门与剩余牌数的约束互相冲突');

  return () => {
    const hands = seats.map(() => [] as Card[]);
    let state = root;
    for (const group of groups) {
      // Keep one RNG call even when the suit has a single possible split.
      let draw = rng() * state.total;
      let chosen = state.branches[state.branches.length - 1];
      for (const branch of state.branches) {
        draw -= branch.mass;
        if (draw < 0) {
          chosen = branch;
          break;
        }
      }
      const cards = [...group];
      for (let i = cards.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
      }
      let offset = 0;
      for (let i = 0; i < hands.length; i++) {
        const end = offset + chosen.counts[i];
        while (offset < end) hands[i].push(cards[offset++]);
      }
      state = chosen.next;
    }
    return hands;
  };
}
