import {rank, suit} from '../core/cards';
import {type Strain, type Card, type SampleResult, SUITS} from '../core/types';
import type {LeadBatch} from './lead-batch';
import {wilson, reliablyAhead} from './statistics';

export type LeadMode = 'beat' | 'exact';
export interface LeadResult extends Omit<SampleResult, 'moves'> {
  mode: LeadMode;
  strain?: Strain;
  workers: number;
  samplingMs: number;
  solveMs: number;
  reused: number;
  early: boolean;
  exhaustive: boolean;
  looks: number;
  // wins[a][b] counts deals on which only a achieves the target.
  wins: Partial<Record<Card, Partial<Record<Card, number>>>>;
  moves: {card: Card; expected: number | null; success: number; interval: [number, number]}[];
}

export function rankLeads(moves: LeadResult['moves'], mode: LeadMode, objective: string, strain?: Strain) {
  // Use visible suit texture only to order genuine ties. Never add pseudo-wins.
  const priority = (card: Card) => {
    const same = moves.filter(m => suit(m.card) === suit(card));
    const sequence = rank(card) >= 10 && same.some(m => rank(m.card) === rank(card) - 1);
    const singleton = strain !== 'NT' && suit(card) !== strain && same.length === 1;
    return (sequence ? 1000 : 0) + (singleton ? 500 : 0)
      + (strain === 'NT' ? 20 * same.length : 0) - rank(card);
  };
  return [...moves].sort((a,b) =>
    (mode === 'exact' && objective === 'tricks' ? a.expected! - b.expected! : b.success - a.success)
    || (mode === 'exact' ? a.expected! - b.expected! : 0)
    || priority(b.card) - priority(a.card) || a.card.localeCompare(b.card));
}

export function mergeLeadBatches(
  batches: LeadBatch[], attempts: number, seed: number, mode: LeadMode, objective: string,
  declaring = false, exhaustive = false, looks = 1, strain?: Strain,
): LeadResult {
  const cards = batches[0]?.cards;
  const samples = batches.reduce((n, row) => n + row.masks.length, 0);
  if (!samples || !cards?.length) throw Error('没有可汇总的模拟结果');
  const n = cards.length;
  const hits = new Uint32Array(n), sums = new Uint32Array(n), pairs = new Uint32Array(n * n);
  const all = (1 << n) - 1;
  for (const {cards: order, masks, totals} of batches) {
    if (order.length !== n || order.some((card,i) => card !== cards[i]) ||
        (mode === 'exact' && totals?.length !== n * masks.length)) throw Error('DDS 未返回精确墩数');
    for (let k = 0; k < masks.length; k++) {
      const mask = masks[k];
      for (let i = 0; i < n; i++) {
        if (mode === 'exact') sums[i] += totals![k * n + i];
        if (!(mask & (1 << i))) continue;
        hits[i]++;
        if (mask !== all) for (let j = 0; j < n; j++) {
          if (!(mask & (1 << j))) pairs[i*n+j]++;
        }
      }
    }
  }
  const wins: LeadResult['wins'] = {};
  const moves = cards.map((card,i) => {
    wins[card] = Object.fromEntries(cards.map((other, j) => [other, pairs[i*n+j]]));
    const success = hits[i] / samples, expected = mode === 'exact' ? sums[i] / samples : null;
    const interval: [number,number] = exhaustive ? [success, success] : wilson(hits[i], samples);
    return {card, success, expected, interval};
  });
  const sorted = declaring ? moves.sort((a,b) =>
    (objective === 'tricks' ? b.expected! - a.expected! : b.success - a.success) ||
    b.expected! - a.expected! || b.success - a.success || rank(a.card) - rank(b.card) ||
    SUITS.indexOf(suit(a.card)) - SUITS.indexOf(suit(b.card))) : rankLeads(moves, mode, objective, strain);
  return {samples, attempts, seed, mode, strain, workers: 0, samplingMs: 0, solveMs: 0,
    reused: 0, early: false, exhaustive, looks, wins, moves: sorted};
}

// Only a run of touching ranks in the known opening hand guarantees equivalence.
// Identical observed masks alone do not justify eliminating a competing lead.
export function leadEvidence(result: LeadResult, objective: string) {
  const moves = rankLeads(result.moves, result.mode, objective, result.strain);
  const top = moves[0], byMean = result.mode === 'exact' && objective === 'tricks';
  const leaders = moves.filter(m => byMean ? m.expected === top.expected : m.success === top.success);
  const ranks = new Set(moves.filter(m => suit(m.card) === suit(top.card)).map(m => rank(m.card)));
  const confirmed = !byMean && moves.every(m => {
    const wins = result.wins[top.card]![m.card]!, losses = result.wins[m.card]![top.card]!;
    if (!wins && !losses && suit(top.card) === suit(m.card)) {
      let adjacent = true;
      for (let r = Math.min(rank(top.card),rank(m.card)); r <= Math.max(rank(top.card),rank(m.card)); r++) {
        if (!ranks.has(r)) adjacent = false;
      }
      if (adjacent) return true;
    }
    return reliablyAhead(wins, losses, moves.length, result.looks);
  });
  return {moves, leaders, confirmed};
}
