import type { Board, Strain } from "./types";
import { next, side } from "./cards";

// LIN, PBN and recognized auctions all use the first bidder of the strain
// on the declaring side, even when their partner made the final bid.
export function deriveContract(b: Board) {
  let last = -1;
  for (let i = 0; i < b.auction.length; i++) if (/^[1-7](?:[SHDC]|NT?)$/.test(b.auction[i])) last = i;
  if (last < 0) {
    b.warnings.push("未提供有效定约，请选择定约和庄家后分析");
    return;
  }
  const bid = b.auction[last],
    strain = bid.slice(1).replace(/^N$/, "NT") as Strain;
  const bidder = next(b.dealer, last);
  const first = b.auction.findIndex(
    (x, i) => x.slice(1).replace(/^N$/, "NT") === strain && side(next(b.dealer, i)) === side(bidder),
  );
  const suffix = b.auction.slice(last + 1);
  b.position.contract = {
    level: Number(bid[0]),
    strain,
    declarer: next(b.dealer, first),
    doubled: suffix.includes("XX") ? 2 : suffix.includes("X") ? 1 : 0,
  };
  b.position.leader = next(b.position.contract.declarer);
}
