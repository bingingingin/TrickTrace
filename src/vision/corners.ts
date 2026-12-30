import { SUITS, type Card, type Seat, type Suit } from "../core/types";
import { classify } from "./glyphs";
import type { Component } from "./pixels";
import type { Candidate } from "./recognize";

// JPEG compression can connect a rank to the frame or fuse both digits of
// a ten. Re-segment only one-card gaps bracketed by two aligned corners.
export async function recoverCorners(
  data: ImageData,
  seat: Seat,
  row: Candidate[],
  axis: number,
  pitch: number,
  size: number,
  along: (c: Candidate) => number,
  redFraction: (c: Component) => number,
) {
  const { width: w, height: h } = data;
  const found: Candidate[] = [];
  if (seat !== "N" && seat !== "S") return found;
  for (let i = 1; i < row.length; i++) {
    const left = row[i - 1],
      right = row[i],
      distance = along(right) - along(left);
    if (distance < pitch * 1.75 || distance > pitch * 2.25) continue;
    const cx = Math.round((along(left) + along(right)) / 2);
    const half = Math.round(Math.min(pitch * 0.34, size * 0.4));
    function crop(top: number, bottom: number, threshold: number): Component | undefined {
      const pixels: number[] = [];
      let l = w,
        t = h,
        r = 0,
        b = 0;
      for (let y = Math.round(top); y <= bottom; y++) {
        for (let x = cx - half; x <= cx + half; x++) {
          const p = y * w + x;
          if (data.data[4 * p + 1] >= threshold) continue;
          pixels.push(p);
          l = Math.min(l, x);
          r = Math.max(r, x);
          t = Math.min(t, y);
          b = Math.max(b, y);
        }
      }
      if (pixels.length > 12) return { x: l, y: t, w: r - l + 1, h: b - t + 1, pixels };
    }
    const comps = [90, 120, 150, 175]
      .flatMap((threshold) => [
        crop(axis - size * 0.55, axis + size * 0.53, threshold),
        crop(axis + size * 0.57, axis + size * 1.43, threshold),
      ])
      .filter((c): c is Component => !!c);
    if (!comps.length) continue;
    const { all } = await classify({
      comps,
      w,
      h,
      fan: false,
      white: false,
      scale: 2,
      colouredDiagram: false,
      redFraction,
      angle: (_, rot) => rot,
    });
    const ranks = all.filter((c) => c.rotation === 0 && c.y < axis && c.h > size * 0.76);
    const suits = all.filter(
      (c) =>
        c.rotation === 0 &&
        c.y > axis &&
        SUITS.includes(c.label as Suit) &&
        c.confidence! > 0.75 &&
        redFraction(c) > 0.5 === /[HD]/.test(c.label!),
    );
    const symbol = suits.sort((a, b) => b.confidence! - a.confidence!)[0];
    if (!symbol) continue;
    // A one beside a zero has three long, separated vertical strokes. Count
    // scan lines rather than relying on the most likely class of a fused "10".
    const ten = ranks.find((c) => {
      const mask = new Set(c.pixels);
      let triple = 0;
      for (let y = c.y; y < c.y + c.h; y++) {
        let runs = 0;
        for (let x = c.x; x < c.x + c.w; x++) if (mask.has(y * w + x) && !mask.has(y * w + x - 1)) runs++;
        if (runs === 3) triple++;
      }
      return triple > c.h * 0.5;
    });
    const rank =
      ten ??
      ranks.find(
        (c) =>
          /^[2-9TJQKA]$/.test(c.label!) &&
          c.confidence! >= 0.96 &&
          ranks.filter((x) => x.label === c.label && x.confidence! >= 0.85).length >= 2,
      );
    if (!rank || Math.abs(redFraction(symbol) - redFraction(rank)) > 0.45) continue;
    const card = (symbol.label! + (ten ? "T" : rank.label!)) as Card;
    if (row.some((c) => c.card === card)) continue;
    found.push({
      seat,
      card,
      confidence: Math.min(0.79, symbol.confidence!),
      box: [rank.x / w, rank.y / h, rank.w / w, rank.h / h],
    });
  }
  return found;
}
