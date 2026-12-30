import { PSM } from "tesseract.js";
import type { Seat, Board, Strain } from "../core/types";
import { colourRegions } from "./pixels";
import type { textReader } from "./runtime";

// A four-column bidding box uses overlapping tiles. Read the exposed upper
// part of each row, not the bounding box of a whole stack of calls.
export async function readAuction(data: ImageData, ocr: Awaited<ReturnType<typeof textReader>>) {
  const { width: w, height: h } = data;
  const boxes = colourRegions(
    data,
    (r, g, b) => r + g + b > 440 || (g > 100 && g > r * 1.25 && g > b * 1.5),
  )
    .filter(
      (b) =>
        b.x > w * 0.2 &&
        b.x < w * 0.8 &&
        b.y > h * 0.3 &&
        b.y < h * 0.68 &&
        b.w > w * 0.082 &&
        b.w < w * 0.12 &&
        b.h > w * 0.065,
    )
    .sort((a, b) => a.x - b.x);
  const columns: number[] = [];
  for (const b of boxes) {
    const center = b.x + b.w / 2;
    if (!columns.length || center - columns.at(-1)! > w * 0.04) columns.push(center);
  }
  if (columns.length !== 4) return;
  const pitch = (columns[3] - columns[0]) / 3;
  if (columns.some((x, i) => Math.abs(x - columns[0] - pitch * i) > pitch * 0.05)) return;
  const top = Math.min(...boxes.map((b) => b.y));
  const step = pitch * 0.625;
  const rows = Math.round((Math.max(...boxes.map((b) => b.y + b.h)) - top) / step);
  if (rows < 1 || rows > 10) return;
  const cells: (Strain | "Pass" | null)[] = [];
  const digits: ImageData[] = [];
  for (let i = 0; i < rows * 4; i++) {
    const x = Math.round(columns[i % 4]),
      y = Math.round(top + Math.floor(i / 4) * step);
    if (
      !boxes.some(
        (tile) =>
          x > tile.x &&
          x < tile.x + tile.w &&
          y + step * 0.55 >= tile.y &&
          y + step * 0.55 < tile.y + tile.h,
      )
    ) {
      cells.push(null);
      continue;
    }
    const rgb = (dx: number, dy: number) => {
      const offset = 4 * ((y + dy) * w + x + dx);
      return [data.data[offset], data.data[offset + 1], data.data[offset + 2]];
    };
    const [r, g, b] = rgb(0, Math.round(0.13 * step));
    if (r + g + b < 210) {
      cells.push(null);
      continue;
    }
    if (g > 100 && r < 140 && g > r * 1.25 && g > b * 1.5) {
      cells.push("Pass");
      continue;
    }
    // The palette is specific to this layout. Unknown tiles (including
    // doubles) invalidate the sequence instead of silently becoming a pass.
    const strain =
      b > 225 && r > 215 && b > g + 5
        ? "NT"
        : r > 235 && b < 215 && g > b + 17
          ? "D"
          : r > 235 && g < 215 && b < 215
            ? "H"
            : g > 225 && g > b + 25
              ? "C"
              : Math.max(r, g, b) < 222 && Math.min(r, g, b) > 165
                ? "S"
                : undefined;
    if (!strain) return;
    cells.push(strain);
    const digit = new ImageData(Math.round(0.44 * step), Math.round(0.78 * step));
    for (let j = 0; j < digit.height; j++)
      for (let k = 0; k < digit.width; k++) {
        const [red, green, blue] = rgb(k - Math.round(0.58 * step), j + Math.round(0.09 * step));
        const value = red + green + blue < 455 ? 0 : 255;
        const at = 4 * (j * digit.width + k);
        digit.data[at] = digit.data[at + 1] = digit.data[at + 2] = value;
        digit.data[at + 3] = 255;
      }
    digits.push(digit);
  }
  const first = cells.findIndex(Boolean);
  while (cells.length && !cells.at(-1)) cells.pop();
  if (
    !digits.length ||
    first < 0 ||
    first > 3 ||
    cells.slice(first).includes(null) ||
    cells.length - first < 4 ||
    !cells.slice(-3).every((x) => x === "Pass")
  )
    return;
  const line = new OffscreenCanvas((digits[0].width + 16) * digits.length + 16, digits[0].height + 20);
  const ctx = line.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, line.width, line.height);
  digits.forEach((d, i) => ctx.putImageData(d, 16 + i * (d.width + 16), 10));
  await ocr.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "1234567" });
  const levels = (await ocr.recognize(await line.convertToBlob())).data.text.replace(/\s/g, "");
  if (levels.length !== digits.length) return;
  const calls: string[] = [];
  let previous = -1,
    passes = 0,
    index = 0;
  for (const cell of cells.slice(first)) {
    if (passes >= 3 && (previous >= 0 || passes === 4)) return;
    if (cell === "Pass") {
      calls.push(cell);
      passes++;
      continue;
    }
    const level = Number(levels[index++]);
    const order = level * 5 + ["C", "D", "H", "S", "NT"].indexOf(cell!);
    if (!(order > previous)) return;
    calls.push(level + cell!);
    previous = order;
    passes = 0;
  }
  // Read the four seat labels independently of the footer. A red pair of
  // opposite seats marks vulnerability. Require a complete clockwise sequence.
  const header = new OffscreenCanvas(Math.round(pitch * 4), Math.round(step * 0.88));
  const hc = header.getContext("2d")!;
  const mask = hc.createImageData(header.width, header.height);
  const green = [0, 0, 0, 0],
    red = [0, 0, 0, 0];
  for (let y = 0; y < header.height; y++)
    for (let x = 0; x < header.width; x++) {
      const i = 4 * ((top - header.height - 2 + y) * w + Math.round(columns[0] - pitch / 2) + x);
      const ink = data.data[i] > 145;
      const at = 4 * (y * header.width + x);
      mask.data[at] = mask.data[at + 1] = mask.data[at + 2] = ink ? 0 : 255;
      mask.data[at + 3] = 255;
      if (ink) (data.data[i + 1] < 160 ? red : green)[Math.floor(x / pitch)]++;
    }
  hc.putImageData(mask, 0, 0);
  await ocr.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "NESW" });
  const seats = (await ocr.recognize(await header.convertToBlob())).data.text.replace(/\s/g, "");
  if (seats.length !== 4 || !"NESWNES".includes(seats)) return { calls };
  const dealer = seats[first] as Seat;
  const vulnerable = red.map((count, i) => count > green[i]);
  if (vulnerable[0] !== vulnerable[2] || vulnerable[1] !== vulnerable[3]) return { calls, dealer };
  const ns = vulnerable[seats.indexOf("N")],
    ew = vulnerable[seats.indexOf("E")];
  const vulnerability: Board["vulnerability"] = ns ? (ew ? "All" : "NS") : ew ? "EW" : "None";
  return { calls, dealer, vulnerability };
}
