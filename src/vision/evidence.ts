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
