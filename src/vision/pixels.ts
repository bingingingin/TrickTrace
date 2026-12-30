export interface Component {
  x: number;
  y: number;
  w: number;
  h: number;
  pixels: number[];
  label?: string;
  confidence?: number;
  rotation?: number;
  angle?: number;
  scores?: number[];
  altScores?: number[];
  symmetry?: number;
  profile?: number[];
}

export function components(data: ImageData): Component[] {
  const { width: w, height: h } = data;
  const a = data.data,
    mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = a[i * 4],
      g = a[i * 4 + 1],
      b = a[i * 4 + 2];
    mask[i] = r + g + b < 420 || (r > 100 && r > g * 1.45 && r > b * 1.35) ? 1 : 0;
  }
  const result: Component[] = [];
  const queue = new Int32Array(w * h);
  const neighbours = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const pos = y * w + x;
      if (!mask[pos]) continue;
      let head = 0,
        tail = 1;
      queue[0] = pos;
      mask[pos] = 0;
      let minX = x,
        maxX = x,
        minY = y,
        maxY = y;
      while (head < tail) {
        const p = queue[head++],
          px = p % w,
          py = Math.floor(p / w);
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
        for (const d of neighbours) {
          const n = p + d;
          if (n >= 0 && n < w * h && mask[n] && Math.abs((n % w) - px) <= 1) {
            mask[n] = 0;
            queue[tail++] = n;
          }
        }
      }
      const cw = maxX - minX + 1,
        ch = maxY - minY + 1;
      if (tail >= 12 && cw >= 3 && ch >= 3 && cw <= w * 0.075 && ch <= w * 0.075 && cw * ch < 6000)
        result.push({
          x: minX,
          y: minY,
          w: cw,
          h: ch,
          pixels: Array.from(queue.subarray(0, tail)),
        });
    }
  return result;
}
export function tensorOf(c: Component, w: number, rot = 0) {
  const source = new OffscreenCanvas(c.w, c.h),
    sc = source.getContext("2d")!,
    mask = new Uint8ClampedArray(c.w * c.h * 4);
  for (const p of c.pixels) {
    const i = (Math.floor(p / w) - c.y) * c.w + (p % w) - c.x;
    mask[i * 4] = mask[i * 4 + 1] = mask[i * 4 + 2] = mask[i * 4 + 3] = 255;
  }
  sc.putImageData(new ImageData(mask, c.w, c.h), 0, 0);
  const size = Math.ceil(Math.hypot(c.w, c.h)) + 4,
    tmp = new OffscreenCanvas(size, size),
    tc = tmp.getContext("2d")!;
  tc.translate(size / 2, size / 2);
  tc.rotate((rot * Math.PI) / 180);
  tc.drawImage(source, -c.w / 2, -c.h / 2);
  const a = tc.getImageData(0, 0, size, size).data;
  let l = size,
    t = size,
    r = 0,
    b = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (a[(y * size + x) * 4 + 3] > 64) {
        l = Math.min(l, x);
        t = Math.min(t, y);
        r = Math.max(r, x);
        b = Math.max(b, y);
      }
  const cw = r - l + 1,
    ch = b - t + 1,
    scale = 26 / Math.max(cw, ch),
    dw = Math.max(1, Math.floor(cw * scale)),
    dh = Math.max(1, Math.floor(ch * scale)),
    target = new OffscreenCanvas(32, 32),
    ctx = target.getContext("2d")!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, 32, 32);
  ctx.drawImage(tmp, l, t, cw, ch, Math.floor((32 - dw) / 2), Math.floor((32 - dh) / 2), dw, dh);
  const image = ctx.getImageData(0, 0, 32, 32);
  const tensor = new Float32Array(1024);
  for (let i = 0; i < tensor.length; i++) tensor[i] = image.data[i * 4] / 255;
  return tensor;
}

export function inverseVector(x: number, y: number, rot: number): [number, number] {
  const a = (rot * Math.PI) / 180;
  return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
}
export function colourRegions(data: ImageData, match: (r: number, g: number, b: number) => boolean) {
  const { width: w, height: h } = data,
    mask = new Uint8Array(w * h),
    queue = new Int32Array(w * h),
    boxes: { x: number; y: number; w: number; h: number; area: number }[] = [];
  for (let i = 0; i < w * h; i++)
    mask[i] = match(data.data[i * 4], data.data[i * 4 + 1], data.data[i * 4 + 2]) ? 1 : 0;
  const neighbours = [-w, -1, 1, w];
  for (let y = 1; y < h - 1; y += 2)
    for (let x = 1; x < w - 1; x += 2) {
      const start = y * w + x;
      if (!mask[start]) continue;
      let head = 0,
        tail = 1,
        minX = x,
        maxX = x,
        minY = y,
        maxY = y;
      queue[0] = start;
      mask[start] = 0;
      while (head < tail) {
        const p = queue[head++],
          px = p % w,
          py = Math.floor(p / w);
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
        for (const d of neighbours) {
          const n = p + d;
          if (n >= 0 && n < w * h && mask[n] && Math.abs((n % w) - px) <= 1) {
            mask[n] = 0;
            queue[tail++] = n;
          }
        }
      }
      if (tail > 80)
        boxes.push({
          x: minX,
          y: minY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          area: tail,
        });
    }
  return boxes;
}
