import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { DashboardError } from "../dashboard/read-model";

export const NATIVE_DIMENSIONS = 384;
export const STORED_DIMENSIONS = 1536;
export const MODEL_ID = "Xenova/all-MiniLM-L6-v2";
export const MODEL_REVISION = "751bff37182d3f1213fa05d7196b954e230abad9";
export const MODEL_KEY = `${MODEL_ID}@${MODEL_REVISION}:transformers-4.3.1:q8:mean:224-32:8:v1`;
export type EmbeddingOutput = { vector: number[]; limited: boolean };
export type EmbeddingClient = { embed(text: string): Promise<EmbeddingOutput> };

function validVector(value: number[]) {
  if (!value.length || value.some((item) => !Number.isFinite(item))) throw new Error("Invalid embedding values.");
  const norm = Math.hypot(...value);
  if (!Number.isFinite(norm) || norm === 0) throw new Error("Invalid embedding norm.");
  return norm;
}
export function normalizeEmbedding(value: number[]) {
  if (value.length !== NATIVE_DIMENSIONS) throw new Error("Incompatible native embedding dimensions.");
  const norm = validVector(value);
  return value.map((item) => item / norm);
}
export function toStoredEmbedding(value: number[]) {
  return [...normalizeEmbedding(value), ...Array<number>(STORED_DIMENSIONS - NATIVE_DIMENSIONS).fill(0)];
}
export function cosineSimilarity(a: number[], b: number[]) {
  if (a.length !== b.length) throw new Error("Incompatible embedding dimensions.");
  const norm = validVector(a) * validVector(b);
  return Math.max(-1, Math.min(1, a.reduce((sum, value, index) => sum + value * b[index], 0) / norm));
}

let instance: Promise<FeatureExtractionPipeline> | undefined;
async function extractor() {
  if (!instance) instance = (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = join(tmpdir(), "placement-semantic-models");
    env.allowLocalModels = false;
    return pipeline("feature-extraction", MODEL_ID, { revision: MODEL_REVISION, dtype: "q8", device: "cpu" });
  })().catch((error) => { instance = undefined; throw error; });
  return instance;
}

/** Only fixed public model assets leave this process; input text is inferred locally. */
export function createLocalEmbeddingClient(): EmbeddingClient {
  return { async embed(text) {
    if (!text.trim() || text.length > 12_000) throw new DashboardError("MATCH_INPUT_INVALID", "Choose a role and candidate with usable saved evidence.");
    try {
      const model = await extractor();
      const tokens = model.tokenizer.encode(text, { add_special_tokens: false });
      const chunks: string[] = [];
      let covered = 0;
      for (let offset = 0; offset < tokens.length && chunks.length < 8; offset += 192) {
        chunks.push(model.tokenizer.decode(tokens.slice(offset, offset + 224), { skip_special_tokens: true }));
        covered = Math.min(tokens.length, offset + 224);
        if (covered === tokens.length) break;
      }
      const output = await model(chunks, { pooling: "mean", normalize: true });
      const vectors = output.tolist() as number[][];
      if (vectors.length !== chunks.length || !vectors.length) throw new Error("Invalid local model output.");
      const mean = Array<number>(NATIVE_DIMENSIONS).fill(0);
      for (const row of vectors) normalizeEmbedding(row).forEach((value, index) => { mean[index] += value / vectors.length; });
      return { vector: normalizeEmbedding(mean), limited: covered < tokens.length };
    } catch {
      throw new DashboardError("MATCH_MODEL_UNAVAILABLE", "The local matching model could not load or process this request. Retry, or use the existing skill filters.", 503);
    }
  } };
}
