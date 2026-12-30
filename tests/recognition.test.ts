import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VisionClient, type Candidate } from "../src/vision/recognize";
import { readBoardNumber, readVulnerability, selectTrick } from "../src/vision/evidence";
import { rankLeads, type LeadResult } from "../src/engine/lead-pool";

function candidate(seat: Candidate["seat"], card: Candidate["card"], confidence = 1): Candidate {
  return { seat, card, confidence, box: [0, 0, 0, 0] };
}

describe("image evidence", () => {
  it("reads a board label or a standalone board counter, never a score", () => {
    expect(readBoardNumber("Board No. 18", false)).toBe(18);
    expect(readBoardNumber("第 25 副", false)).toBe(25);
    expect(readBoardNumber("8 / 12", true)).toBe(8);
    expect(readBoardNumber("NS:2/12\n0/12\n13/12\nBoard 100", true)).toBeUndefined();
    expect(readBoardNumber("8/12", false)).toBeUndefined();
  });
  it("requires two corroborating fields to recover a missing slash", () => {
    expect(readBoardNumber("Vul:None\n1112", true, "S", "None")).toBe(11);
    expect(readBoardNumber("Vul:None\n1112", true, "W", "None")).toBeUndefined();
    expect(readBoardNumber("Vul:NS\n1112", true, "S", "NS")).toBeUndefined();
    expect(readBoardNumber("1112", true, "S", "None")).toBeUndefined();
  });
  it("cannot read a score line as vulnerability", () => {
    expect(readVulnerability("None Vul\nNS:0/10")).toBe("None");
    expect(readVulnerability("Vul: E-W")).toBe("EW");
    expect(readVulnerability("Vul NS:4")).toBeUndefined();
  });
  it("resolves a competing rotation only from jointly legal alternatives", () => {
    const first = candidate("N", "D5", 0.98),
      second = candidate("E", "DT");
    expect(selectTrick([[candidate("W", "DT"), first], [second]])).toEqual([first, second]);
    expect(selectTrick([[first], [candidate("S", "SA")]])).toEqual([]);
    expect(selectTrick([[first], [candidate("E", "D5")]])).toEqual([]);
    expect(selectTrick([[first], [second], [candidate("S", "DA")], [candidate("W", "D6")]])).toEqual([]);
  });
});

describe("recognition lifetime", () => {
  const file = { size: 1024 } as File;
  const bitmap = () => ({ width: 100, height: 100, close: vi.fn() });
  const create = () =>
    ({ postMessage: vi.fn(), terminate: vi.fn(), onmessage: null }) as unknown as Worker;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockImplementation(async () => bitmap()),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it("shares one engine between distinct requests, never the user result", async () => {
    const worker = create(),
      factory = vi.fn(() => worker),
      client = new VisionClient(factory);
    for (const layout of ["text", "cards"]) {
      const progress = vi.fn();
      const result = client.run(file, progress);
      await Promise.resolve();
      worker.onmessage!(new MessageEvent("message", { data: { progress: 20 } }));
      worker.onmessage!(new MessageEvent("message", { data: { progress: 15 } }));
      worker.onmessage!(new MessageEvent("message", { data: { result: { layout } } }));
      expect((await result).layout).toBe(layout);
      expect(progress).toHaveBeenCalledWith(20);
      expect(progress).toHaveBeenCalledTimes(1);
    }
    expect(factory).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60000);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("cancels decoding, terminates inference and retries with a fresh worker", async () => {
    const workers = [create(), create()];
    let index = 0;
    const client = new VisionClient(() => workers[index++]);
    const a = client.run(file, vi.fn());
    const b = client.run(file, vi.fn());
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(index).toBe(1);
    const stale = workers[0].onmessage;
    client.cancel();
    await expect(b).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    const c = client.run(file, vi.fn());
    await Promise.resolve();
    stale!.call(workers[0], new MessageEvent("message", { data: { result: { layout: "old" } } }));
    workers[1].onmessage!(new MessageEvent("message", { data: { result: { layout: "new" } } }));
    expect((await c).layout).toBe("new");
    client.dispose();
  });
  it("discards a failed or timed-out worker", async () => {
    const bad = create(),
      next = create(),
      factory = vi.fn().mockReturnValueOnce(bad).mockReturnValue(next);
    const client = new VisionClient(factory);
    const first = client.run(file, vi.fn());
    await Promise.resolve();
    bad.onmessage!(new MessageEvent("message", { data: { error: "bad model" } }));
    await expect(first).rejects.toThrow("bad model");
    expect(bad.terminate).toHaveBeenCalledOnce();
    const second = client.run(file, vi.fn());
    await Promise.resolve();
    vi.advanceTimersByTime(180000);
    await expect(second).rejects.toThrow("超时");
    expect(next.terminate).toHaveBeenCalledOnce();
  });
});

it("ranks the same exact lead statistics by either objective without mutating them", () => {
  const moves: LeadResult["moves"] = [
    { card: "DA", success: 0.7, expected: 10, interval: [0.6, 0.8] },
    { card: "C2", success: 0.6, expected: 9, interval: [0.5, 0.7] },
  ];
  expect(rankLeads(moves, "exact", "tricks")[0].card).toBe("C2");
  expect(rankLeads(moves, "exact", "contract")[0].card).toBe("DA");
  expect(moves[0].card).toBe("DA");
});
