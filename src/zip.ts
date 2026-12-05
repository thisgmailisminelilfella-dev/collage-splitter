import { zip } from "fflate";

/**
 * JPEGs are already compressed, so deflating them costs time and saves nothing.
 * PNGs still benefit, so the caller picks the level.
 */
export function packZip(files: Record<string, Uint8Array>, level: 0 | 6): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    zip(files, { level }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });
}
