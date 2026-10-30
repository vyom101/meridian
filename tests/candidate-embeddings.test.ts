import { describe, expect, it } from "vitest";
import { candidateDocument, jobDocument, embeddingFingerprint } from "../src/lib/candidate-matching/documents";
import { cosineSimilarity, normalizeEmbedding, toStoredEmbedding, NATIVE_DIMENSIONS, STORED_DIMENSIONS } from "../src/lib/candidate-matching/embeddings";

describe("local semantic embedding contracts", () => {
  const vector = (x: number, y = 0) => [x, y, ...Array(382).fill(0)] as number[];
  it("normalizes real native vectors and preserves cosine when adapting to the existing pgvector columns", () => {
    expect(NATIVE_DIMENSIONS).toBe(384);
    expect(STORED_DIMENSIONS).toBe(1536);
    const normalized = normalizeEmbedding(vector(3, 4));
    expect(normalized[0]).toBeCloseTo(0.6);
    expect(normalized[1]).toBeCloseTo(0.8);
    const padded = toStoredEmbedding(normalized);
    expect(padded).toHaveLength(1536);
    expect(padded.slice(384).every((value) => value === 0)).toBe(true);
    expect(cosineSimilarity(padded, toStoredEmbedding(vector(1)))).toBeCloseTo(0.6);
    expect(cosineSimilarity(normalized, vector(1))).toBeCloseTo(0.6);
  });
  it.each([[], [1, 2], Array(384).fill(0), vector(Infinity), vector(NaN)])("rejects unusable native output: %#", (value) => {
    expect(() => normalizeEmbedding(value)).toThrow();
    expect(() => toStoredEmbedding(value)).toThrow();
  });
  it("does not confuse incompatible or zero-norm vectors with a valid similarity", () => {
    expect(() => cosineSimilarity([1], [1, 0])).toThrow();
    expect(() => cosineSimilarity([0, 0], [1, 0])).toThrow();
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
  });
  it("builds stable candidate text from shared skill/project evidence only", () => {
    const input = { fullName: "Private Person", email: "private@example.com", cgpa: 9.9,
      skills: ["TypeScript", "React"], projects: [{ name: "Queue service", description: "Built a background job queue.", technologies: ["Redis", "TypeScript"], url: "https://github.com/student/queue" }],
      privateNotes: "Do not embed this private note", past_experience: [{ company: "Private employer" }] };
    const first = candidateDocument(input);
    expect(first.text).toContain("TypeScript");
    expect(first.text).toContain("background job queue");
    expect(first.text).not.toMatch(/Private Person|private@|9\.9|private note|Private employer|github\.com/);
    expect(first.fingerprint).toBe(embeddingFingerprint(first.text));
    const renamed = { ...input, fullName: "Another Name" };
    expect(candidateDocument(renamed).fingerprint).toBe(first.fingerprint);
    expect(candidateDocument({ ...input, skills: ["Python"] }).fingerprint).not.toBe(first.fingerprint);
  });
  it("bounds documents, discloses omissions and fingerprints only processed source text", () => {
    const document = jobDocument({ title: "Backend Engineer", description: "Build services. ".repeat(10_000) });
    expect(document.text.length).toBeLessThanOrEqual(12_000);
    expect(document.limited).toBe(true);
    expect(document.text).toContain("Backend Engineer");
    expect(embeddingFingerprint(document.text, "other-model")).not.toBe(document.fingerprint);
    expect(jobDocument({ title: "Backend Engineer", description: "Build services." }).limited).toBe(false);
  });
});
