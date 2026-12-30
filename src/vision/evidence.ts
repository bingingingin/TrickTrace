import { boardMetadata } from "../core/board-number";
import { SEATS, type Board } from "../core/types";
import type { Candidate } from "./recognize";

// Keep line boundaries. In "None Vul\nNS:0/10", NS is a score label.
export function readVulnerability(text: string): Board["vulnerability"] | undefined {
  const match =
    text.match(/\bVul[ \t]*[:;]?[ \t]*(None|N[ \t-]*S|E[ \t-]*W|All)\b(?![ \t]*:)/i) ??
    text.match(/\b(None|N[ \t-]*S|E[ \t-]*W|All)[ \t]+Vul\b/i);
  const value = match?.[1].replace(/\s|-/g, "").toUpperCase();
  return value === "ALL"
    ? "All"
    : value === "NONE"
      ? "None"
      : value === "NS" || value === "EW"
        ? value
        : undefined;
}

export function readBoardNumber(
  text: string, white: boolean, dealer?: string, vulnerability?: Board["vulnerability"],
): number | undefined {
  const labelled = text.match(/\bBoard[ \t]*(?:No\.?)?[ \t]*[:#]?[ \t]*(\d{1,2})\b/i)
    ?? text.match(/第[ \t]*(\d{1,2})[ \t]*副/);
  if (labelled && Number(labelled[1]) > 0) return Number(labelled[1]);
  if (!white) return;

  // Only a standalone counter can identify a board. Scores such as NS:2/12 cannot.
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const counter = line.match(/^(\d{1,2})\s*\/\s*(12|16)$/);
    if (counter && +counter[1] > 0 && +counter[1] <= +counter[2]) return +counter[1];

    // Small type sometimes loses the slash (e.g. 1112). Require the adjacent
    // vulnerability label and both independently read metadata fields.
    const joined = line.match(/^([1-9]\d?)(12|16)$/);
    if (!joined || +joined[1] > +joined[2] || !dealer || !vulnerability ||
        readVulnerability(lines[i - 1] ?? "") !== vulnerability) continue;
    const meta = boardMetadata(Number(joined[1]));
    if (meta.dealer === dealer && meta.vulnerability === vulnerability) return meta.number;
  }
}

// Select one interpretation per observed card jointly. A slightly stronger
// local rotation cannot win if it repeats a card or skips a player.
export function selectTrick(groups: Candidate[][]): Candidate[] {
  if (!groups.length || groups.length > 3) return [];
  let best: Candidate[] = [],
    score = -1;
  const choices = groups.map((group) => {
    const sorted = [...group].sort((a, b) => b.confidence - a.confidence);
    return sorted
      .filter((c, i) => sorted.findIndex((x) => x.seat === c.seat && x.card === c.card) === i)
      .slice(0, 12);
  });
  function visit(path: Candidate[], sum: number) {
    if (path.length === groups.length) {
      const seats = new Set(path.map((c) => c.seat));
      if (sum > score && SEATS.some((_, i) => path.every((_, j) => seats.has(SEATS[(i + j) % 4])))) {
        best = path;
        score = sum;
      }
      return;
    }
    for (const c of choices[path.length]) {
      if (!path.some((p) => p.card === c.card || p.seat === c.seat))
        visit([...path, c], sum + c.confidence);
    }
  }
  visit([], 0);
  return best;
}
