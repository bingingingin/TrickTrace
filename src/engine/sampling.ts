import { SEATS, SUITS, type Position, type Constraint, type SampleResult, type Seat, type Card } from '../core/types';
import { deck, validate, turn, side, suit, legalCards, next } from '../core/cards';
import type { Solver } from './dds';
import { compileExpression, expressionLengths, validateConstraints, hcp, type SuitLengths } from './lead-constraints';
import { constrainedDealer } from './constrained-dealer';

export function randomSource(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const noDeals = '没有找到符合条件的分布，请检查大牌点、牌型、缺门与历史记录的约束';
const knownConflict = '已知手牌与约束冲突，请检查大牌点、牌型与已出牌';
const partnershipConflict = '联手点力与已知手牌或其他约束冲突';

function compileFilter(
  p: Position, known: Seat[], unknown: Seat[], played: Record<Seat, Card[]>, constraints: Constraint[],
) {
  if (!constraints.length) return () => true;
  const points: Record<Seat, [number, number]> = { N: [0, 37], E: [0, 37], S: [0, 37], W: [0, 37] };
  const predicates = unknown.map(() => [] as ((hand: Card[]) => boolean)[]);
  for (const seat of known) {
    const hand = [...p.hands[seat]!, ...played[seat]];
    const strength = hcp(hand);
    points[seat] = [strength, strength];
    for (const c of constraints) {
      if (c.seat !== seat) continue;
      if (strength < (c.minHcp ?? 0) || strength > (c.maxHcp ?? 37)) throw Error(knownConflict);
      for (const s of SUITS) {
        const range = c.lengths?.[s];
        if (!range) continue;
        const length = hand.filter(card => suit(card) === s).length;
        if (length < range[0] || length > range[1]) throw Error(knownConflict);
      }
      if (c.expression && !compileExpression(c.expression)(hand)) throw Error(knownConflict);
    }
  }

  // A complete deck has 40 HCP. With one visible seat, either side's total
  // constrains only that seat's partner, who can still be hidden.
  const anchor = known.find(seat => p.hands[next(seat, 2)] !== null) ?? known[0];
  const partner = next(anchor, 2);
  const fixed = points[anchor][0];
  let hasPartnership = false;
  for (const c of constraints) {
    const i = unknown.indexOf(c.seat);
    if (i !== -1) {
      const range = points[c.seat];
      range[0] = Math.max(range[0], c.minHcp ?? 0);
      range[1] = Math.min(range[1], c.maxHcp ?? 37);
      if (c.expression) predicates[i].push(compileExpression(c.expression));
    }
    if (c.partnershipHcp) {
      hasPartnership = true;
      const [lo, hi] = c.partnershipHcp, same = side(c.seat) === side(anchor);
      points[partner][0] = Math.max(points[partner][0], (same ? lo : 40 - hi) - fixed);
      points[partner][1] = Math.min(points[partner][1], (same ? hi : 40 - lo) - fixed);
    }
  }
  if (hasPartnership && points[partner][0] > points[partner][1]) {
    throw Error(partnershipConflict);
  }

  // Lengths and voids are enforced by the dealer. Test cheap HCP ranges
  // before reconstructing any original hands needed by advanced expressions.
  const ranges: { index: number; min: number; max: number }[] = [];
  const expressions: { index: number; used: Card[]; tests: ((hand: Card[]) => boolean)[] }[] = [];
  unknown.forEach((seat, index) => {
    const [lo, hi] = points[seat];
    const used = played[seat], spent = hcp(used);
    if (lo > hi || hi < spent) throw Error(noDeals);
    points[seat][0] = Math.max(lo, spent);
    if (lo > spent || hi < 37) ranges.push({ index, min: lo - spent, max: hi - spent });
    if (predicates[index].length) expressions.push({ index, used, tests: predicates[index] });
  });
  if (SEATS.reduce((sum, s) => sum + points[s][0], 0) > 40 ||
      SEATS.reduce((sum, s) => sum + points[s][1], 0) < 40) throw Error(noDeals);
  return (dealt: Card[][]) => {
    for (const { index, min, max } of ranges) {
      const n = hcp(dealt[index]);
      if (n < min || n > max) return false;
    }
    for (const { index, used, tests } of expressions) {
      const hand = used.length ? dealt[index].concat(used) : dealt[index];
      for (const test of tests) if (!test(hand)) return false;
    }
    return true;
  };
}

function shuffledDealer(pool: Card[], sizes: number[], rng: () => number) {
  return () => {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    let offset = 0;
    return sizes.map(n => {
      const hand = shuffled.slice(offset, offset + n);
      offset += n;
      return hand;
    });
  };
}

function sampledPosition(p: Position, known: Seat[], unknown: Seat[], dealt: Card[][]): Position {
  // Dealers already return fresh arrays. Copy every mutable part shared with
  // the input, including individual plays, without re-cloning the new hands.
  const hands = { ...p.hands };
  for (const seat of known) hands[seat] = [...p.hands[seat]!];
  for (let i = 0; i < unknown.length; i++) hands[unknown[i]] = dealt[i];
  return {
    ...p, hands, contract: { ...p.contract }, won: [...p.won],
    current: p.current.map(c => ({ ...c })),
    history: p.history.map(t => ({ ...t, cards: t.cards.map(c => ({ ...c })) })),
  };
}

function dealContext(p: Position, constraints: Constraint[], minimumKnown: number) {
  validateConstraints(constraints);
  const errors = validate(p, false);
  if (errors.length) throw Error(errors.join('；'));
  const unknown = SEATS.filter(s => p.hands[s] === null);
  if (!unknown.length) throw Error('没有未知手牌，请使用四明手精确分析');
  const known = SEATS.filter(s => p.hands[s] !== null);
  if (!known.length || known.length < minimumKnown) {
    throw Error(minimumKnown === 1 ? '单明手首攻分析需要录入首攻方手牌' : '实验分析至少需要两家可见手牌');
  }

  const seen = new Set(known.flatMap(s => p.hands[s]!));
  const played: Record<Seat, Card[]> = { N: [], E: [], S: [], W: [] };
  const voids: Record<Seat, Set<string>> = { N: new Set(), E: new Set(), S: new Set(), W: new Set() };
  for (const cards of [p.current, ...p.history.map(t => t.cards)]) {
    if (!cards.length) continue;
    const led = suit(cards[0].card);
    for (const { seat, card } of cards) {
      seen.add(card);
      played[seat].push(card);
      if (suit(card) !== led) voids[seat].add(led);
    }
  }
  const pool = deck().filter(card => !seen.has(card));
  const sizes = unknown.map(s => 13 - played[s].length);
  if (pool.length !== sizes.reduce((n, size) => n + size, 0)) {
    throw Error('未知牌池无法确定：残局需补齐此前所有已出牌记录，或输入完整初始牌局后回放');
  }

  const accepts = compileFilter(p, known, unknown, played, constraints);
  const bounds = unknown.map((seat, i) => {
    const lengths = {} as SuitLengths;
    for (const s of SUITS) {
      const spent = played[seat].filter(c => suit(c) === s).length;
      let lo = spent;
      let hi = spent + (voids[seat].has(s) ? 0 : Math.min(sizes[i], pool.filter(c => suit(c) === s).length));
      for (const c of constraints) {
        const r = c.seat === seat && c.lengths?.[s];
        if (!r) continue;
        lo = Math.max(lo, r[0]);
        hi = Math.min(hi, r[1]);
      }
      if (lo > hi) throw Error('花色长度、缺门与剩余牌数的约束互相冲突');
      lengths[s] = [lo, hi];
    }
    return lengths;
  });
  const position = (dealt: Card[][]) => sampledPosition(p, known, unknown, dealt);
  return { pool, unknown, sizes, played, voids, accepts, bounds, position };
}

// Exhaustive callers supply remaining hands in unknown-seat order. Here we
// verify the actual partition and lengths, normally guaranteed by the dealer.
// position() takes ownership of those arrays after accepts() succeeds.
export function prepareDealFilter(p: Position, constraints: Constraint[], minimumKnown = 2) {
  const { pool, unknown, sizes, played, bounds, accepts: matches, position } =
    dealContext(p, constraints, minimumKnown);
  const remaining = unknown.map((seat, i) => {
    const lengths = {} as SuitLengths;
    for (const s of SUITS) {
      const used = played[seat].filter(c => suit(c) === s).length;
      lengths[s] = [bounds[i][s][0] - used, bounds[i][s][1] - used];
    }
    return lengths;
  });
  const accepts = (dealt: Card[][]) => {
    if (dealt.length !== unknown.length) return false;
    const unused = new Set(pool);
    for (let i = 0; i < unknown.length; i++) {
      const hand = dealt[i];
      if (hand.length !== sizes[i]) return false;
      const counts = { S: 0, H: 0, D: 0, C: 0 };
      for (const card of hand) {
        if (!unused.delete(card)) return false;
        counts[suit(card)]++;
      }
      for (const s of SUITS) {
        const [lo, hi] = remaining[i][s];
        if (counts[s] < lo || counts[s] > hi) return false;
      }
    }
    return !unused.size && matches(dealt);
  };
  return { pool, unknown, sizes, accepts, position };
}

// Only constrain the proposal when the expression proves a tighter range
// than the existing deal requirements. Keep the complete predicate in accepts.
function dealerConstraints(context: ReturnType<typeof dealContext>, constraints: Constraint[]) {
  const { pool, unknown, played, voids, bounds } = context;
  const result = [...constraints];
  unknown.forEach((seat, i) => {
    const rules = constraints.filter(c => c.seat === seat);
    if (!rules.some(c => c.expression)) return;
    const points: [number,number] = [
      Math.max(...rules.map(c => c.minHcp ?? 0)), Math.min(...rules.map(c => c.maxHcp ?? 37)),
    ];
    const used = played[seat];
    const available = used.concat(pool.filter(c => !voids[seat].has(suit(c))));
    let lengths = bounds[i];
    for (const c of rules) {
      if (!c.expression) continue;
      const next = expressionLengths(c.expression, { played: used, available, lengths, points });
      if (!next) throw Error(noDeals);
      lengths = next;
    }
    const tighter: Partial<SuitLengths> = {};
    for (const s of SUITS) {
      if (lengths[s][0] > bounds[i][s][0] || lengths[s][1] < bounds[i][s][1]) tighter[s] = lengths[s];
    }
    if (Object.keys(tighter).length) result.push({ seat, lengths: tighter });
  });
  return result;
}

export function sampleDeals(
  p: Position, amount: number, seed: number, constraints: Constraint[],
  progress?: (n: number) => void, minimumKnown = 2, acceptSample?: (position: Position) => boolean,
  selection?: {weight: (position: Position) => number; random: () => number; width: number},
) {
  const context = dealContext(p, constraints, minimumKnown);
  const { pool, unknown, sizes, voids, played, accepts, position } = context;
  const proposal = dealerConstraints(context, constraints);
  const hasBounds = unknown.some(s =>
    voids[s].size || proposal.some(c => c.seat === s && Object.keys(c.lengths ?? {}).length));
  const rng = randomSource(seed);
  const deal = hasBounds
    ? constrainedDealer(pool, unknown, sizes, proposal, played, voids, rng)
    : shuffledDealer(pool, sizes, rng);
  const limit = Math.max(10000, amount * 1000);
  const samples: Position[] = [];
  let attempts = 0;
  // Score candidates on a temporary view, copying public history only for
  // accepted draws. Bounded weighted reservoir, one winner per independent draw.
  const view = {...p, hands: {...p.hands}};
  let winner: Card[][] | undefined, sum = 0, candidates = 0, start = 0;
  while (samples.length < amount && attempts < limit) {
    attempts++;
    const dealt = deal();
    if (!accepts(dealt)) continue;
    if (selection || acceptSample) {
      for (let i = 0; i < unknown.length; i++) view.hands[unknown[i]] = dealt[i];
      if (acceptSample && !acceptSample(view)) continue;
      if (selection) {
        const weight = selection.weight(view);
        sum += weight;
        if (!winner || selection.random() * sum < weight) winner = dealt;
        // Do not spend the whole budget on one draw with rare manual filters.
        if (++candidates < selection.width && attempts - start < 1000) continue;
      }
    }
    samples.push(position(winner ?? dealt));
    winner = undefined;
    candidates = sum = 0;
    start = attempts;
    progress?.(samples.length);
  }
  if (!samples.length) throw Error(noDeals);
  return { samples, attempts };
}
export function analyseSamples(solver:Solver,p:Position,amount:number,seed:number,constraints:Constraint[],objective:'contract'|'tricks',progress?:(n:number)=>void):SampleResult{
 if(!Number.isInteger(amount)||amount<16||amount>2000)throw Error('样本数需在 16–2000 之间');
 if(p.hands[turn(p)]===null)throw Error('当前轮到未知方；请先录入该方实际出牌再分析');
 const {samples,attempts}=sampleDeals(p,amount,seed,constraints);const target=p.contract.level+6,declarerTurn=side(turn(p))===side(p.contract.declarer);
 const stats=new Map<Card,{sum:number;success:number}>();legalCards(p).forEach(c=>stats.set(c,{sum:0,success:0}));
 samples.forEach((q,i)=>{const e=solver.solvePosition(q);for(const m of e.moves){const stat=stats.get(m.card)!;stat.sum+=m.tricks;stat.success+=(declarerTurn?m.tricks>=target:m.tricks<target)?1:0;}progress?.(i+1);});
 const n=samples.length;const moves=[...stats.entries()].map(([card,s])=>{const success=s.success/n,z=1.96,denom=1+z*z/n,center=(success+z*z/(2*n))/denom,half=z*Math.sqrt(success*(1-success)/n+z*z/(4*n*n))/denom;return {card,expected:s.sum/n,success,interval:[Math.max(0,center-half),Math.min(1,center+half)] as [number,number]};});
 moves.sort((a,b)=>objective==='contract'?b.success-a.success||(declarerTurn?b.expected-a.expected:a.expected-b.expected):declarerTurn?b.expected-a.expected:a.expected-b.expected);
 return {samples:n,attempts,seed,moves};
}
export function analyseOpeningLeads(solver:Solver,p:Position,amount:number,seed:number,constraints:Constraint[],objective:'contract'|'tricks',progress?:(n:number)=>void):SampleResult{
 validateOpeningLead(p,amount);
 const {samples,attempts}=sampleDeals(p,amount,seed,constraints,undefined,1),target=p.contract.level+6;
 const stats=new Map<Card,{sum:number;success:number}>();legalCards(p).forEach(c=>stats.set(c,{sum:0,success:0}));
 samples.forEach((q,i)=>{const e=solver.solvePosition(q);for(const m of e.moves){const stat=stats.get(m.card)!;stat.sum+=m.tricks;stat.success+=m.tricks<target?1:0;}progress?.(i+1);});
 const n=samples.length,moves=[...stats.entries()].map(([card,s])=>{const success=s.success/n,z=1.96,denom=1+z*z/n,center=(success+z*z/(2*n))/denom,half=z*Math.sqrt(success*(1-success)/n+z*z/(4*n*n))/denom;return {card,expected:s.sum/n,success,interval:[Math.max(0,center-half),Math.min(1,center+half)] as [number,number]};});
 moves.sort((a,b)=>objective==='contract'?b.success-a.success||a.expected-b.expected:a.expected-b.expected||b.success-a.success);
 return {samples:n,attempts,seed,moves};
}
export function validateOpeningLead(p:Position,amount:number){
 if(p.current.length||p.history.length||p.won[0]+p.won[1])throw Error('单明手首攻分析只适用于未出牌的初始局面');
 if(p.leader!==next(p.contract.declarer))throw Error('首攻方必须是庄家的下家');
 const known=SEATS.filter(s=>p.hands[s]!==null);
 if(known.length!==1||known[0]!==p.leader||p.hands[p.leader]?.length!==13)throw Error('请只保留首攻方的 13 张手牌，其余三家设为 ?');
 if(!Number.isInteger(amount)||amount<16||amount>5000)throw Error('模拟次数需在 16–5000 之间');
}
// Strip all non-leader information before dealing; never mutate the stored board.
export function openingLeadPosition(source:Position):Position{
 const hands:Position['hands']={N:null,E:null,S:null,W:null};
 hands[source.leader]=source.hands[source.leader];
 return structuredClone({...source,hands});
}
