import { describe, expect, it } from 'vitest';
import { boardFromHands, play, validate } from '../src/core/cards';
import { demoBoard } from '../src/core/demo';
import type { Card, Constraint, Position } from '../src/core/types';
import { inferCCBA } from '../src/engine/ccba';
import { compileExpression } from '../src/engine/lead-constraints';
import { openingLeadPosition, prepareDealFilter, sampleDeals } from '../src/engine/sampling';

const seed = 20260905;
function opening() {
  const p = openingLeadPosition(demoBoard().position);
  p.contract.level = 3;
  return p;
}

function replay(north: string, south: string, sequence: string): Position {
  let p = boardFromHands([north, '?', south, '?']).position;
  for (const card of sequence.split(/\s+/)) p = play(p, card as Card, true);
  expect(validate(p, false)).toEqual([]);
  return p;
}

describe('public hands and auction constraints', () => {
  it('never reads a defender or dummy before hiding non-leader hands', () => {
    const p = demoBoard().position;
    for (const seat of ['N', 'E', 'S']) {
      Object.defineProperty(p.hands, seat, { get() { throw Error('hidden card read'); } });
    }
    const hidden = openingLeadPosition(p);
    expect(hidden.hands).toEqual({ N: null, E: null, S: null, W: p.hands.W });
    expect(hidden.hands.W).not.toBe(p.hands.W);
  });

  it('does not infer that passing 2D elects to play clubs', () => {
    const cs = inferCCBA('1NT 2C 2D P P P', 'N', 'None').constraints;
    expect(cs.find(c => c.seat === 'W')).toBeUndefined();
    const result = sampleDeals(opening(), 16, seed, cs, undefined, 1);
    expect(result.samples).toHaveLength(16);
    expect(result.attempts).toBe(196);
    for (const response of ['2D', '2H', '2S', '2NT', '3C']) {
      const auction = inferCCBA(`1NT 2C ${response} P`, 'E');
      expect(auction.error).toBeUndefined();
      expect(auction.constraints.find(c => c.seat === 'N')?.lengths?.C).toBeUndefined();
    }
  });

  it.each(['1NT 2C P P', '1NT 2C X P'])('retains the club promise for %s', text => {
    const cs = inferCCBA(text, 'N').constraints;
    expect(cs.find(c => c.seat === 'W')?.lengths?.C).toEqual([6,13]);
    expect(() => sampleDeals(opening(), 16, seed, cs, undefined, 1)).toThrow('已知手牌与约束冲突');
  });

  it('preserves unrelated proposal sequences and counts only accepted samples for progress', () => {
    const cs = inferCCBA('P P 1NT P 3NT P P P', 'N', 'None').constraints;
    const all = sampleDeals(opening(), 1000, seed, cs, undefined, 1);
    expect(all.attempts).toBe(8271);
    const progress: number[] = [];
    let calls = 0;
    const subset = sampleDeals(opening(), 3, seed, cs, n => progress.push(n), 1, () => ++calls % 2 === 0);
    expect(subset.samples).toEqual([all.samples[1], all.samples[3], all.samples[5]]);
    expect(progress).toEqual([1, 2, 3]);
  });
});

describe('necessary length inference', () => {
  it('fills the gambling 3NT request within 6772 attempts while retaining every honour predicate', () => {
    const cs = inferCCBA('3NT P P P', 'S', 'None').constraints;
    const before = structuredClone(cs);
    const result = sampleDeals(opening(), 1000, seed, cs, undefined, 1);
    expect(cs).toEqual(before);
    expect(result.attempts).toBe(6772);
    expect(result.samples).toHaveLength(1000);
    const valid = compileExpression(cs.find(c => c.seat === 'S')!.expression!);
    expect(result.samples.every(({ hands }) => {
      const south = hands.S!;
      return valid(south) && ['CA','CK','CQ'].every(card => south.includes(card as Card)) &&
        [7,8].includes(south.filter(c => c[0] === 'C').length);
    })).toBe(true);
  });

  it('uses the original holding for honours and lengths after a discard', () => {
    const p = replay('AT5.KJ53.96.KQ43', 'Q9.AT92.AQ82.AT9', 'SK SA S3 SQ HK C2');
    const cs: Constraint[] = [
      { seat: 'W', expression: '(no S K AND H 5+) OR (S K AND S 3-4)' },
      { seat: 'E', expression: '((S K OR H 1+) AND D 6+) OR (C 4-5 AND cards C2 DK 1+)' },
    ];
    const r = sampleDeals(p, 32, seed, cs);
    expect(r.attempts).toBe(32);
    const direct = sampleDeals(p, 32, seed, [
      { seat: 'W', lengths: { S: [3,4] } }, { seat: 'E', lengths: { C: [4,5] } },
    ]);
    expect(r).toEqual(direct);
    const filter = prepareDealFilter(p, cs);
    const { E, W } = r.samples[0].hands;
    expect(filter.accepts([E!, W!])).toBe(true);
    const heart = W!.find(c => c[0] === 'H');
    const spare = E!.find(c => c[0] === 'D');
    if (!heart || !spare) throw Error('Fixture needs a heart and a diamond to swap');
    expect(filter.accepts([E!.map(c => c === spare ? heart : c), W!.map(c => c === heart ? spare : c)])).toBe(false);
    expect(() => sampleDeals(p, 16, seed, [{ seat: 'E', expression: 'S K OR no C A2' }])).toThrow('没有找到');
  });

  it('matches the exhaustive support with overlapping branches and holes in the inferred range', () => {
    const p = replay('AKQ.AKQ.AKQ.AKQJ', '654.654.654.6543',
      'SJ SA ST S6 SK S9 S5 S8 SQ S7 S4 S3 HA HJ H6 HT HK H9 H5 H8 HQ H7 H4 H3 ' +
      'DA DJ D6 DT DK D9 D5 D8 CA CT C6 C9 CK C8 C5 C7');
    // E has played two diamonds. Of 20 partitions, nine put one more diamond
    // in E, one puts all three in E. Three of the nine hit both S and H arms.
    const impossible = ['S K', 'cards DJ SJ 2', 'no H J', 'H HCP 2+', 'aces 1+', 'controls 1+', 'keys D 1+', 'hcp 4+'];
    const expression = ['(D 3 AND S 4)', '(D 3 AND H 4)', 'D 5',
      ...impossible.map(test => `(${test} AND D 2)`)].join(' OR ');
    const cs: Constraint[] = [{ seat: 'E', expression, minHcp: 2, maxHcp: 2, partnershipHcp: [3,3] }];
    const { pool, accepts, position } = prepareDealFilter(p, cs);
    expect(pool).toEqual(['S2','H2','D2','D3','D7','C2']);
    const key = (cards: Card[]) => [...cards].sort().join(' ');
    const counts = new Map<string, number>();
    for (let mask = 0; mask < 64; mask++) {
      const east = pool.filter((_, i) => mask & (1 << i));
      if (east.length !== 3) continue;
      const split = [east, pool.filter(c => !east.includes(c))];
      const shouldPass = [1,3].includes(east.filter(c => c[0] === 'D').length);
      expect(accepts(split)).toBe(shouldPass);
      if (shouldPass) {
        expect(validate(position(split))).toEqual([]);
        counts.set(key(east), 0);
      }
    }
    expect(counts.size).toBe(10);
    expect(accepts([['S2','D2','H2'], ['D2','D7','C2']])).toBe(false);
    const samples = sampleDeals(p, 1000, 42, cs);
    const direct = sampleDeals(p, 1000, 42, [{ ...cs[0], lengths: { D: [3,5] } }]);
    expect(samples.attempts).toBe(direct.attempts);
    for (const { hands } of samples.samples) {
      const id = key(hands.E!);
      counts.set(id, counts.get(id)! + 1);
    }
    // A fixed-seed check for both full support and a gross overlap bias.
    expect(counts.size).toBe(10);
    expect([...counts.values()].every(n => n >= 70 && n <= 130)).toBe(true);
  });
});
