// Run from the repo root with npx --no-install vite-node scripts/benchmark_sampling.ts.
// Time sampling only, including setup and copies. DDS and hashing stay outside.
import { createHash } from 'node:crypto';
import { boardFromHands, play } from '../src/core/cards';
import type { Constraint, Position } from '../src/core/types';
import { sampleDeals } from '../src/engine/sampling';

const lead = boardFromHands(['?', '?', '?', 'KJ42.874.K4.J862']).position;
let partial = boardFromHands(['AT5.KJ53.96.KQ43', '?', 'Q9.AT92.AQ82.AT9', '?']).position;
for (const card of ['SK', 'SA', 'S3', 'SQ', 'HK', 'HQ'] as const) {
  partial = play(partial, card, true);
}

interface Scenario {
  name: string;
  position: Position;
  constraints: Constraint[];
  amount: number;
  impossible?: boolean;
}

const scenarios: Scenario[] = [
  { name: 'lead-random', position: lead, amount: 5000, constraints: [] },
  {
    name: 'lead-1nt', position: lead, amount: 1000,
    constraints: [{ seat: 'S', minHcp: 15, maxHcp: 17, expression: 'balanced' }],
  },
  {
    name: 'lead-lengths', position: lead, amount: 1000,
    constraints: [
      { seat: 'S', minHcp: 12, maxHcp: 19, lengths: { S: [5, 6] }, partnershipHcp: [23, 30] },
      { seat: 'W', expression: 's KJ', partnershipHcp: [14, 17] },
    ],
  },
  {
    name: 'mid-trick', position: partial, amount: 1000,
    constraints: [
      { seat: 'N', expression: 's A, h K' },
      { seat: 'E', minHcp: 2, maxHcp: 5, lengths: { S: [3, 5] }, expression: 'h Q' },
      { seat: 'W', minHcp: 6, expression: 's K' },
    ],
  },
  {
    name: 'known-conflict', position: lead, amount: 64, impossible: true,
    constraints: [{ seat: 'W', minHcp: 15, maxHcp: 17 }],
  },
];

const seed = 20260905;
const repeats = 5;
console.log(JSON.stringify({ node: process.version, seed, repeats }));
for (const { name, position, amount, constraints, impossible } of scenarios) {
  const timings: number[] = [];
  let digest = '';
  let attempts: number | undefined;
  for (let round = 0; round <= repeats; round++) {
    const start = performance.now();
    let result;
    try {
      result = sampleDeals(position, amount, seed, constraints, undefined, 1);
    } catch (error) {
      if (!impossible || !(error instanceof Error) || !/符合条件|已知手牌与约束冲突/.test(error.message)) throw error;
    }
    const elapsed = performance.now() - start;
    if (impossible ? result : result?.samples.length !== amount) throw Error(name + ' unexpected result');
    const sha = result ? createHash('sha256').update(JSON.stringify(result)).digest('hex') : 'rejected';
    if (round > 0) {
      if (digest !== sha) throw Error(name + ' inconsistent seed replay');
      timings.push(elapsed);
    }
    digest = sha;
    attempts = result?.attempts;
  }
  const medianMs = [...timings].sort((a, b) => a - b)[Math.floor(repeats / 2)];
  console.log(JSON.stringify({ name, amount, attempts, digest, medianMs, timings }));
}
