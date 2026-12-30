import type { Board, Card, Seat } from "../core/types";
export interface Candidate {
  card: Card;
  seat: Seat;
  confidence: number;
  box: [number, number, number, number];
}
export interface Recognition {
  board: Board;
  candidates: Candidate[];
  warnings: string[];
  layout: string;
}

type Progress = (n: number) => void;
const abortError = () => new DOMException("Aborted", "AbortError");

export class VisionClient {
  private worker?: Worker;
  private idle?: ReturnType<typeof setTimeout>;
  private current?: AbortController;

  constructor(
    private readonly create = () =>
      new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" }),
  ) {}

  private release() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = undefined;
  }

  cancel() {
    this.current?.abort();
  }

  dispose() {
    this.cancel();
    this.release();
  }

  async run(file: File, progress: Progress): Promise<Recognition> {
    this.cancel();
    if (file.size > 20 * 1024 * 1024) throw Error("图片超过 20 MB，请先缩小图片");
    const job = (this.current = new AbortController());
    try {
      const bitmap = await createImageBitmap(file);
      if (job.signal.aborted) {
        bitmap.close();
        throw abortError();
      }
      if (bitmap.width * bitmap.height > 32e6) {
        bitmap.close();
        throw Error("图片像素过大，请缩小到 3200 像素以内");
      }
      clearTimeout(this.idle);
      try {
        const worker = (this.worker ??= this.create());
        return await new Promise<Recognition>((resolve, reject) => {
          let lastProgress = -1;
          const timer = setTimeout(() => fail(Error("识牌超时，请缩小图片重试")), 180000);
          const abort = () => fail(abortError());
          const finish = () => {
            clearTimeout(timer);
            job.signal.removeEventListener("abort", abort);
            worker.onmessage = worker.onerror = worker.onmessageerror = null;
          };
          const fail = (err: Error) => {
            finish();
            this.release();
            reject(err);
          };
          job.signal.addEventListener("abort", abort, { once: true });
          worker.onerror = (e) => fail(Error(e.message || "识牌模块无法加载"));
          worker.onmessageerror = () => fail(Error("识牌模块无法加载"));
          worker.onmessage = ({ data }) => {
            if (job.signal.aborted) return;
            if (data.progress !== undefined) {
              if (data.progress > lastProgress) progress((lastProgress = data.progress));
              return;
            }
            if (data.error || !data.result) return fail(Error(data.error || "识牌模块无法加载"));
            finish();
            this.idle = setTimeout(() => this.release(), 60000);
            resolve(data.result);
          };
          try {
            worker.postMessage({ bitmap }, [bitmap]);
          } catch (err) {
            fail(err as Error);
          }
        });
      } finally {
        bitmap.close();
      }
    } finally {
      if (this.current === job) this.current = undefined;
    }
  }
}

const client = new VisionClient();
export const recognize = (file: File, progress: Progress) => client.run(file, progress);
export const cancelRecognition = () => client.cancel();
export const disposeRecognition = () => client.dispose();
