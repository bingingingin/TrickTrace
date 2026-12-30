import type {Position, Card} from '../core/types';
import {legalCards} from '../core/cards';
import type {Solver} from './dds';
import type {LeadMode} from './lead-pool';

export interface LeadBatch {
  cards: Card[];
  masks: Uint16Array;
  // Row-major declarer totals are retained only for exact requests.
  totals?: Uint8Array;
}

export function solveLeadBatch(solver: Solver, samples: Position[], mode: LeadMode, declaring = false): LeadBatch {
  const cards = legalCards(samples[0]);
  const masks = new Uint16Array(samples.length);
  const totals = mode === 'exact' ? new Uint8Array(samples.length * cards.length) : undefined;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    if (!totals) {
      for (const card of solver.solveLeadBeat(p)) masks[i] |= 1 << cards.indexOf(card);
    } else {
      const {moves} = solver.solvePosition(p);
      if (moves.length !== cards.length) throw Error('DDS 未返回精确墩数');
      for (const m of moves) {
        const index = cards.indexOf(m.card);
        if (index < 0) throw Error('DDS 未返回精确墩数');
        totals[i * cards.length + index] = m.tricks;
        if ((m.tricks >= p.contract.level + 6) === declaring) masks[i] |= 1 << index;
      }
    }
  }
  return {cards, masks, totals};
}
