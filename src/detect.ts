export interface GridSpec {
  cols: number;
  rows: number;
  /** Normalised positions (0..1) of the vertical separators. */
  xBreaks: number[];
  /** Normalised positions (0..1) of the horizontal separators. */
  yBreaks: number[];
  confidence: number;
}

/** Long edge of the image used for analysis. Output crops never use this scale. */
const ANALYSIS_EDGE = 1000;

/**
 * How much quieter than its neighbours a column has to be to count as a gutter.
 * A gutter is close to zero energy, so these are generous.
 */
const FLATNESS_RATIOS = [0.15, 0.22, 0.3];

/**
 * Finds the gutters of a collage. A gutter is a band of columns (or rows) with
 * almost no pixel-to-pixel variation, because the gap between two photos is flat.
 * Positions come back as fractions of the full image, so the pixels that get
 * cropped later are taken from the original file at full resolution.
 */
export function analyzeGrid(bitmap: ImageBitmap): GridSpec {
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(8, Math.round(bitmap.width * scale));
  const h = Math.max(8, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return evenGrid(1, 1, 0);
  ctx.drawImage(bitmap, 0, 0, w, h);

  const pixels = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    gray[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
  }

  const columns = new Float32Array(w);
  for (let x = 0; x < w - 1; x++) {
    let sum = 0;
    for (let y = 0; y < h; y++) {
      const i = y * w + x;
      sum += Math.abs(gray[i + 1] - gray[i]);
    }
    columns[x] = sum / h;
  }
  columns[w - 1] = columns[w - 2] ?? 0;

  const rows = new Float32Array(h);
  for (let y = 0; y < h - 1; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      sum += Math.abs(gray[i + w] - gray[i]);
    }
    rows[y] = sum / w;
  }
  rows[h - 1] = rows[h - 2] ?? 0;

  const vertical = findBreaks(smooth(columns), w);
  const horizontal = findBreaks(smooth(rows), h);

  return {
    cols: vertical.breaks.length + 1,
    rows: horizontal.breaks.length + 1,
    xBreaks: vertical.breaks,
    yBreaks: horizontal.breaks,
    confidence: Math.min(vertical.confidence, horizontal.confidence),
  };
}

export function evenGrid(cols: number, rows: number, confidence: number): GridSpec {
  return {
    cols,
    rows,
    xBreaks: spread(cols),
    yBreaks: spread(rows),
    confidence,
  };
}

function spread(count: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < count; i++) out.push(i / count);
  return out;
}

function smooth(input: Float32Array): Float32Array {
  const out = new Float32Array(input.length);
  const radius = 2;
  for (let i = 0; i < input.length; i++) {
    let sum = 0;
    let n = 0;
    for (let k = i - radius; k <= i + radius; k++) {
      if (k < 0 || k >= input.length) continue;
      sum += input[k];
      n++;
    }
    out[i] = sum / n;
  }
  return out;
}

function rollingMean(input: Float32Array, radius: number): Float32Array {
  const prefix = new Float64Array(input.length + 1);
  for (let i = 0; i < input.length; i++) prefix[i + 1] = prefix[i] + input[i];

  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const from = Math.max(0, i - radius);
    const to = Math.min(input.length - 1, i + radius);
    out[i] = (prefix[to + 1] - prefix[from]) / (to - from + 1);
  }
  return out;
}

interface BreakResult {
  breaks: number[];
  score: number;
  confidence: number;
}

/**
 * Compares each position with the energy around it rather than with the whole
 * image, so a photo with one very sharp edge cannot hide the gutters. A
 * separator also has to be sharply quieter than its neighbours: that rejects a
 * smooth area (open sky, a plain wall) where every column is calm.
 */
function findBreaks(profile: Float32Array, length: number): BreakResult {
  let peak = 0;
  for (let i = 0; i < profile.length; i++) {
    if (profile[i] > peak) peak = profile[i];
  }
  if (peak <= 0.5) return { breaks: [], score: 0, confidence: 0 };

  const localRadius = Math.max(4, Math.round(0.07 * length));
  const local = rollingMean(profile, localRadius);
  const contrastRadius = Math.max(4, Math.round(0.06 * length));

  let best: BreakResult = { breaks: [], score: 0, confidence: 0 };

  for (const ratio of FLATNESS_RATIOS) {
    const bands: Array<[number, number]> = [];
    let start = -1;

    for (let i = 0; i < length; i++) {
      const flat = local[i] > 0.75 && profile[i] <= ratio * local[i];
      if (flat && start < 0) start = i;
      if (start >= 0 && (!flat || i === length - 1)) {
        bands.push([start, flat ? i : i - 1]);
        start = -1;
      }
    }

    const candidates: Array<{ pos: number; index: number }> = [];
    for (const [from, to] of bands) {
      const width = to - from + 1;
      const atStart = from === 0;
      const atEnd = to === length - 1;
      // Position is the middle of the band; the index has to stay inside the
      // band or a one-pixel separator gets tested against its loud neighbour.
      const centre = Math.min(to, Math.max(from, Math.floor((from + to) / 2)));

      if (atStart || atEnd) {
        // A flat margin at the edge is a border, not a separator. Cut just inside it.
        if (width / length > 0.14) continue;
        const edge = atStart ? to + 1 : from - 1;
        const pos = edge / length;
        if (pos > 0.02 && pos < 0.98) candidates.push({ pos, index: edge });
        continue;
      }

      // A band wider than a fifth of the image is an empty area, not a gutter.
      if (width / length > 0.2) continue;
      candidates.push({ pos: (from + to + 1) / 2 / length, index: centre });
    }

    const cuts = candidates
      .filter(({ index }) => {
        let around = 0;
        for (
          let i = Math.max(0, index - contrastRadius);
          i <= Math.min(length - 1, index + contrastRadius);
          i++
        ) {
          if (profile[i] > around) around = profile[i];
        }
        return around === 0 || profile[index] <= 0.35 * around;
      })
      .map(({ pos }) => pos);

    if (cuts.length === 0) continue;

    const points = [0, ...cuts, 1];
    const gaps: number[] = [];
    for (let i = 0; i < points.length - 1; i++) gaps.push(points[i + 1] - points[i]);

    const mean = 1 / gaps.length;
    const variance = gaps.reduce((sum, g) => sum + (g - mean) ** 2, 0) / gaps.length;
    const spreadRatio = Math.sqrt(variance) / mean;
    if (Math.min(...gaps) < 0.035) continue;

    const uniformity = Math.max(0, 1 - spreadRatio * 1.8);
    const score = gaps.length * uniformity;

    if (score > best.score) {
      best = {
        breaks: cuts,
        score,
        confidence: Math.min(1, uniformity * 0.9 + cuts.length * 0.05),
      };
    }
  }

  return best;
}
