export type OutputFormat = "jpg" | "png";

export interface Settings {
  apiKey: string;
  model: string;
  format: OutputFormat;
  quality: number;
}

const STORAGE_KEY = "collage-splitter.settings.v1";

const DEFAULTS: Settings = {
  apiKey: "",
  model: "gemini-2.5-flash-lite",
  format: "jpg",
  quality: 92,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : DEFAULTS.apiKey,
      model: typeof parsed.model === "string" ? parsed.model : DEFAULTS.model,
      format: parsed.format === "png" ? "png" : "jpg",
      quality:
        typeof parsed.quality === "number" && parsed.quality >= 60 && parsed.quality <= 100
          ? parsed.quality
          : DEFAULTS.quality,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing can refuse writes. The app still works for this session.
  }
}
