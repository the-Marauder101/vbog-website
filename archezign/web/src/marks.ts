// A picture's fingerprint: worked out on the phone by plain arithmetic, no AI and nothing sent anywhere.
// The picture is averaged down to 32 rows of 33 greys. For each neighbouring pair we keep: gets lighter, gets darker, or about the same.
// Saving, resizing or forwarding a picture hardly changes that pattern. Photographing the paper again does, so a retake is
// caught by comparing the bill's details instead (duplicatesOf in ledger.ts).
const N = 32, FLAT = 4;                // greys closer than FLAT count as the same, so blank paper and desk add no noise
const SAME = 0.1;                      // measured: the same picture re-saved is under 0.05, two photos of different bills over 0.19

export function markOfPixels(rgba: Uint8ClampedArray, w: number, h: number): string {
  const sum = new Float64Array(N * (N + 1)), count = new Float64Array(N * (N + 1));
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y * N) / h) * (N + 1);
    for (let x = 0; x < w; x++) {
      const at = row + Math.floor((x * (N + 1)) / w), i = (y * w + x) * 4;
      sum[at] += rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114; count[at]++;
    }
  }
  const bits = new Uint8Array((N * N * 2) / 8);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const i = r * (N + 1) + c, step = sum[i + 1] / (count[i + 1] || 1) - sum[i] / (count[i] || 1), k = r * N + c;
    if (step > FLAT) bits[k >> 3] |= 1 << (k & 7);
    if (step < -FLAT) bits[(N * N + k) >> 3] |= 1 << (k & 7);
  }
  return `p1:${btoa(String.fromCharCode(...bits))}`;
}

const ones = (n: number) => { let c = 0; for (; n; n &= n - 1) c++; return c; };
const POP = Uint8Array.from({ length: 256 }, (_, n) => ones(n));

/** 0 is the same pattern, 1 has nothing in common. Files that are not pictures must be exactly the same file. */
export function markDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.startsWith("p1:") || !b.startsWith("p1:")) return 1;
  const x = atob(a.slice(3)), y = atob(b.slice(3));
  let differ = 0, all = 0;
  for (let i = 0; i < x.length; i++) { const p = x.charCodeAt(i), q = y.charCodeAt(i); differ += POP[p ^ q]; all += POP[p] + POP[q]; }
  return all < 100 ? 1 : differ / all;  // almost no pattern (a black or blurred picture) says nothing
}
export const samePicture = (a: string, b: string) => !!a && !!b && markDistance(a, b) <= SAME;

/** Empty when the picture cannot be opened: the bill is still saved, only without this check. */
export async function markOf(file: Blob): Promise<string> {
  try {
    if (!file.type.startsWith("image/")) {
      const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
      return `f1:${btoa(String.fromCharCode(...sha))}`;
    }
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    return markOfPixels(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  } catch { return ""; }
}
