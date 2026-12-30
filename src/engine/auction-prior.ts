import {next} from '../core/cards';
import {SUITS, type Seat, type Position} from '../core/types';
import {hcp, normalizeAuction} from './lead-constraints';
import {randomSource} from './sampling';

export type AuctionPrior = {opener: Seat; responder: Seat; reply: 'P'|'2NT'|'3NT'|'4NT'};

// A deliberately narrow, optional *heuristic*. No inference for interference,
// transfers, an incomplete response, or a continuation such as 2NT -> 3NT.
export function auctionPrior(text: string, dealer: Seat): AuctionPrior | undefined {
  const calls = normalizeAuction(text);
  const start = calls.findIndex(c => c !== 'P');
  if (start < 0 || calls[start] !== '1NT' || calls[start + 1] !== 'P') return;
  const reply = calls[start + 2];
  if (!['P','2NT','3NT','4NT'].includes(reply) || calls.slice(start + 3).some(c => c !== 'P')) return;
  return {opener: next(dealer, start), responder: next(dealer, start + 2), reply: reply as AuctionPrior['reply']};
}

export function acceptAuction(prior: AuctionPrior, seed: number) {
  // A separate stream keeps the ordinary dealer's sequence unchanged.
  const uniform = randomSource(seed ^ 0x37ca85);
  const [lo, hi] = ({P: [0,7], '2NT': [8,9], '3NT': [10,15], '4NT': [16,17]})[prior.reply];
  return (p: Position) => {
    const opener = p.hands[prior.opener]!, points = hcp(p.hands[prior.responder]!);
    const shortest = Math.min(...SUITS.map(s => opener.filter(c => c[0] === s).length));
    const shape = shortest === 0 ? 0.04 : shortest === 1 ? 0.18 : 1;
    const distance = Math.max(0, lo - points, points - hi);
    // Never forbid a holding that satisfies the user's hard constraints.
    return uniform() < Math.max(0.02, shape * Math.pow(0.5, distance));
  };
}
