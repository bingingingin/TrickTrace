import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boardFromHands } from "../src/core/cards";
import { createSolver, type Solver } from "../src/engine/dds";

// Compare the local implementation with a second checkout (including its
// original WASM). Alternate the order per deal to spread changes in CPU load.
const root = process.env.DDS_BASE ?? "artifacts/dds-base";
async function load(base: string, factory: typeof createSolver) {
  const url = new URL("../" + base + "/public/dds/dds.mjs", import.meta.url).href;
  const { default: create } = await import(/* @vite-ignore */ url);
  return factory(await create({ wasmBinary: readFileSync(base + "/public/dds/dds.wasm") }));
}
const previous = await import(
  /* @vite-ignore */ new URL("../" + root + "/src/engine/dds.ts", import.meta.url).href
);
const solvers: Record<string, Solver> = {
  before: await load(root, previous.createSolver),
  after: await load(".", createSolver),
};
const text = readFileSync("vendor/dds/hands/list100.txt", "utf8");
const deals = [...text.matchAll(/PBN[^\n]*"N:([^"\n]+)"[^\n]*\nFUT[^\n]*\nTABLE ([^\n]+)/g)];
assert.equal(deals.length, 100);
const rows: Record<string, number>[] = [];
for (const [i, deal] of deals.entries()) {
  const row: Record<string, number> = {};
  const expected = deal[2].trim().split(/\s+/).map(Number);
  assert.equal(expected.length, 20);
  for (const key of i % 2 ? ["after", "before"] : ["before", "after"]) {
    const p = boardFromHands(deal[1].trim().split(/\s+/)).position;
    const start = performance.now();
    const table = solvers[key].calculateTable(p);
    row[key] = performance.now() - start;
    assert.deepEqual(table.flat(), expected);
  }
  rows.push(row);
}
const sum = (key: string) => rows.reduce((total, row) => total + row[key], 0);
console.log(
  JSON.stringify(
    {
      node: process.version,
      deals: rows.length,
      beforeMs: sum("before"),
      afterMs: sum("after"),
      fasterDeals: rows.filter((r) => r.after < r.before).length,
      rows,
    },
    null,
    2,
  ),
);
