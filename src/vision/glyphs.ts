import * as ort from "onnxruntime-web/wasm";
import { SUITS, type Suit } from "../core/types";
import { glyphModel } from "./runtime";
import { tensorOf, type Component } from "./pixels";

type Scene = {
  comps: Component[];
  w: number;
  h: number;
  fan: boolean;
  white: boolean;
  scale: number;
  colouredDiagram: boolean;
  redFraction: (c: Component) => number;
  angle: (c: Component, rot: number) => number;
};

// Match the four hand zones, the exposed dummy and the current trick. Keep
// padding for suits and joined tens. Only table cards can face upside down.
function visible(c: Component, rot: number, { w, h, fan, white }: Scene) {
  if (white) return c.y < h * 0.52;
  const x = (c.x + c.w / 2) / w,
    y = (c.y + c.h / 2) / h;
  if (fan && x > 0.09 && x < 0.66 && y > 0.22 && y < 0.73) return true;
  if (rot === 0) return y < 0.32 || y > 0.66;
  if (rot === 180) return false;
  if (y < 0.21 || y > 0.76) return false;
  return (rot === 90 ? x > 0.7 : x < 0.3) || (fan && x > 0.5);
}

export async function classify(scene: Scene) {
  const { comps, w, fan, white, scale, colouredDiagram, redFraction, angle } = scene;
  const { labels, session } = await glyphModel(scale > 1 && !fan && !white ? "glyphs-lowres" : "glyphs");
  const all: Component[] = [];
  let sideways: { input: Float32Array; glyphs: Component[] } | undefined;
  for (const rot of white ? [0] : [0, 90, 180, 270]) {
    const batch = comps.filter((c) => visible(c, rot, scene));
    if (!batch.length) continue;
    const start = all.length;
    const input = new Float32Array(batch.length * 1024);
    batch.forEach((c, i) => input.set(tensorOf(c, w, angle(c, rot)), i * 1024));
    const output = await session.run({
      image: new ort.Tensor("float32", input, [batch.length, 1, 32, 32]),
    });
    const logits = output.logits.data as Float32Array;
    if (logits.length !== batch.length * labels.length) throw Error("识牌模型和标签版本不一致");
    batch.forEach((c, i) => {
      const row = Array.from(logits.slice(i * labels.length, (i + 1) * labels.length)),
        max = Math.max(...row),
        exps = row.map((v) => Math.exp(v - max)),
        sum = exps.reduce((a, b) => a + b, 0),
        index = row.indexOf(max);
      let label = labels[index];
      let confidence = 1 / sum;
      if (colouredDiagram && SUITS.includes(label as Suit)) {
        const allowed = redFraction(c) > 0.5 ? ["H", "D"] : ["S", "C"];
        label = allowed.reduce((a, b) => (row[labels.indexOf(a)] >= row[labels.indexOf(b)] ? a : b));
        if (label !== labels[index]) {
          // Condition on measured ink colour. Keep a shape/colour conflict
          // visible in the review queue even if the two-way margin is large.
          const mass = allowed.reduce((n, k) => n + exps[labels.indexOf(k)], 0);
          confidence = Math.min(0.79, exps[labels.indexOf(label)] / (mass || 1));
        }
      }
      // The model input already contains this exact normalized glyph.
      const normalized = input.subarray(i * 1024, (i + 1) * 1024);
      let difference = 0,
        ink = 0;
      const profile = Array(8).fill(0) as number[];
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 16; x++) {
          const a = normalized[y * 32 + x],
            b = normalized[y * 32 + 31 - x];
          difference += Math.abs(a - b);
          ink += a + b;
          profile[Math.floor(y / 8) * 2] += a;
          profile[Math.floor(y / 8) * 2 + 1] += b;
        }
      all.push({
        ...c,
        label,
        confidence,
        scores: exps.map((x) => x / sum),
        rotation: rot,
        angle: angle(c, rot),
        symmetry: ink ? 1 - difference / ink : 0,
        profile: profile.map((x) => (ink ? x / ink : 0)),
      });
    });
    if (rot === 90 && fan) sideways = { input, glyphs: all.slice(start) };
    self.postMessage({ progress: 25 + rot / 6 });
  }
  if (white) {
    // Kerning can connect QJ/KJ into one component. Try a small, batched set
    // of vertical cuts only on ambiguous wide glyphs, requiring both halves
    // to independently match the existing model with high confidence.
    const splits: { original: Component; left: Component; right: Component }[] = [];
    for (const c of all.filter((c) => c.confidence! < 0.9 && c.w > c.h * 0.9 && c.w < c.h * 1.8)) {
      const ink = new Set(c.pixels);
      for (const fraction of [0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) {
        const cut = c.x + Math.round(c.w * fraction);
        // Touching letters have a localized thin join. Cutting through Q's
        // bowl crosses both its top and bottom, and must never split that Q.
        const bridge = c.pixels
          .filter((p) => p % w === cut - 1 && [1 - w, 1, 1 + w].some((d) => ink.has(p + d)))
          .map((p) => Math.floor(p / w));
        if (
          !bridge.length ||
          bridge.length > c.h * 0.14 ||
          Math.max(...bridge) - Math.min(...bridge) > c.h * 0.25
        )
          continue;
        const halves = [c.pixels.filter((p) => p % w < cut), c.pixels.filter((p) => p % w >= cut)];
        const parts = halves.map((pixels) => {
          if (pixels.length < 12) return null;
          const xs = pixels.map((p) => p % w),
            ys = pixels.map((p) => Math.floor(p / w));
          const x = Math.min(...xs),
            y = Math.min(...ys);
          return {
            x,
            y,
            w: Math.max(...xs) - x + 1,
            h: Math.max(...ys) - y + 1,
            pixels,
            rotation: 0,
            angle: 0,
          } as Component;
        });
        if (parts.every((p) => p && p.w >= 3 && p.h >= c.h * 0.75))
          splits.push({ original: c, left: parts[0]!, right: parts[1]! });
      }
    }
    if (splits.length) {
      const parts = splits.flatMap((s) => [s.left, s.right]);
      const input = new Float32Array(parts.length * 1024);
      parts.forEach((c, i) => input.set(tensorOf(c, w), i * 1024));
      const output = await session.run({
        image: new ort.Tensor("float32", input, [parts.length, 1, 32, 32]),
      });
      const logits = output.logits.data as Float32Array;
      parts.forEach((c, i) => {
        const row = Array.from(logits.subarray(i * labels.length, (i + 1) * labels.length));
        const max = Math.max(...row);
        c.label = labels[row.indexOf(max)];
        c.confidence = 1 / row.reduce((sum, v) => sum + Math.exp(v - max), 0);
      });
      const accepted = new Set<Component>();
      for (const split of splits.sort(
        (a, b) =>
          Math.min(b.left.confidence!, b.right.confidence!) -
          Math.min(a.left.confidence!, a.right.confidence!),
      )) {
        if (
          accepted.has(split.original) ||
          !/^[QK]$/.test(split.left.label!) ||
          split.right.label !== "J" ||
          split.left.confidence! < 0.98 ||
          split.right.confidence! < 0.98
        )
          continue;
        accepted.add(split.original);
        all.splice(all.indexOf(split.original), 1, split.left, split.right);
      }
    }
  }
  return { all, labels, sideways };
}

export async function classifyStack(
  batch: NonNullable<Awaited<ReturnType<typeof classify>>["sideways"]>,
  labels: string[],
) {
  const { session } = await glyphModel("glyphs-lowres");
  const { input, glyphs } = batch;
  const output = await session.run({
    image: new ort.Tensor("float32", input, [glyphs.length, 1, 32, 32]),
  });
  const logits = output.logits.data as Float32Array;
  glyphs.forEach((c, i) => {
    const row = Array.from(logits.subarray(i * labels.length, (i + 1) * labels.length));
    const max = Math.max(...row);
    const exps = row.map((v) => Math.exp(v - max));
    const total = exps.reduce((a, b) => a + b, 0);
    c.altScores = exps.map((v) => v / total);
  });
}
