import { describe, expect, it } from "vitest";
import { createCvKeywordCache, cvKeywordNamespace } from "../src/lib/agents/cv-generator/keyword-cache";
import { target, studentId } from "./fixtures/resume";

describe("bounded account-scoped keyword reuse", () => {
  it("deduplicates identical in-flight extraction and clones results for each reader", async () => {
    const cache = createCvKeywordCache(); let calls = 0; let resolve!: (value: string[]) => void;
    const extract = () => { calls++; return new Promise<string[]>((done) => { resolve = done; }); };
    const first = cache.load("model-a", studentId, target, extract);
    const second = cache.load("model-a", studentId, target, extract);
    await Promise.resolve(); expect(calls).toBe(1); resolve(["React"]);
    const [a, b] = await Promise.all([first, second]);
    a.push("invented");
    expect(b).toEqual(["React"]); expect(calls).toBe(1);
    expect(await cache.load("model-a", studentId, target, extract)).toEqual(["React"]);
  });
  it("misses across accounts, exact input changes, model changes and expiry", async () => {
    let clock = 0, calls = 0;
    const cache = createCvKeywordCache({ now: () => clock });
    const extract = async () => { calls++; return ["React"]; };
    await cache.load("a", studentId, target, extract);
    await cache.load("a", "other-account", target, extract);
    await cache.load("b", studentId, target, extract);
    await cache.load("a", studentId, { ...target, job_description: target.job_description + " extra" }, extract);
    await cache.load("a", studentId, { ...target, target_role: "Other role" }, extract);
    clock = 15 * 60_000;
    await cache.load("a", studentId, target, extract);
    expect(calls).toBe(6);
  });
  it("does not cache failures and evicts completed entries at its capacity", async () => {
    const cache = createCvKeywordCache({ maxEntries: 1 });
    await expect(cache.load("a", studentId, target, async () => { throw Error("temporary"); })).rejects.toThrow("temporary");
    let calls = 0; const extract = async () => { calls++; return ["React"]; };
    await cache.load("a", studentId, target, extract);
    await cache.load("b", studentId, target, extract);
    await cache.load("a", studentId, target, extract);
    expect(calls).toBe(3);
  });
  it("changes its private namespace when provider credentials or model changes", () => {
    const base = { provider: "groq", model: "model", apiKey: "private-key" };
    expect(cvKeywordNamespace(base)).not.toContain("private-key");
    expect(cvKeywordNamespace(base)).not.toBe(cvKeywordNamespace({ ...base, apiKey: "rotated" }));
    expect(cvKeywordNamespace(base)).not.toBe(cvKeywordNamespace({ ...base, model: "other" }));
    expect(cvKeywordNamespace(base)).not.toBe(cvKeywordNamespace({ ...base, provider: "openai" }));
  });
});
