import { describe, expect, it } from "vitest";
import { boardFromHands, legalCards, play, validate } from "../src/core/cards";
import { demoBoard } from "../src/core/demo";
import { importBoards } from "../src/core/formats";
import { editSession, readProject, seedSession, type Stored } from "../src/core/project";

function fixture() {
  const board = demoBoard();
  const session = seedSession(board);
  const branch = session.branches[0];
  const project: Stored = {
    version: 1,
    boards: [board],
    selected: 0,
    sessions: { [board.id]: session },
  };
  return { board, session, branch, project };
}

describe("project persistence", () => {
  it("keeps v1 projects without board numbers, a selection or playback data", () => {
    const board = demoBoard();
    delete board.number;
    const legacy = { version: 1, boards: [board] };
    expect(readProject(legacy)).toEqual({ ...legacy, selected: 0, sessions: {} });
    expect(importBoards(JSON.stringify(legacy))).toEqual([board]);
  });

  it("round-trips a mid-trick branch and all its later snapshots, even beyond the cursor", () => {
    const { board, project, session } = fixture();
    let p = play(board.position, "SK");
    const positions = [p];
    while (legalCards(p).length) {
      p = play(p, legalCards(p)[0]);
      positions.push(p);
    }
    expect(positions).toHaveLength(52);
    session.branches.push({ id: "line", name: "Line", cursor: 2, positions });
    session.active = "line";
    expect(readProject(JSON.parse(JSON.stringify(project)))).toEqual(project);
  });

  it("preserves partial deals and observed hidden plays without filling hidden hands", () => {
    const board = boardFromHands(["?", "?", "?", "A.-.-.-"]);
    const session = seedSession(board);
    const lead = play(board.position, "SA");
    session.branches[0].positions.push(lead, play(lead, "H2", true));
    const project = { version: 1, boards: [board], sessions: { [board.id]: session } };
    expect(readProject(project).sessions[board.id]).toEqual(session);
  });

  it.each([-1, 0.5, 1, "0", null])("rejects invalid selected index %j", (selected) => {
    expect(() => readProject({ ...fixture().project, selected })).toThrow("索引");
  });

  it("rejects empty lists, duplicate board IDs and inherited session keys", () => {
    const { board } = fixture();
    for (const boards of [[], [board, board], [{ ...board, id: "constructor" }]]) {
      expect(() => readProject({ version: 1, boards })).toThrow("项目");
    }
  });

  it("rejects malformed nested data, including inactive branch positions, on both import paths", () => {
    const { board, session, project } = fixture();
    const inactive = seedSession(board).branches[0];
    session.branches.push(inactive);
    inactive.positions.push(play(board.position, "SK"));
    inactive.positions[1].hands.N!.push("SK");
    const invalid = [
      project,
      { version: 1, boards: [{ ...board, record: ["Z9"] }] },
      { version: 1, boards: [{ ...board, auction: {} }] },
      { version: 1, boards: [{ ...board, position: { ...board.position, hands: {} } }] },
      { version: 1, boards: [{ ...board, position: { ...board.position, won: [0] } }] },
      { version: 1, boards: [{ ...board, position: { ...board.position, history: [null] } }] },
      { ...project, sessions: { missing: seedSession(board) } },
      { ...project, sessions: [] },
    ];
    for (const input of invalid) {
      expect(() => readProject(input)).toThrow(/项目|重复牌/);
      expect(() => importBoards(JSON.stringify(input), "test.json")).toThrow(/项目|重复牌/);
    }
  });

  it("rejects stale selections, duplicate branches, empty lines and invalid cursors", () => {
    const { board, project, session, branch } = fixture();
    const invalid = [
      { ...session, active: "missing" },
      { ...session, branches: [] },
      { ...session, branches: [branch, branch] },
      { ...session, branches: [{ ...branch, positions: [] }] },
      ...[-1, 0.5, 1].map((cursor) => ({ ...session, branches: [{ ...branch, cursor }] })),
    ];
    for (const bad of invalid) {
      expect(() => readProject({ ...project, sessions: { [board.id]: bad } })).toThrow("分支");
    }
  });

  it("rejects individually valid positions that jump a play or swap cards between hands", () => {
    const { board, project, branch } = fixture();
    const lead = play(board.position, "SK");
    branch.positions.push(play(lead, "SA"));
    expect(() => readProject(project)).toThrow("分支");
    const n = lead.hands.N!,
      s = lead.hands.S!;
    [n[0], s[0]] = [s[0], n[0]];
    expect(validate(lead)).toEqual([]);
    branch.positions[1] = lead;
    expect(() => readProject(project)).toThrow("分支");
  });
});

describe("playback edits", () => {
  it("copies mutable branch state, preserving existing positions and other lines", () => {
    const { board, session, branch } = fixture();
    const other = seedSession(board).branches[0];
    session.branches.push(other);
    const before = structuredClone(session);
    const next = editSession(session, (draft) => {
      const active = draft.branches[0];
      active.positions.push(play(active.positions[0], "SK"));
      active.cursor++;
      draft.branches.push({ ...active, id: "fork", positions: active.positions.slice() });
      return { ...draft, active: "fork" };
    });
    expect(session).toEqual(before);
    expect(next.active).toBe("fork");
    expect(next.branches[0].positions[0]).toBe(branch.positions[0]);
    expect(next.branches[1].positions).toBe(other.positions);
    expect(next.branches[2].cursor).toBe(1);
  });
});
