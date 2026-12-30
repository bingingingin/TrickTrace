import { beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSolver, type Solver } from '../src/engine/dds';
import { sampleDeals } from '../src/engine/sampling';
import { generateTwoHandLine } from '../src/engine/two-hand-line';
import { twoHandDeals } from '../src/engine/two-hand-deals';
import { demoBoard } from '../src/core/demo';
import { boardFromHands, legalCards, play, side, turn, validate } from '../src/core/cards';
import { twoHandPosition } from '../src/core/two-hand';

let solver: Solver;
beforeAll(async () => {
  const { default: create } = await import(/* @vite-ignore */ new URL('../public/dds/dds.mjs', import.meta.url).href);
  solver = createSolver(await create({ wasmBinary: readFileSync('public/dds/dds.wasm') }));
});

function replay(count: number, index = 0) {
  let p = demoBoard().position;
  for (let i = 0; i < count; i++) p = play(p, legalCards(p).at(index)!);
  return p;
}

it('revalues every legal play using the public prefix, even after the old sample set would have collapsed', () => {
  const source = replay(1), before = structuredClone(source);
  const result = generateTwoHandLine(solver, source, 16, 42, [], 'contract');
  expect(result.tricks).toHaveLength(13);
  expect(result.tricks[0].cards[0]).toEqual(source.current[0]);
  const plays = result.tricks.flatMap(t => t.cards);
  expect(new Set(plays.map(c => c.card)).size).toBe(52);
  expect(result.decisions).toHaveLength(26);
  let p = twoHandPosition(source), decisions = 0, sampled = 0;
  for (const { seat, card } of plays.slice(1)) {
    expect(seat).toBe(turn(p));
    if (side(seat) === side(p.contract.declarer)) {
      const d = result.decisions[decisions++];
      expect(d.seat).toBe(seat);
      expect(d.card).toBe(card);
      expect(d.moves[0]).toMatchObject({ card, expected: d.expected, success: d.success });
      expect(d.moves.map(m => m.card).sort()).toEqual(legalCards(p).sort());
      if (!d.exhaustive) {
        sampled++;
        expect(d.samples).toBe(16);
        // Independent draws from the actual publicly displayed cards. Include
        // every draw in this check even when the engine solved duplicates once.
        const evaluations = sampleDeals(p, 16, 42, []).samples.map(q => solver.solvePosition(q));
        for (const move of d.moves) {
          const scores = evaluations.map(e => e.moves.find(m => m.card === move.card)!.tricks);
          expect(move.expected).toBe(scores.reduce((a, b) => a + b) / 16);
          expect(move.success).toBe(scores.filter(t => t >= 12).length / 16);
          expect(move.interval[1]).toBeGreaterThan(move.interval[0]);
        }
      } else {
        for (const m of d.moves) expect(m.interval).toEqual([m.success, m.success]);
      }
    }
    p = play(p, card, true);
  }
  expect(sampled).toBeGreaterThan(6);
  expect(result.declarerTricks).toBe(p.won[0]);
  expect(source).toEqual(before);

  const unreadable = structuredClone(source);
  for (const seat of ['E', 'W']) {
    Object.defineProperty(unreadable.hands, seat, { get() { throw Error('read a hidden hand'); } });
  }
  expect(generateTwoHandLine(solver, unreadable, 16, 42, [], 'contract')).toEqual(result);
  expect(generateTwoHandLine(solver, twoHandPosition(source), 16, 42, [], 'contract')).toEqual(result);
}, 120000);

it('counts all 126 remaining deals in a partial trick, with exact success and whole-board trick totals', () => {
  const source = replay(34, -1);
  source.contract.level = 4;
  expect(source.won).toEqual([6, 2]);
  const result = generateTwoHandLine(solver, source, 16, 42, [], 'contract');
  expect(result.startTrick).toBe(9);
  expect(result.tricks).toHaveLength(5);
  expect(result.tricks[0].cards.slice(0, 2)).toEqual(source.current);
  // Independent bit-mask enumeration of C(9,5) splits through DDS: HK always
  // makes ten; HJ makes ten in 111 splits and nine in the remaining 15.
  expect(result.decisions[0]).toMatchObject({
    samples: 126, exhaustive: true, card: 'HK', expected: 10, success: 1,
    moves: [
      { card: 'HK', success: 1, expected: 10, interval: [1, 1] },
      { card: 'HJ', success: 111 / 126, expected: 1245 / 126, interval: [111 / 126, 111 / 126] },
    ],
  });
  const other = generateTwoHandLine(solver, source, 64, 99, [], 'tricks');
  expect(other.decisions[0]).toEqual(result.decisions[0]);
});

it('applies current-trick voids and original-hand constraints during enumeration', () => {
  const p = twoHandPosition(replay(38));
  expect(p.current.map(c => c.card)).toEqual(['D2', 'CJ']);
  // West discarded on a diamond. Three of five unseen clubs must be there.
  const all = twoHandDeals(p, 16, 42, []);
  expect(all).toMatchObject({ exhaustive: true, attempts: 35 });
  expect(all.samples).toHaveLength(10);
  const filtered = twoHandDeals(p, 16, 42, [
    { seat: 'W', minHcp: 8, maxHcp: 8, expression: 's KJ, d K, c J8', lengths: { S: [4, 4] } },
    { seat: 'E', partnershipHcp: [11, 11] },
  ]);
  expect(filtered.samples).toHaveLength(6);
  expect(new Set(filtered.samples.map(q => q.hands.W!.join(' '))).size).toBe(6);
  for (const q of filtered.samples) {
    expect(validate(q)).toEqual([]);
    expect(q.hands.W).toContain('C8');
    expect(q.hands.W!.every(c => c[0] === 'C')).toBe(true);
  }
  expect(() => twoHandDeals(p, 16, 42, [{ seat: 'W', expression: 'no c J' }])).toThrow();
});

it('discards incomplete enumeration and keeps the seeded sample intact', () => {
  const p = twoHandPosition(replay(29));
  expect(twoHandDeals(p, 16, 42, [])).toEqual({ ...sampleDeals(p, 16, 42, []), exhaustive: false });
  expect(() => twoHandDeals(p, 16, 42.5, [])).toThrow('随机种子必须是整数');
});

it('skips DDS when the last trick is forced, without counting the 2 possible deals as 128 draws', () => {
  const source = replay(48);
  const noSolve = { ...solver, solvePosition: () => { throw Error('unnecessary DDS call'); } };
  const result = generateTwoHandLine(noSolve, source, 128, 42, [], 'contract');
  expect(result.startTrick).toBe(13);
  expect(result.declarerTricks).toBe(4);
  expect(result.decisions.map(d => [d.samples, d.expected, d.exhaustive])).toEqual([[2, 4, true], [1, 4, true]]);
  expect(() => generateTwoHandLine(noSolve, replay(52), 128, 42, [], 'contract')).toThrow('已结束');
});

it('solves repeated draws only once per decision, preserving their statistical weight', () => {
  const p = boardFromHands(['-.AKQJT98765432.-.-', '-.-.-.AKQJT98765432',
    '-.-.AKQJT98765432.-', 'AKQJT98765432.-.-.-']).position;
  let firstCalls = 0;
  const counted = { ...solver, solvePosition(q: typeof p) {
    if (!q.history.length && q.current.length === 1) firstCalls++;
    return solver.solvePosition(q);
  } };
  const result = generateTwoHandLine(counted, play(p, 'SA'), 16, 42,
    [{ seat: 'E', lengths: { C: [13, 13] } }], 'tricks');
  expect(result.decisions[0]).toMatchObject({ samples: 16, exhaustive: false, expected: 0 });
  expect(firstCalls).toBe(1);
});
