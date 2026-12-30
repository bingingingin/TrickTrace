import {next, rank, side, suit, winner} from '../core/cards';
import {SEATS, SUITS, type Board, type Card, type Constraint, type Position, type Seat, type Suit} from '../core/types';
import {applyOverrides, inferCCBA} from './ccba';
import {compileExpression, hcp, normalizeAuction, validateConstraints} from './lead-constraints';
import {randomSource} from './sampling';

export interface DealModel {
  rules: Constraint[];
  naturalNT?: Seat;
  strength: boolean;
  fit: boolean;
}

export function inferenceSettings(
  calls: string, dealer: Seat, vulnerability: Board['vulnerability'],
  {overrides = [], strict = false}: {overrides?: Constraint[]; strict?: boolean} = {},
) {
  const inference = inferCCBA(calls, dealer, vulnerability);
  const fields = applyOverrides(inference.constraints, overrides);
  const constraints = strict ? fields : overrides;
  let error = inference.syntaxError;
  try { validateConstraints(constraints); } catch (e) { error = (e as Error).message; }
  // Automatic fields are evidence, never a second copy of a manual restriction.
  // Even an explicit "unrestricted" removes the corresponding prior.
  const rules = inference.constraints.map(c => {
    const patch = overrides.find(v => v.seat === c.seat);
    const rule = structuredClone(c);
    if (patch) {
      for (const field of ['minHcp','maxHcp','partnershipHcp','expression'] as const) {
        if (patch[field] !== undefined) delete rule[field];
      }
      for (const s of SUITS) if (patch.lengths?.[s]) delete rule.lengths?.[s];
    }
    return rule;
  });
  // Restrict the shape clue to an opening, direct 1NT overcall or natural
  // rebid. In particular, do not assume a forcing 1NT response is balanced.
  const bids = normalizeAuction(calls).map((call,i) => ({call, seat:next(dealer,i)}))
    .filter(b => b.call !== 'P');
  const nt = bids.find((b,i) => {
    if (b.call !== '1NT' && b.call !== '2NT') return false;
    if (overrides.some(c => c.seat === b.seat && (c.lengths || c.expression !== undefined))) return false;
    if (i === 0) return true;
    if (!/^1[CDHS]$/.test(bids[0].call)) return false;
    if (i === 1) return b.call === '1NT' && side(b.seat) !== side(bids[0].seat);
    return i === 2 && bids[0].seat === b.seat && /^1[CDHS]$/.test(bids[1].call);
  });
  const model: DealModel | undefined = strict ? undefined : {
    naturalNT: nt?.seat,
    rules,
    strength: !overrides.some(c => c.partnershipHcp !== undefined),
    fit: !overrides.some(c => c.lengths && SUITS.every(s => c.lengths?.[s])),
  };
  return {inference, fields, constraints, model, error};
}

const distance = (x: number, lo: number, hi: number) => Math.max(0, lo - x, x - hi);
const length = (hand: Card[], s: Suit) => hand.reduce((n, c) => n + Number(suit(c) === s), 0);

// Conventional leads are clues, not promises. Retain exceptions for falsecards,
// unsupported honours and non-standard agreements. Reconstruct the original suit.
function leadWeight(hand: Card[], card: Card, strain: Position['contract']['strain']) {
  const s = suit(card), r = rank(card);
  if (s === strain) return 1;
  const ranks = hand.filter(c => suit(c) === s).map(rank);
  if (ranks.length === 1) return strain === 'NT' ? 0.12 : 1;
  const has = (v: number) => ranks.includes(v);
  if (r >= 10) {
    if (has(r - 1) || (r === 13 && has(14))) return 1;
    if (r === 14 && strain !== 'NT') return 0.6;
    return ranks.length === 2 ? 0.35 : 0.09;
  }
  if (strain !== 'NT' && has(14)) return 0.025;
  if (has(13) && has(12) || has(12) && has(11) || has(11) && has(10) && has(9)) return 0.12;
  const above = ranks.filter(v => v > r).length;
  if (strain === 'NT') {
    if (above === 3) return 1;
    if (above === 0 && ranks.length >= 3) return 0.55;
    return above === 2 || above === 4 ? 0.33 : 0.13;
  }
  if (ranks.length === 2) return above === 0 ? 0.9 : 0.15;
  return above === 2 || above === 4 ? 1 : above === 3 ? 0.65 : 0.37;
}

// Only reason from cards already on the table. In fourth seat a defender
// usually wins an available trick cheaply. A duck or deceptive play remains
// possible. Later public cards must be put back when looking at an earlier play.
function defenseEvidence(p: Position) {
  const {strain, declarer} = p.contract;
  const tests: ((q: Position) => number)[] = [];
  const tricks = [...p.history.map(t => t.cards), p.current];
  for (const [i, cards] of tricks.entries()) {
    if (cards.length !== 4) continue;
    const {seat, card} = cards[3];
    if (side(seat) === side(declarer) || suit(card) !== suit(cards[0].card)) continue;
    const before = cards.slice(0, 3);
    const best = before.find(x => x.seat === winner(before, strain))!;
    if (side(best.seat) !== side(declarer) || suit(best.card) !== suit(card)) continue;
    const later = tricks.slice(i + 1).flat().filter(x => x.seat === seat).map(x => x.card);
    const high = rank(best.card), played = rank(card);
    const unlikely = (c: Card) => suit(c) === suit(card) && rank(c) > high
      && (played < high || rank(c) < played);
    if (!later.some(unlikely)) {
      tests.push(q => q.hands[seat]!.some(unlikely) ? (played < high ? 0.18 : 0.45) : 1);
    }
  }
  return (q: Position) => tests.reduce((w, test) => w * test(q), 1);
}

// Compiled once for the public position. Each draw selects one candidate from
// an independent, fixed-size group, so increasing the budget preserves prefixes.
export function dealLikelihood(p: Position, model: DealModel, seed: number) {
  const {declarer, strain, level, doubled} = p.contract, dummy = next(declarer, 2);
  const nt = strain === 'NT', opening = p.hands[declarer] === null;
  const plays = [...p.history.flatMap(t => t.cards), ...p.current];
  const used = Object.fromEntries(SEATS.map(s => [s, plays.filter(x => x.seat === s).map(x => x.card)])) as Record<Seat, Card[]>;
  const rules = model.rules.filter(c => !p.hands[c.seat] || c.partnershipHcp).map(c => ({
    ...c, lengths: Object.entries(c.lengths ?? {}) as [Suit,[number,number]][],
    test: c.expression ? compileExpression(c.expression) : undefined,
  }));
  const defense = defenseEvidence(p);
  const goal = (nt ? [0,21,23,26,28,30,33,36] : [0,19,21,22,25,26,31,34])[level];
  const spread = doubled ? 5 : nt ? 2.5 : 3.3;
  const weight = (q: Position) => {
    const original = (s: Seat) => used[s].length ? q.hands[s]!.concat(used[s]) : q.hands[s]!;
    const total = opening ? hcp(q.hands[declarer]!) + hcp(q.hands[dummy]!) : 0;
    let penalty = 0;
    if (opening) {
      if (model.strength) penalty += 0.5 * ((total - goal) / spread) ** 2;
      if (nt && model.naturalNT === declarer) {
        const hand = q.hands[declarer]!;
        const shortest = Math.min(...SUITS.map(s => length(hand, s)));
        if (shortest < 2) penalty -= Math.log(shortest === 0 ? 0.04 : 0.18);
      }
      if (!nt && model.fit) {
        const fit = length(q.hands[declarer]!, strain) + length(q.hands[dummy]!, strain);
        penalty += (doubled ? 0.45 : 1.1) * Math.max(0, (level >= 3 ? 8 : 7) - fit);
      }
    }
    for (const c of rules) {
      if (opening && c.partnershipHcp) {
        const points = side(c.seat) === side(declarer) ? total : 40 - total;
        penalty += Math.min(3, 0.45 * distance(points, ...c.partnershipHcp));
      }
      if (p.hands[c.seat]) continue;
      const hand = original(c.seat);
      let cost = 0.48 * distance(hcp(hand), c.minHcp ?? 0, c.maxHcp ?? 37);
      for (const [s, range] of c.lengths) cost += 1.05 * distance(length(hand, s), ...range);
      if (c.test && !c.test(hand)) cost += 1.5;
      penalty += Math.min(4, cost);
    }
    const lead = plays[0];
    const signal = lead ? leadWeight(original(lead.seat), lead.card, strain) * defense(q) : 1;
    return Math.exp(-penalty) * signal;
  };
  return {weight, random: randomSource(seed ^ 0x379bf1), width: opening ? (level >= 6 ? 96 : 48) : 10};
}
