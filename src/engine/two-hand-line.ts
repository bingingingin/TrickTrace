import type {DealModel} from './deal-model';
import { legalCards, next, play, rank, remainingTricks, side, suit, turn, winner } from '../core/cards';
import { SUITS, type Card, type Constraint, type Position, type SampleResult, type Seat, type Trick } from '../core/types';
import { twoHandPosition } from '../core/two-hand';
import type { Solver } from './dds';
import { solveLeadBatch } from './lead-batch';
import { chooseOptimal } from './line-policy';
import { randomSource } from './sampling';
import { wilson } from './statistics';
import { twoHandDeals, type TwoHandDeals } from './two-hand-deals';

type Objective = 'contract' | 'tricks';
type MoveStats = Pick<SampleResult['moves'][number], 'card' | 'success' | 'expected'>;
export interface TwoHandDecision extends MoveStats {
  seat: Seat;
  samples: number;
  moves: SampleResult['moves'];
  exhaustive: boolean;
}
export interface TwoHandLineResult {
  samples: number;
  attempts: number;
  seed: number;
  tricks: Trick[];
  startTrick: number;
  declarerTricks: number;
  decisions: TwoHandDecision[];
}

export function compareTwoHandMoves(a: MoveStats, b: MoveStats, objective: Objective) {
  const made = b.success - a.success;
  const tricks = b.expected - a.expected;
  return (objective === 'contract' ? made || tricks : tricks || made)
    || rank(a.card) - rank(b.card) || SUITS.indexOf(suit(a.card)) - SUITS.indexOf(suit(b.card));
}

function groupDeals(deals: TwoHandDeals, defender: Seat) {
  // With a fixed public position one hidden hand determines the other. Solve
  // repeated draws just once, retaining their multiplicity in both statistics.
  const groups = new Map<string, { hands: Position['hands']; weight: number }>();
  for (const { hands } of deals.samples) {
    const key = [...hands[defender]!].sort().join('');
    const group = groups.get(key);
    if (group) group.weight++;
    else groups.set(key, { hands, weight: 1 });
  }
  return { groups: [...groups.values()], samples: deals.samples.length, exhaustive: deals.exhaustive };
}

function lastTrickTotal(p: Position) {
  const cards = [...p.current];
  for (let i = cards.length; i < 4; i++) {
    const seat = next(p.leader, i);
    cards.push({ seat, card: p.hands[seat]![0] });
  }
  const declaring = side(p.contract.declarer);
  return p.won[declaring] + Number(side(winner(cards, p.contract.strain)) === declaring);
}

// Both drivers return the same row-major DDS totals for the distinct deals.
// Sampling, weights, tie breaks and public play stay in this one state machine.
type Steps<T> = Generator<Position[], T, Uint8Array>;
function* evaluateDecision(
  p: Position, deals: ReturnType<typeof groupDeals>, objective: Objective,
): Steps<TwoHandDecision> {
  const { samples, exhaustive, groups } = deals;
  const left = next(p.contract.declarer), right = next(p.contract.declarer, 3);
  const target = p.contract.level + 6;
  const legal = legalCards(p);
  const positions = groups.map(({ hands }) => ({
    ...p, hands: { ...p.hands, [left]: hands[left], [right]: hands[right] },
  }));
  const totals = p.history.length === 12
    ? Uint8Array.from(positions, lastTrickTotal)
    : yield positions;
  if (totals.length !== groups.length * legal.length) throw Error('DDS 未返回精确墩数');
  const moves: SampleResult['moves'] = legal.map((card, index) => {
    let sum = 0, made = 0;
    for (let i = 0; i < groups.length; i++) {
      const tricks = totals[i * legal.length + index];
      sum += tricks * groups[i].weight;
      if (tricks >= target) made += groups[i].weight;
    }
    const success = made / samples;
    return {
      card, success, expected: sum / samples,
      interval: exhaustive ? [success, success] : wilson(made, samples),
    };
  });
  moves.sort((a, b) => compareTwoHandMoves(a, b, objective));
  const best = moves[0];
  if (!best) throw Error('路线无法继续');
  return {
    seat: turn(p), card: best.card, success: best.success, expected: best.expected,
    samples, exhaustive, moves,
  };
}

export function* twoHandSteps(
  solver: Solver, source: Position, amount: number, seed: number, constraints: Constraint[],
  objective: Objective, progress?: (n: number) => void, model?: DealModel,
  first?: Pick<TwoHandDecision,'samples'|'exhaustive'|'moves'>,
): Steps<TwoHandLineResult> {
  let p = twoHandPosition(source);
  const initial = twoHandDeals(p, amount, seed, constraints, model);
  const defender = next(p.contract.declarer), declaring = side(p.contract.declarer);
  // A single deal keeps the displayed defense internally consistent. Only its
  // observed cards enter the public position used to value declarer's options.
  const draw = randomSource(seed ^ 0x6d2b79f5);
  let example = initial.samples[Math.floor(draw() * initial.samples.length)];
  let deals: ReturnType<typeof groupDeals> | undefined = groupDeals(initial, defender);
  const decisions: TwoHandDecision[] = [];
  let count = 0;
  while (remainingTricks(example)) {
    let card: Card;
    if (side(turn(p)) === declaring) {
      // A new deal set is needed only after a defender played. Two consecutive
      // plays by the declaring side have identical unseen cards and constraints.
      deals ??= groupDeals(twoHandDeals(p, amount, seed, constraints, model), defender);
      const reuse = !count && first && first.samples === deals.samples && first.exhaustive === deals.exhaustive;
      const decision = reuse
        ? {...first, seat:turn(p), card:first.moves[0].card, expected:first.moves[0].expected, success:first.moves[0].success}
        : yield* evaluateDecision(p, deals, objective);
      decisions.push(decision);
      card = decision.card;
    } else {
      const legal = legalCards(example);
      const reply = legal.length === 1 ? legal[0] : chooseOptimal(example, solver.solvePosition(example).moves)?.card;
      if (!reply) throw Error('防守路线无法继续');
      card = reply;
      deals = undefined;
    }
    p = play(p, card, true);
    example = play(example, card);
    progress?.(++count);
  }
  return {
    samples: initial.samples.length, attempts: initial.attempts, seed,
    tricks: p.history.slice(source.history.length), startTrick: source.history.length + 1,
    declarerTricks: p.won[declaring], decisions,
  };
}

export function generateTwoHandLine(...args: Parameters<typeof twoHandSteps>): TwoHandLineResult {
  const steps = twoHandSteps(...args);
  let step = steps.next();
  while (!step.done) step = steps.next(solveLeadBatch(args[0], step.value, 'exact', true).totals!);
  return step.value;
}
