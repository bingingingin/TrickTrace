import {dealLikelihood, type DealModel} from './deal-model';
import { next, rank, suit } from '../core/cards';
import type { Card, Constraint, Position } from '../core/types';
import { randomSource, prepareDealFilter, sampleDeals } from './sampling';

export interface TwoHandDeals {
  samples: Position[];
  attempts: number;
  exhaustive: boolean;
}

// At most C(16, 8) = 12,870 candidate splits. Limit the number passed to DDS
// separately: a late position with tight constraints can have very few of them.
const maxPool = 16;
const minExactBudget = 128;

/** Input is the public position returned by twoHandPosition, never the stored deal. */
export function twoHandDeals(
  p: Position, amount: number, seed: number, constraints: Constraint[], model?: DealModel,
): TwoHandDeals {
  if (!Number.isInteger(amount) || amount < 16 || amount > 2000) {
    throw Error('样本数需在 16–2000 之间');
  }
  if (!Number.isSafeInteger(seed)) throw Error('随机种子必须是整数');
  const declarer = p.contract.declarer;
  if (p.hands[next(declarer)] !== null || p.hands[next(declarer, 3)] !== null) {
    throw Error('两家牌分析需要隐藏两家防守牌');
  }

  // No trick before the fifth can leave just 16 unseen cards. Avoid compiling
  // the same constraints twice on the common opening / early-play path.
  if (p.history.length >= 4) {
    const filter = prepareDealFilter(p, constraints);
    const { pool, sizes } = filter;
    if (pool.length <= maxPool) {
      const limit = Math.max(minExactBudget, amount);
      const samples: Position[] = [];
      const split: [Card[], Card[]] = [[], []];
      let attempts = 0;
      // Assign each labelled card once. A split is one equally likely deal,
      // regardless of the order in which either defender's cards could be held.
      function visit(i: number): boolean {
        if (i === pool.length) {
          attempts++;
          if (!filter.accepts(split)) return true;
          if (samples.length === limit) return false;
          samples.push(filter.position([[...split[0]], [...split[1]]]));
          return true;
        }
        for (let j = 0; j < 2; j++) {
          if (split[j].length === sizes[j]) continue;
          split[j].push(pool[i]);
          if (!visit(i + 1)) return false;
          split[j].pop();
        }
        return true;
      }
      if (visit(0)) {
        if (!samples.length) throw Error('没有找到符合条件的分布，请检查大牌点、牌型、缺门与历史记录的约束');
        return { samples, attempts, exhaustive: true };
      }
    }
  }
  if (model && !constraints.length) return stratifiedDeals(p, amount, seed, model);
  // Never mix a lexicographic enumeration prefix into the uniform random sample.
  return { ...sampleDeals(p, amount, seed, constraints, undefined, 2, undefined, model && dealLikelihood(p, model, seed)), exhaustive: false };
}

// Order the proposals by which defender holds each outstanding high card.
// A random draw from each equal-mass stratum preserves the expected frequency
// of a holding while reducing overrepresentation of one side of a finesse.
// Manual restrictions use the bounded rejection path above to avoid repeatedly
// paying the cost of a rare filter just to build a larger proposal pool.
function stratifiedDeals(p: Position, amount: number, seed: number, model: DealModel): TwoHandDeals {
  const {weight, width} = dealLikelihood(p, model, seed);
  const draws = sampleDeals(p, amount * width, seed, []);
  const left = next(p.contract.declarer);
  const priority = (c: Card) => rank(c) + (suit(c) === p.contract.strain ? 2 : 0);
  const hands = draws.samples[0].hands;
  const pool = [...hands[left]!, ...hands[next(left,2)]!];
  pool.sort((a,b) => priority(b)-priority(a) || a.localeCompare(b));
  // There are at most 25 unseen cards following the public opening lead.
  const keys = new Map(pool.map((c,i) => [c, 2 ** (pool.length - i)]));
  const rows = draws.samples.map(q => ({
    q, w: weight(q), key: q.hands[left]!.reduce((sum,c) => sum + keys.get(c)!,0),
  }));
  rows.sort((a,b) => a.key - b.key);
  const mass = rows.reduce((sum,r) => sum + r.w, 0);
  const random = randomSource(seed ^ 0x379bf1);
  let i = 0, cumulative = rows[0].w;
  const samples: Position[] = [];
  for (let j = 0; j < amount; j++) {
    const threshold = (j + random()) * mass / amount;
    while (i + 1 < rows.length && cumulative <= threshold) cumulative += rows[++i].w;
    samples.push(rows[i].q);
  }
  return {samples, attempts: draws.attempts, exhaustive: false};
}
