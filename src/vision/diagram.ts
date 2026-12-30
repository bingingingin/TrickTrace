import { PSM } from "tesseract.js";
import { SEATS, SUITS, type Seat, type Suit, type Card } from "../core/types";
import type { textReader } from "./runtime";
import type { Component } from "./pixels";
import type { Candidate } from "./recognize";

type Diagram = {
  all: Component[];
  comps: Component[];
  canvas: OffscreenCanvas;
  redFraction: (c: Component) => number;
  zone: (x: number, y: number) => Seat | null;
  ocr: Awaited<ReturnType<typeof textReader>>;
  recognizedTextRows: WeakMap<Candidate, Component>;
};
export async function readDiagram({
  all,
  comps,
  canvas,
  redFraction,
  zone,
  ocr,
  recognizedTextRows,
}: Diagram) {
  const { width: w, height: h } = canvas;
  const candidates: Candidate[] = [];
  // Text hand diagrams: use symbol-row anchors; rows can contain multi-digit tens.
  const symbols = all.filter((c) => SUITS.includes(c.label as Suit) && c.confidence! > 0.65);
  // Some fonts detach the spade stem, so neither fragment resembles a
  // complete spade. Confirm its row from the aligned H/D/C symbol column;
  // the rank text is still read from the actual image below.
  for (const heart of [...symbols].filter((c) => c.label === "H")) {
    const diamond = symbols.find(
      (c) =>
        c.label === "D" &&
        Math.abs(c.x - heart.x) < w * 0.015 &&
        c.y > heart.y + heart.h &&
        c.y < heart.y + h * 0.05,
    );
    if (!diamond) continue;
    const step = diamond.y - heart.y;
    const club = symbols.find(
      (c) =>
        c.label === "C" &&
        Math.abs(c.x - heart.x) < w * 0.015 &&
        Math.abs(c.y - diamond.y - step) < step * 0.22,
    );
    if (!club) continue;
    const expectedY = heart.y - step;
    if (
      symbols.some(
        (c) =>
          c.label === "S" &&
          Math.abs(c.x - heart.x) < w * 0.015 &&
          Math.abs(c.y - expectedY) < step * 0.25,
      )
    )
      continue;
    const fragment = all
      .filter(
        (c) =>
          Math.abs(c.x - heart.x) < w * 0.01 &&
          Math.abs(c.y - expectedY) < step * 0.2 &&
          c.w > heart.w * 0.55 &&
          c.h > heart.h * 0.4 &&
          redFraction(c) < 0.2,
      )
      .sort((a, b) => b.h - a.h)[0];
    if (fragment) symbols.push({ ...fragment, label: "S", confidence: 0.85 });
  }
  const deferred: Component[] = [];
  for (const fallback of [false, true]) {
    if (fallback) {
      if (!deferred.length) break;
      const hands = SEATS.map((seat) => candidates.filter((c) => c.seat === seat));
      if (hands.every((hand) => hand.length === 13) && new Set(candidates.map((c) => c.card)).size === 52)
        break;
      for (let i = candidates.length - 1; i >= 0; i--) {
        if (deferred.includes(recognizedTextRows.get(candidates[i])!)) candidates.splice(i, 1);
      }
    }
    // Read uncertain rows first. For a sharp ordered row the independent
    // glyphs suffice, provided the resulting deal passes the global checks.
    for (const anchor of fallback ? deferred : symbols) {
      const s = zone(anchor.x, anchor.y);
      if (!s) continue;
      const glyphs = comps.filter(
        (c) =>
          c.x > anchor.x + anchor.w &&
          c.x < anchor.x + w * 0.33 &&
          Math.abs(c.y + c.h / 2 - anchor.y - anchor.h / 2) < anchor.h * 1.1 &&
          c.h > anchor.h * 0.4 &&
          c.h < anchor.h * 2.2,
      );
      if (!fallback && glyphs.length) {
        const matches = all
          .filter(
            (g) =>
              g.x > anchor.x + anchor.w &&
              g.x < anchor.x + w * 0.33 &&
              g.h > anchor.h * 0.55 &&
              g.h < anchor.h * 2.2 &&
              Math.abs(g.y + g.h / 2 - anchor.y - anchor.h / 2) < anchor.h * 0.82,
          )
          .sort((a, b) => a.x - b.x);
        const order = "AKQJT98765432";
        if (
          matches.length === glyphs.length &&
          matches.every(
            (g, i) =>
              g.confidence! >= 0.985 &&
              g.label!.length === 1 &&
              order.includes(g.label!) &&
              (!i || order.indexOf(g.label!) > order.indexOf(matches[i - 1].label!)),
          )
        ) {
          deferred.push(anchor);
          for (const g of matches) {
            const token: Candidate = {
              seat: s,
              card: (anchor.label! + g.label!) as Card,
              confidence: Math.min(g.confidence!, anchor.confidence!),
              box: [g.x / w, g.y / h, g.w / w, g.h / h],
            };
            recognizedTextRows.set(token, anchor);
            candidates.push(token);
          }
          continue;
        }
      }
      const left = Math.floor(anchor.x + anchor.w * 1.05),
        top = Math.max(0, Math.min(...glyphs.map((c) => c.y), anchor.y) - 4),
        width = Math.min(Math.round(w * 0.32), w - left),
        bottom = Math.max(...glyphs.map((c) => c.y + c.h), anchor.y + anchor.h) + 4,
        height = bottom - top,
        strip = new OffscreenCanvas(width * 2, height * 2);
      strip.getContext("2d")!.drawImage(canvas, left, top, width, height, 0, 0, width * 2, height * 2);
      const blob = await strip.convertToBlob();
      let read = await ocr.recognize(blob, {}, { text: true, blocks: true });
      if (
        read.data.confidence < 65 ||
        !/^[2-9TJQKA]{1,13}$/.test(read.data.text.replace(/\s+/g, "").replace(/10/g, "T"))
      ) {
        await ocr.setParameters({ tessedit_pageseg_mode: PSM.RAW_LINE });
        const alternative = await ocr.recognize(blob, {}, { text: true, blocks: true });
        if (
          alternative.data.confidence > read.data.confidence &&
          /^[2-9TJQKA]{1,13}$/.test(alternative.data.text.replace(/\s+/g, "").replace(/10/g, "T"))
        )
          read = alternative;
        await ocr.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      }
      const text = read.data.text.replace(/\s+/g, "").replace(/10/g, "T");
      const symbols =
        read.data.blocks?.flatMap((b) =>
          b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.flatMap((w) => w.symbols))),
        ) ?? [];
      if (read.data.confidence >= 65 && /^[2-9TJQKA]{1,13}$/.test(text) && symbols.length) {
        for (let i = 0; i < symbols.length; i++) {
          const c = symbols[i];
          let label = c.text;
          let right = c.bbox.x1;
          if (label === "1" && symbols[i + 1]?.text === "0") {
            label = "T";
            right = symbols[++i].bbox.x1;
          }
          if (!/^[2-9TJQKA]$/.test(label)) continue;
          const candidate: Candidate = {
            seat: s,
            card: `${anchor.label}${label}` as Card,
            confidence: Math.min(anchor.confidence!, read.data.confidence / 100),
            box: [
              (left + c.bbox.x0 / 2) / w,
              (top + c.bbox.y0 / 2) / h,
              (right - c.bbox.x0) / 2 / w,
              (c.bbox.y1 - c.bbox.y0) / 2 / h,
            ],
          };
          recognizedTextRows.set(candidate, anchor);
          candidates.push(candidate);
        }
        // Reconcile an OCR symbol with the visible components it covers.
        // This also handles 8 misread as 3 and a merged "87" read as "7".
        for (const token of candidates.filter((c) => recognizedTextRows.get(c) === anchor)) {
          const [tx, ty, tw, th] = [
            token.box[0] * w,
            token.box[1] * h,
            token.box[2] * w,
            token.box[3] * h,
          ];
          const glyphs = all
            .filter(
              (c) =>
                /^(?:[2-9TJQKA]|10)$/.test(c.label!) &&
                c.confidence! >= 0.98 &&
                c.x + c.w / 2 >= tx &&
                c.x + c.w / 2 <= tx + tw &&
                Math.abs(c.y - ty) <= c.h * 0.3 &&
                c.h >= th * 0.65 &&
                c.h <= th * 1.3,
            )
            .sort((a, b) => a.x - b.x || b.w - a.w);
          if (
            !glyphs.length ||
            Math.abs(glyphs[0].x - tx) > th * 0.25 ||
            Math.abs(glyphs.at(-1)!.x + glyphs.at(-1)!.w - tx - tw) > th * 0.25 ||
            glyphs.some(
              (g, i) =>
                i > 0 &&
                (g.x < glyphs[i - 1].x + glyphs[i - 1].w - 1 ||
                  g.x - glyphs[i - 1].x - glyphs[i - 1].w > th * 0.7),
            )
          )
            continue;
          if (glyphs.length === 1 && token.card.slice(1) === glyphs[0].label) continue;
          candidates.splice(candidates.indexOf(token), 1);
          recognizedTextRows.delete(token);
          for (const g of glyphs) {
            const recovered: Candidate = {
              seat: s,
              card: `${anchor.label}${g.label === "10" ? "T" : g.label}` as Card,
              confidence: Math.min(anchor.confidence!, g.confidence!),
              box: [g.x / w, g.y / h, g.w / w, g.h / h],
            };
            recognizedTextRows.set(recovered, anchor);
            candidates.push(recovered);
          }
        }
        // A narrow J next to Q can be swallowed by a single OCR symbol even
        // though the connected-component model sees two separate glyphs.
        // Recover only from two confident, aligned image components inside
        // that symbol's box; never infer a J from the missing-card inventory.
        const rowCandidates = candidates.filter((c) => recognizedTextRows.get(c) === anchor);
        if (!rowCandidates.some((c) => c.card === `${anchor.label}J`)) {
          for (const j of all.filter(
            (c) =>
              c.label === "J" &&
              c.confidence! >= 0.98 &&
              c.x > left &&
              c.x + c.w <= left + width &&
              c.y >= top &&
              c.y + c.h <= bottom &&
              c.h > anchor.h * 0.55,
          )) {
            const merged = rowCandidates.find(
              (c) =>
                c.card.endsWith("Q") &&
                c.box[0] * w < j.x &&
                (c.box[0] + c.box[2]) * w >= j.x + j.w * 0.5,
            );
            if (!merged) continue;
            const q = all.find(
              (c) =>
                c.label === "Q" &&
                c.confidence! >= 0.98 &&
                c.x < j.x &&
                c.x + c.w <= j.x + 1 &&
                j.x - c.x - c.w < j.h * 0.35 &&
                Math.abs(c.y - j.y) < j.h * 0.2 &&
                Math.abs(c.x - merged.box[0] * w) < j.h * 0.2,
            );
            if (!q) continue;
            const recovered: Candidate = {
              seat: s,
              card: `${anchor.label}J` as Card,
              confidence: Math.min(anchor.confidence!, j.confidence!, q.confidence!),
              box: [j.x / w, j.y / h, j.w / w, j.h / h],
            };
            recognizedTextRows.set(recovered, anchor);
            candidates.push(recovered);
            break;
          }
        }
        continue;
      }
      const row = all
        .filter(
          (c) =>
            /^(?:[2-9TJQKA]|10)$/.test(c.label!) &&
            c.confidence! > 0.55 &&
            c.x > anchor.x + anchor.w * 0.8 &&
            c.x < anchor.x + w * 0.31 &&
            Math.abs(c.y + c.h / 2 - anchor.y - anchor.h / 2) < anchor.h * 1.1 &&
            c.h > anchor.h * 0.55 &&
            c.h < anchor.h * 2.2,
        )
        .sort((a, b) => a.x - b.x);
      for (const c of row.sort((a, b) => a.x - b.x || b.w - a.w)) {
        const rank = c.label === "10" ? "T" : c.label!;
        candidates.push({
          seat: s,
          card: `${anchor.label}${rank}` as Card,
          confidence: Math.min(c.confidence!, anchor.confidence!),
          box: [c.x / w, c.y / h, c.w / w, c.h / h],
        });
      }
    }
  }
  return candidates;
}
