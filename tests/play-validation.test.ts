import { describe, expect, it } from "vitest";
import { boardFromHands, play, validate } from "../src/core/cards";
import { parsePbn } from "../src/core/formats";
import type { Card } from "../src/core/types";

function afterDiscard() {
  let p = boardFromHands(["?", "?", "?", "?"]).position;
  for (const card of ["SA", "H2", "S3", "S4"] as const) p = play(p, card, true);
  return p;
}

describe("follow-suit evidence", () => {
  it("checks a manual current trick against remaining known cards, including a ruff", () => {
    const p = boardFromHands(["K.-.-.-", "?", "?", "T.-.-.-"]).position;
    p.contract.strain = "H";
    p.current = [
      { seat: "W", card: "SA" },
      { seat: "N", card: "H2" },
    ];
    expect(validate(p, false).join()).toContain("未跟出");
    p.hands.N = ["D2"];
    expect(validate(p, false)).toEqual([]);
    p.hands.N = null;
    expect(validate(p, false)).toEqual([]);
  });

  it("rejects a remaining card or later play in a suit previously shown void", () => {
    const p = afterDiscard();
    expect(validate(p, false)).toEqual([]);
    p.hands.N = ["S2"];
    expect(validate(p, false).join()).toContain("未跟出");
    p.hands.N = null;
    const q = play(p, "D3", true);
    expect(() => play(q, "S2", true)).toThrow("缺门");
    expect(() => play(q, "D2", true)).not.toThrow();
    q.hands.N = ["S2"];
    expect(() => play(q, "S2")).toThrow("缺门");
    q.hands.N = null;
    q.current.push({ seat: "N", card: "S2" });
    expect(validate(q, false).join()).toContain("缺门");
  });

  it("uses reported PBN plays as observations and stops at the first gap", () => {
    const start = '[Deal "N:- - - A.3.."]\n[Play "W"]\nSA H2 S3 S4\n';
    const [board] = parsePbn(start + "H3 D2 *");
    expect(board.record).toEqual(["SA", "H2", "S3", "S4", "H3", "D2"]);
    expect(board.position.hands.N).toBeNull();
    expect(parsePbn(start + "H3 - D2 D3\nCA CK CQ CJ")[0].record).toEqual(["SA", "H2", "S3", "S4", "H3"]);
    expect(() => parsePbn(start + "H3 S2 *")).toThrow("缺门");
    expect(() => parsePbn(start.replace("N:-", "N:K.2.."))).toThrow("跟出");
  });

  it("checks contradictions entirely inside history without assuming an earlier void", () => {
    let p = afterDiscard();
    for (const card of ["S9", "D9", "S8", "S7"] as const) p = play(p, card, true);
    expect(validate(p, false)).toEqual([]);
    p.history[1].cards[1].card = "S2";
    expect(validate(p, false).join()).toContain("缺门");
    p.history[0].cards[1].card = "S5";
    p.history[1].cards[1].card = "D9";
    expect(validate(p, false)).toEqual([]);
  });

  it("rejects bogus observed cards and plays beyond the end of a deal", () => {
    const p = afterDiscard();
    expect(() => play(p, "Z1" as Card, true)).toThrow("无效牌");
    expect(() => play(p, "S3", true)).toThrow("已经出现");
    p.won = [6, 7];
    expect(() => play(p, "C3", true)).toThrow("已得墩数");
    p.current = [{ seat: "W", card: "C3" }];
    expect(validate(p, false).join()).toContain("已得墩数");
  });
});

describe("trick and contract consistency", () => {
  it("allows a partial play history but verifies each side’s total and the next leader", () => {
    const p = afterDiscard();
    p.won = [5, 4];
    expect(validate(p, false)).toEqual([]);
    p.won = [9, 0];
    expect(validate(p, false).join()).toContain("赢家");
    p.won = [0, 1];
    p.leader = "E";
    expect(validate(p, false).join()).toContain("赢家");
    p.leader = "W";
    p.history[0].winner = "S";
    expect(validate(p, false).join()).toContain("赢家");
  });

  it("checks the trick length, seat sequence and doubling value", () => {
    const p = afterDiscard();
    p.history[0].cards[2].seat = "S";
    expect(validate(p, false).join()).toContain("顺序");
    p.history[0].cards.pop();
    expect(validate(p, false).join()).toContain("顺序");
    Object.assign(p.contract, { doubled: -1 });
    expect(validate(p, false)).toContain("定约无效");
  });
});
