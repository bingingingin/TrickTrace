import { isCard, play, validate } from "./cards";
import { SEATS, type Board, type Played, type Position, type Seat } from "./types";

export type Branch = {
  id: string;
  name: string;
  positions: Position[];
  cursor: number;
};
export type Session = { branches: Branch[]; active: string };
export type Stored = {
  version: 1;
  boards: Board[];
  selected: number;
  sessions: Record<string, Session>;
};

export function seedSession(board: Board): Session {
  const id = crypto.randomUUID();
  return {
    active: id,
    branches: [{ id, name: "原始牌路", positions: [structuredClone(board.position)], cursor: 0 }],
  };
}

// Editors append to the active line or fork it. Existing positions are immutable.
export function editSession(session: Session, update: (s: Session) => Session): Session {
  const branches = session.branches.map((branch) => ({
    ...branch,
    positions: branch.id === session.active ? branch.positions.slice() : branch.positions,
  }));
  return update({ ...session, branches });
}

const invalidBoard = "项目中的牌局数据无效";
const invalidBranch = "项目中的播放分支无效";
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string";
const identifier = (v: unknown): v is string => text(v) && v.trim().length > 0;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const seat = (v: unknown): v is Seat => text(v) && SEATS.includes(v as Seat);
const index = (v: unknown, size: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v < size;
const plays = (v: unknown): v is Played[] =>
  Array.isArray(v) && v.every((c) => object(c) && seat(c.seat) && text(c.card));

// Verify the JSON structure before handing card and trick semantics to validate().
function checkPosition(value: unknown, message: string): asserts value is Position {
  if (
    !object(value) ||
    !object(value.hands) ||
    !object(value.contract) ||
    !seat(value.leader) ||
    !plays(value.current) ||
    !Array.isArray(value.won) ||
    value.won.length !== 2 ||
    !value.won.every(Number.isInteger) ||
    !Array.isArray(value.history) ||
    value.history.length > 13 ||
    !value.history.every((t) => object(t) && seat(t.winner) && plays(t.cards))
  ) {
    throw Error(message);
  }
  const hands = value.hands;
  if (!SEATS.every((s) => hands[s] === null || strings(hands[s]))) throw Error(message);
  const errors = validate(value as unknown as Position, false);
  if (errors.length) throw Error(errors.join("；"));
}

function checkBoard(b: unknown): asserts b is Board {
  if (
    !object(b) ||
    !identifier(b.id) ||
    Object.hasOwn(Object.prototype, b.id) ||
    !text(b.name) ||
    !seat(b.dealer) ||
    !text(b.vulnerability) ||
    !["None", "NS", "EW", "All"].includes(b.vulnerability) ||
    (b.number !== undefined && (!Number.isSafeInteger(b.number) || Number(b.number) < 1)) ||
    (b.singleDummySourceId !== undefined && !identifier(b.singleDummySourceId)) ||
    !strings(b.auction) ||
    !strings(b.warnings) ||
    !Array.isArray(b.record) ||
    b.record.length > 52 ||
    !b.record.every(isCard)
  )
    throw Error(invalidBoard);
  checkPosition(b.position, invalidBoard);
}

function playedCards(p: Position) {
  return p.history.flatMap((t) => t.cards).concat(p.current);
}

// Optimal lines can start partway through a deal. Replay that prefix once, then
// require exactly one additional legal play at each stored step.
function checkLine(start: Position, positions: unknown[]) {
  let replay = start;
  for (const [i, p] of positions.entries()) {
    checkPosition(p, invalidBranch);
    const cards = playedCards(p);
    const offset = replay.history.length * 4 + replay.current.length;
    if (cards.length < offset || (i > 0 && cards.length !== offset + 1)) throw Error(invalidBranch);
    for (let j = offset; j < cards.length; j++) replay = play(replay, cards[j].card, true);
    const { level, strain, declarer, doubled } = replay.contract;
    if (
      p.contract.level !== level ||
      p.contract.strain !== strain ||
      p.contract.declarer !== declarer ||
      p.contract.doubled !== doubled ||
      p.leader !== replay.leader ||
      p.won[0] !== replay.won[0] ||
      p.won[1] !== replay.won[1] ||
      playedCards(replay).some((c, j) => c.card !== cards[j].card || c.seat !== cards[j].seat) ||
      SEATS.some((s) => {
        const actual = p.hands[s],
          expected = replay.hands[s];
        if (actual === null || expected === null) return actual !== expected;
        return actual.length !== expected.length || actual.some((card) => !expected.includes(card));
      })
    )
      throw Error(invalidBranch);
  }
}

function checkSession(value: unknown, board: Board): asserts value is Session {
  if (!object(value) || !identifier(value.active) || !Array.isArray(value.branches)) {
    throw Error(invalidBranch);
  }
  const ids = new Set<string>();
  for (const b of value.branches) {
    if (
      !object(b) ||
      !identifier(b.id) ||
      ids.has(b.id) ||
      !text(b.name) ||
      !Array.isArray(b.positions) ||
      !index(b.cursor, b.positions.length)
    )
      throw Error(invalidBranch);
    checkLine(board.position, b.positions);
    ids.add(b.id);
  }
  if (!ids.has(value.active)) throw Error(invalidBranch);
}

export function readProject(value: unknown): Stored {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.boards) || !value.boards.length) {
    throw Error("不支持的项目文件");
  }
  const boards = new Map<string, Board>();
  for (const board of value.boards) {
    checkBoard(board);
    if (boards.has(board.id)) throw Error(invalidBoard);
    boards.set(board.id, board);
  }
  const { selected = 0, sessions = {} } = value;
  if (!index(selected, boards.size)) throw Error("项目中的牌局索引无效");
  if (!object(sessions)) throw Error(invalidBranch);
  const checked: Record<string, Session> = {};
  for (const [id, session] of Object.entries(sessions)) {
    const board = boards.get(id);
    if (!board) throw Error(invalidBranch);
    checkSession(session, board);
    checked[id] = session;
  }
  return { version: 1, boards: [...boards.values()], selected, sessions: checked };
}
