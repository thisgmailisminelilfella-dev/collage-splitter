import type { OutputFormat } from "./settings";

export interface CellRect {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CroppedCell {
  name: string;
  row: number;
  col: number;
  width: number;
  height: number;
  blob: Blob;
}

/** Safari refuses to draw into a canvas larger than this many pixels. */
const MAX_CANVAS_AREA = 16_000_000;

export function computeRects(
  width: number,
  height: number,
  xBreaks: number[],
  yBreaks: number[],
): CellRect[] {
  const xs = [0, ...xBreaks.map((v) => Math.round(v * width)), width];
  const ys = [0, ...yBreaks.map((v) => Math.round(v * height)), height];
  const rects: CellRect[] = [];

  for (let row = 0; row < ys.length - 1; row++) {
    for (let col = 0; col < xs.length - 1; col++) {
      const x = xs[col];
      const y = ys[row];
      rects.push({
        row,
        col,
        x,
        y,
        w: Math.max(1, xs[col + 1] - x),
        h: Math.max(1, ys[row + 1] - y),
      });
    }
  }

  return rects;
}

export async function cropCells(
  bitmap: ImageBitmap,
  rects: CellRect[],
  format: OutputFormat,
  quality: number,
  onProgress: (done: number, total: number) => void,
): Promise<{ cells: CroppedCell[]; scaled: boolean }> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser would not give the app a canvas.");

  const mime = format === "png" ? "image/png" : "image/jpeg";
  const extension = format === "png" ? "png" : "jpg";
  const cells: CroppedCell[] = [];
  let scaled = false;

  for (const rect of rects) {
    let outW = rect.w;
    let outH = rect.h;

    if (outW * outH > MAX_CANVAS_AREA) {
      const factor = Math.sqrt(MAX_CANVAS_AREA / (outW * outH));
      outW = Math.floor(outW * factor);
      outH = Math.floor(outH * factor);
      scaled = true;
    }

    canvas.width = outW;
    canvas.height = outH;
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, outW, outH);

    const blob = await toBlob(canvas, mime, format === "png" ? undefined : quality / 100);
    cells.push({
      name: `r${rect.row + 1}c${rect.col + 1}.${extension}`,
      row: rect.row,
      col: rect.col,
      width: outW,
      height: outH,
      blob,
    });

    onProgress(cells.length, rects.length);
    // Let the browser paint the progress text between cells.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { cells, scaled };
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The browser could not encode one of the crops."));
      },
      mime,
      quality,
    );
  });
}
