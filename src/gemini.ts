export const MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash"] as const;

export interface AiGrid {
  cols: number;
  rows: number;
  notes?: string;
}

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

const PROMPT = [
  "This image is a photo collage: several separate photos arranged in a regular grid,",
  "usually with thin gaps between them.",
  "Count the columns and the rows of separate photos.",
  "Return only the counts. If it is a single photo, return 1 and 1.",
].join(" ");

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    cols: { type: "INTEGER", description: "Number of columns of separate photos" },
    rows: { type: "INTEGER", description: "Number of rows of separate photos" },
    notes: {
      type: "STRING",
      description: "One short sentence about what makes the layout ambiguous, if anything",
    },
  },
  required: ["cols", "rows"],
  propertyOrdering: ["cols", "rows", "notes"],
};

export async function askGemini(options: {
  apiKey: string;
  model: string;
  image: Blob;
}): Promise<AiGrid> {
  const base64 = await blobToBase64(options.image);

  const response = await fetch(`${ENDPOINT}/${options.model}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": options.apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: PROMPT },
            { inline_data: { mime_type: "image/jpeg", data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    if (response.status === 429) {
      throw new Error("Gemini is out of quota for this key. Pick the other model, or wait.");
    }
    throw new Error(`Gemini said ${response.status}. ${detail}`);
  }

  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini returned no answer.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Gemini's answer was not readable JSON.");
  }

  const grid = parsed as Partial<AiGrid>;
  const cols = clampCount(grid.cols);
  const rows = clampCount(grid.rows);
  if (!cols || !rows) throw new Error("Gemini did not return usable counts.");

  return { cols, rows, notes: typeof grid.notes === "string" ? grid.notes : undefined };
}

function clampCount(value: unknown): number {
  const n = typeof value === "number" ? Math.round(value) : 0;
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.min(40, n);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
