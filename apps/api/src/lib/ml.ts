import type { Category } from "@fixmyjilla/shared";
import { config } from "../config.ts";

export interface ImageAnalysis {
  embedding: number[];
  scores: { category: Category; confidence: number }[];
  /** false: unlike the training data, or not confident enough to suggest. */
  accepted: boolean;
}

async function call<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const res = await fetch(config.ML_URL + path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`ml ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const ml = {
  analyze(image: Buffer, timeoutMs = 8000) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(image)], { type: "image/webp" }), "photo.webp");
    return call<ImageAnalysis>("/v1/images/analyze", { method: "POST", body: form }, timeoutMs);
  },
  async blurFaces(image: Buffer) {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(image)], { type: "image/webp" }), "photo.webp");
    const res = await fetch(`${config.ML_URL}/v1/images/blur-faces`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`ml blur-faces answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
  async embedText(text: string) {
    return (await call<{ embedding: number[] }>("/v1/text/embed", json({ text }), 3000)).embedding;
  },
  hotspots(points: { lat: number; lng: number }[]) {
    return call<{ labels: number[] }>("/v1/hotspots", json({ points, radius_m: 350, min_points: 4 }), 5000);
  },
};

export const toVector = (v: number[]) => `[${v.join(",")}]`;
