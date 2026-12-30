import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { boardFromHands, play, validate } from "../src/core/cards";
import { SEATS, type Constraint } from "../src/core/types";
import { hcp } from "../src/engine/lead-constraints";
import { sampleDeals } from "../src/engine/sampling";

function opening() {
  return boardFromHands(["?", "?", "?", "KJ42.874.K4.J862"]).position;
}

function midTrick(discard = false) {
  let p = boardFromHands(["AT5.KJ53.96.KQ43", "?", "Q9.AT92.AQ82.AT9", "?"]).position;
  for (const card of ["SK", "SA", "S3", "SQ", "HK"] as const) p = play(p, card, true);
  return play(p, discard ? "C2" : "HQ", true);
}

describe("reproducible sampling", () => {
  // Full JSON digests captured before optimizing the sampler at d202e07.
  it("preserves ordered splits, RNG state and rejection counts with three hidden hands", () => {
    const result = sampleDeals(
      opening(),
      1000,
      20260905,
      [
        { seat: "S", minHcp: 12, maxHcp: 19, lengths: { S: [5, 6] }, partnershipHcp: [23, 30] },
        { seat: "W", expression: "s KJ", partnershipHcp: [14, 17] },
      ],
      undefined,
      1,
    );
    expect(result.attempts).toBe(7233);
    expect(createHash("sha256").update(JSON.stringify(result)).digest("hex")).toBe(
      "18212f35889f0be0c4778fb4978a5c101f772af54eadc916b289489555ea2401",
    );
  });

  it("preserves ordered samples after a trick and two plays", () => {
    const result = sampleDeals(midTrick(), 1000, 20260905, [
      { seat: "N", expression: "s A, h K" },
      { seat: "E", minHcp: 2, maxHcp: 5, lengths: { S: [3, 5] }, expression: "h Q" },
      { seat: "W", minHcp: 6, expression: "s K" },
    ]);
    expect(result.attempts).toBe(1635);
    expect(createHash("sha256").update(JSON.stringify(result)).digest("hex")).toBe(
      "f20f3f8fddafe7fc0b9b4af5152065a8996ee8f1593d6a816edf75dee7a14e14",
    );
  });

  it("keeps every mutable field independent across samples and the source", () => {
    const p = midTrick(),
      before = structuredClone(p);
    const accepted: number[] = [];
    const {
      samples: [a, b],
      attempts,
    } = sampleDeals(p, 2, 42, [{ seat: "E", minHcp: 6 }], (n) => accepted.push(n));
    expect(accepted).toEqual([1, 2]);
    expect(attempts).toBeGreaterThanOrEqual(2);
    const snapshot = structuredClone(b);
    for (const seat of SEATS) a.hands[seat]!.pop();
    a.contract.level = 7;
    a.won[0]++;
    a.current[0].card = "C2";
    a.current.pop();
    a.history[0].cards[0].card = "D2";
    a.history[0].cards.pop();
    a.history[0].winner = "W";
    a.history.pop();
    expect(b).toEqual(snapshot);
    expect(p).toEqual(before);
  });
});

describe("original hand constraints", () => {
  it("rejects known point, length and expression conflicts before random draws", () => {
    const conflicts: Constraint[] = [
      { seat: "N", maxHcp: 12 },
      { seat: "N", lengths: { H: [3, 3] } },
      { seat: "N", expression: "no s A" },
    ];
    for (const c of conflicts) {
      expect(() => sampleDeals(midTrick(), 16, 42, [c])).toThrow("已知手牌与约束冲突");
    }
  });

  it("checks a hidden partner on every draw and intersects constraints from both sides", () => {
    const { samples } = sampleDeals(
      opening(),
      40,
      42,
      [
        { seat: "W", partnershipHcp: [14, 18] },
        { seat: "S", partnershipHcp: [22, 23] },
        { seat: "E", maxHcp: 9 },
      ],
      undefined,
      1,
    );
    for (const q of samples) {
      expect(hcp(q.hands.E!)).toBe(9);
      expect(hcp(q.hands.N!) + hcp(q.hands.S!)).toBe(23);
    }
  });

  it("recognizes fixed partnership totals from both sides, including played honours", () => {
    const p = midTrick();
    expect(() => sampleDeals(p, 16, 42, [{ seat: "E", partnershipHcp: [12, 40] }])).toThrow("联手点力");
    const r = sampleDeals(p, 16, 42, [{ seat: "N", partnershipHcp: [29, 29] }]);
    expect(r.attempts).toBe(16);
    const three = boardFromHands([
      "AT5.KJ53.96.KQ43",
      "8763.Q6.JT753.75",
      "?",
      "KJ42.874.K4.J862",
    ]).position;
    expect(() => sampleDeals(three, 16, 42, [{ seat: "E", partnershipHcp: [0, 10] }])).toThrow(
      "联手点力",
    );
  });

  it("applies length intersections to the original hand and infers voids from the current trick", () => {
    const p = midTrick(true);
    const { samples, attempts } = sampleDeals(p, 24, 42, [
      { seat: "E", lengths: { S: [4, 8] } },
      { seat: "E", lengths: { S: [1, 4] } },
    ]);
    expect(attempts).toBe(24);
    for (const q of samples) {
      expect(validate(q)).toEqual([]);
      expect(q.hands.E!.filter((c) => c[0] === "S")).toHaveLength(3);
      expect(q.hands.E!.filter((c) => c[0] === "H")).toHaveLength(0);
    }
    expect(() => sampleDeals(p, 16, 42, [{ seat: "E", lengths: { H: [1, 13] } }])).toThrow("缺门");
    expect(() => sampleDeals(p, 16, 42, [{ seat: "E", lengths: { S: [0, 0] } }])).toThrow("缺门");
  });
});
