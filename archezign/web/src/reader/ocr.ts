// Text reading on the phone itself (PaddleOCR, Apache-2.0). The photo goes nowhere: the reader's files are static
// files of this app, kept by the service worker after the first download (about 40 MB).
import { PaddleOCR } from "@paddleocr/paddleocr-js";
import type { Box } from "./parse";

const MAX_SIDE = 2000;                    // the reader gains nothing past this
const FILES = "assets/reader/v1/";        // under assets/, so cached for good: use a new folder name when the files change

let ready: ReturnType<typeof PaddleOCR.create> | undefined;

export function loadReader() {
  const at = (p: string) => new URL(FILES + p, document.baseURI).href;
  ready ??= PaddleOCR.create({
    textDetectionModelName: "PP-OCRv6_small_det",
    textDetectionModelAsset: { url: at("det.tar") },
    textRecognitionModelName: "PP-OCRv6_small_rec",
    textRecognitionModelAsset: { url: at("rec.tar") },
    worker: true,                         // the screen stays usable while a bill is being read
    ortOptions: {
      backend: "wasm",
      wasmPaths: at("ort/"),
      numThreads: self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1,
      simd: true,
    },
  }).catch((e: unknown) => {
    ready = undefined;                    // no signal, say: the next bill tries again
    throw e;
  });
  return ready;
}

/** Every piece of text on the photo, turned by quarterTurns first. */
export async function readText(photo: Blob, quarterTurns = 0): Promise<Box[]> {
  const bmp = await createImageBitmap(photo, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = quarterTurns % 2 ? [h, w] : [w, h];
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(bmp, -w / 2, -h / 2, w, h);
  bmp.close();
  const [result] = await (await loadReader()).predict(canvas, { textRecScoreThresh: 0.3 });
  return result.items.map(({ text, score, poly }) => ({
    text, score,
    poly: Array.from(poly as Iterable<number[] | { x: number; y: number }>, (p) => (Array.isArray(p) ? p : [p.x, p.y])),
  }));
}
