import "./styles.css";
import { analyzeGrid, evenGrid, type GridSpec } from "./detect";
import { computeRects, cropCells, type CroppedCell } from "./crop";
import { packZip } from "./zip";
import { askGemini, MODELS } from "./gemini";
import { loadSettings, saveSettings, type OutputFormat, type Settings } from "./settings";

const el = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as unknown as T;

interface State {
  bitmap: ImageBitmap | null;
  baseName: string;
  detected: GridSpec | null;
  xBreaks: number[];
  yBreaks: number[];
  urls: string[];
  busy: boolean;
}

const state: State = {
  bitmap: null,
  baseName: "collage",
  detected: null,
  xBreaks: [],
  yBreaks: [],
  urls: [],
  busy: false,
};

let settings: Settings = loadSettings();

boot();

function boot(): void {
  el<HTMLInputElement>("file").addEventListener("change", (event) => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void loadFile(file);
  });

  // A long press on the picture used to open Android's image sheet instead of
  // dragging the line under the finger.
  const frame = el("frame");
  // (no touchstart preventDefault here: it cancels the pointer stream and the
  // drag stops halfway. The canvas has no native image sheet to open anyway.)
  frame.addEventListener("contextmenu", (event) => event.preventDefault());

  el("settingsBtn").addEventListener("click", openSettings);
  el("saveSettings").addEventListener("click", commitSettings);
  el("forgetKey").addEventListener("click", () => {
    el<HTMLInputElement>("apiKey").value = "";
    settings = { ...settings, apiKey: "" };
    saveSettings(settings);
    setStatus("Key removed from this browser.");
  });

  el("colsMinus").addEventListener("click", () => {
    state.xBreaks = removeNearest(state.xBreaks);
    render();
  });
  el("colsPlus").addEventListener("click", () => {
    state.xBreaks = addWidest(state.xBreaks);
    render();
  });
  el("rowsMinus").addEventListener("click", () => {
    state.yBreaks = removeNearest(state.yBreaks);
    render();
  });
  el("rowsPlus").addEventListener("click", () => {
    state.yBreaks = addWidest(state.yBreaks);
    render();
  });

  el<HTMLSelectElement>("format").addEventListener("change", (event) => {
    settings = { ...settings, format: (event.target as HTMLSelectElement).value as OutputFormat };
    saveSettings(settings);
    el("qualityField").hidden = settings.format === "png";
  });

  const quality = el<HTMLInputElement>("quality");
  quality.addEventListener("input", () => {
    settings = { ...settings, quality: Number(quality.value) };
    el("qualityOut").textContent = quality.value;
  });
  quality.addEventListener("change", () => saveSettings(settings));

  el("splitBtn").addEventListener("click", () => void split());
  el("aiBtn").addEventListener("click", () => void checkWithGemini());
  el("aiApply").addEventListener("click", applyAiGrid);

  document.addEventListener("dragover", (event) => {
    event.preventDefault();
    el("drop").classList.add("isOver");
  });
  document.addEventListener("dragleave", () => el("drop").classList.remove("isOver"));
  document.addEventListener("drop", (event) => {
    event.preventDefault();
    el("drop").classList.remove("isOver");
    const file = event.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  });
  document.addEventListener("paste", (event) => {
    const item = Array.from(event.clipboardData?.items ?? []).find((i) =>
      i.type.startsWith("image/"),
    );
    const file = item?.getAsFile();
    if (file) void loadFile(file);
  });

  el<HTMLSelectElement>("model").innerHTML = MODELS.map(
    (id) => `<option value="${id}">${labelForModel(id)}</option>`,
  ).join("");

  applySettingsToForm();
  updateDetectLine();

  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
}

function labelForModel(id: string): string {
  return id === "gemini-2.5-flash-lite" ? "Gemini 2.5 Flash Lite (cheaper)" : "Gemini 2.5 Flash";
}

async function openSettings(): Promise<void> {
  applySettingsToForm();
  el<HTMLDialogElement>("settings").showModal();
}

function applySettingsToForm(): void {
  el<HTMLInputElement>("apiKey").value = settings.apiKey;
  el<HTMLSelectElement>("model").value = settings.model;
  el<HTMLSelectElement>("format").value = settings.format;
  const quality = el<HTMLInputElement>("quality");
  quality.value = String(settings.quality);
  el("qualityOut").textContent = String(settings.quality);
  el("qualityField").hidden = settings.format === "png";
}

function commitSettings(): void {
  const key = el<HTMLInputElement>("apiKey").value.trim();
  const model = el<HTMLSelectElement>("model").value;
  settings = { ...settings, apiKey: key, model };
  saveSettings(settings);
  setStatus(key ? "Key saved. It stays in this browser." : "Settings saved.");
}

const PREVIEW_EDGE = 1400;

function showPreview(bitmap: ImageBitmap): void {
  const preview = el<HTMLCanvasElement>("preview");
  const scale = Math.min(1, PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height));
  preview.width = Math.max(1, Math.round(bitmap.width * scale));
  preview.height = Math.max(1, Math.round(bitmap.height * scale));

  const context = preview.getContext("2d");
  if (context) {
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, preview.width, preview.height);
  }

  // give the frame the image's shape so the cut lines line up even before the
  // picture has painted (and so a failed preview cannot collapse it)
  el("frame").style.aspectRatio = `${bitmap.width} / ${bitmap.height}`;
}

async function loadFile(file: File): Promise<void> {
  if (!file.type.startsWith("image/")) {
    setStatus("That file is not an image.", true);
    return;
  }

  setStatus("Reading the image.");
  try {
    const bitmap = await createImageBitmap(file);
    state.bitmap = bitmap;
    state.baseName =
      file.name
        .replace(/\.[^.]+$/, "")
        .replace(/[^\w-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "collage";

    // Paint the preview from the bitmap that is already decoded. Giving the
    // <img> the original file meant the browser decoded the full photo a second
    // time, which on a phone runs out of memory and leaves a blank frame.
    showPreview(bitmap);

    const spec = analyzeGrid(bitmap);
    state.detected = spec;
    state.xBreaks = spec.xBreaks.slice();
    state.yBreaks = spec.yBreaks.slice();

    el("drop").hidden = true;
    el("work").hidden = false;
    clearResults();
    render();

    setStatus(
      spec.cols * spec.rows > 1
        ? `Found ${spec.cols} columns and ${spec.rows} rows.`
        : "No grid found. Set the columns and rows by hand, or ask Gemini.",
    );
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "That image could not be read.", true);
  }
}

function render(): void {
  const cols = state.xBreaks.length + 1;
  const rows = state.yBreaks.length + 1;
  el("count").textContent = String(cols * rows);
  el("colsOut").textContent = String(cols);
  el("rowsOut").textContent = String(rows);

  const bitmap = state.bitmap;
  if (bitmap) {
    const cellW = Math.round(bitmap.width / cols);
    const cellH = Math.round(bitmap.height / rows);
    el("dims").textContent =
      `${bitmap.width} × ${bitmap.height} source, about ${cellW} × ${cellH} per image`;
  }

  renderOverlay();
  el<HTMLButtonElement>("splitBtn").disabled = state.busy;
  updateDetectLine();
}

function updateDetectLine(): void {
  const spec = state.detected;
  const line = el("detectLine");
  if (!spec) {
    line.textContent = "";
    return;
  }
  const pct = Math.round(spec.confidence * 100);
  line.textContent =
    spec.cols * spec.rows > 1
      ? `Detector: ${spec.cols} × ${spec.rows}, ${pct}% sure.`
      : "Detector: no gutters visible.";
}

function renderOverlay(): void {
  const overlay = el("overlay");
  overlay.textContent = "";
  state.xBreaks.forEach((value, index) => overlay.appendChild(makeLine("v", index, value)));
  state.yBreaks.forEach((value, index) => overlay.appendChild(makeLine("h", index, value)));
}

function makeLine(axis: "v" | "h", index: number, value: number): HTMLElement {
  const node = document.createElement("div");
  node.className = `line ${axis}`;
  node.style[axis === "v" ? "left" : "top"] = `${value * 100}%`;
  node.setAttribute("role", "slider");
  node.setAttribute("aria-label", axis === "v" ? "Column line" : "Row line");
  node.addEventListener("pointerdown", (event) => startDrag(event, axis, index, node));
  return node;
}

function startDrag(event: PointerEvent, axis: "v" | "h", index: number, node: HTMLElement): void {
  event.preventDefault();
  node.setPointerCapture(event.pointerId);
  const frame = el("frame").getBoundingClientRect();
  const breaks = axis === "v" ? state.xBreaks : state.yBreaks;

  const move = (ev: PointerEvent) => {
    const raw =
      axis === "v"
        ? (ev.clientX - frame.left) / frame.width
        : (ev.clientY - frame.top) / frame.height;
    const lower = index === 0 ? 0 : breaks[index - 1];
    const upper = index === breaks.length - 1 ? 1 : breaks[index + 1];
    breaks[index] = Math.min(upper - 0.01, Math.max(lower + 0.01, raw));
    node.style[axis === "v" ? "left" : "top"] = `${breaks[index] * 100}%`;
    const cols = state.xBreaks.length + 1;
    const rows = state.yBreaks.length + 1;
    el("count").textContent = String(cols * rows);
  };

  const finish = () => {
    node.removeEventListener("pointermove", move);
    node.removeEventListener("pointerup", finish);
    node.removeEventListener("pointercancel", finish);
    render();
  };

  node.addEventListener("pointermove", move);
  node.addEventListener("pointerup", finish);
  node.addEventListener("pointercancel", finish);
}

function addWidest(breaks: number[]): number[] {
  const points = [0, ...breaks, 1];
  let widest = -1;
  let at = 0.5;
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1] - points[i];
    if (gap > widest) {
      widest = gap;
      at = (points[i] + points[i + 1]) / 2;
    }
  }
  return [...breaks, at].sort((a, b) => a - b);
}

function removeNearest(breaks: number[]): number[] {
  if (breaks.length === 0) return breaks;
  let index = 0;
  let best = Infinity;
  breaks.forEach((value, i) => {
    const distance = Math.abs(value - 0.5);
    if (distance < best) {
      best = distance;
      index = i;
    }
  });
  return breaks.filter((_, i) => i !== index);
}

async function split(): Promise<void> {
  const bitmap = state.bitmap;
  if (!bitmap || state.busy) return;

  const rects = computeRects(bitmap.width, bitmap.height, state.xBreaks, state.yBreaks);
  if (rects.length > 400) {
    setStatus("That is more than 400 images. Remove a few lines.", true);
    return;
  }

  state.busy = true;
  render();

  try {
    const { cells, scaled } = await cropCells(
      bitmap,
      rects,
      settings.format,
      settings.quality,
      (done, total) => setStatus(`Cutting image ${done} of ${total}.`),
    );

    setStatus("Packing the zip.");
    const files: Record<string, Uint8Array> = {};
    for (const cell of cells) {
      files[`${state.baseName}-${cell.name}`] = new Uint8Array(await cell.blob.arrayBuffer());
    }
    const bytes = await packZip(files, settings.format === "png" ? 6 : 0);
    const zipBlob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/zip" });

    clearResults();
    showResults(cells, zipBlob);

    const sizeMb = (zipBlob.size / 1048576).toFixed(1);
    setStatus(
      `Done. ${cells.length} images, ${sizeMb} MB${scaled ? ". One cell was over the canvas limit, so it came out slightly smaller" : ""}.`,
    );
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Splitting failed.", true);
  } finally {
    state.busy = false;
    render();
  }
}

function showResults(cells: CroppedCell[], zipBlob: Blob): void {
  const results = el("results");
  results.hidden = false;

  const zipName = `${state.baseName}-split.zip`;
  const url = URL.createObjectURL(zipBlob);
  state.urls.push(url);
  const link = el<HTMLAnchorElement>("zipLink");
  link.href = url;
  link.download = zipName;
  link.textContent = `Download ${zipName}`;

  const shareButton = el<HTMLButtonElement>("shareBtn");
  const shareFile = new File([zipBlob], zipName, { type: "application/zip" });
  const canShare =
    typeof navigator.canShare === "function" && navigator.canShare({ files: [shareFile] });
  shareButton.hidden = !canShare;
  shareButton.onclick = () => {
    void navigator.share({ files: [shareFile] }).catch(() => {
      setStatus("The share sheet was closed. Use the download link instead.");
    });
  };

  const grid = el("cells");
  grid.textContent = "";
  for (const cell of cells) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cell";

    const image = document.createElement("img");
    const cellUrl = URL.createObjectURL(cell.blob);
    state.urls.push(cellUrl);
    image.src = cellUrl;
    image.alt = `${state.baseName}-${cell.name}`;
    image.loading = "lazy";

    const label = document.createElement("span");
    label.textContent = cell.name;

    button.append(image, label);
    button.addEventListener("click", () => downloadBlob(cell.blob, `${state.baseName}-${cell.name}`));
    grid.appendChild(button);
  }
}

function clearResults(): void {
  el("results").hidden = true;
  el("cells").textContent = "";
  // only the generated result URLs are revoked; the preview is a canvas
  for (const url of state.urls) URL.revokeObjectURL(url);
  state.urls = [];
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function checkWithGemini(): Promise<void> {
  const bitmap = state.bitmap;
  if (!bitmap) return;

  if (!settings.apiKey) {
    setStatus("Add a Gemini API key first.", true);
    await openSettings();
    return;
  }

  const button = el<HTMLButtonElement>("aiBtn");
  button.disabled = true;
  el("aiLine").textContent = "Asking Gemini.";
  el("aiApply").hidden = true;

  try {
    const image = await shrinkForAi(bitmap);
    const answer = await askGemini({ apiKey: settings.apiKey, model: settings.model, image });
    const apply = el<HTMLButtonElement>("aiApply");
    apply.dataset.cols = String(answer.cols);
    apply.dataset.rows = String(answer.rows);
    apply.hidden = false;

    const detector = state.detected;
    const agrees = detector ? detector.cols === answer.cols && detector.rows === answer.rows : false;
    el("aiLine").textContent =
      `Gemini sees ${answer.cols} × ${answer.rows}` +
      (agrees ? ", same as the detector." : ", which differs from the detector.") +
      (answer.notes ? ` ${answer.notes}` : "");
  } catch (error) {
    el("aiLine").textContent = error instanceof Error ? error.message : "Gemini call failed.";
  } finally {
    button.disabled = false;
  }
}

function applyAiGrid(): void {
  const button = el<HTMLButtonElement>("aiApply");
  const cols = Number(button.dataset.cols ?? 1);
  const rows = Number(button.dataset.rows ?? 1);
  if (!cols || !rows) return;
  const spec = evenGrid(cols, rows, 1);
  state.xBreaks = spec.xBreaks;
  state.yBreaks = spec.yBreaks;
  render();
  setStatus(`Using ${cols} × ${rows}. Drag the lines if they are off.`);
}

async function shrinkForAi(bitmap: ImageBitmap): Promise<Blob> {
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser would not give the app a canvas.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not prepare the image."))),
      "image/jpeg",
      0.85,
    );
  });
}

function setStatus(message: string, isError = false): void {
  const node = el("status");
  node.textContent = message;
  node.classList.toggle("isError", isError);
}
