import { describe, expect, it } from "vitest";
import { createGithubFetcher } from "../src/lib/github/client";

// Test-only fixtures: a fictional account with two repositories.
const repo = (id: number, name: string) => ({ id, name, owner: { login: "sample-student" }, html_url: `https://github.com/sample-student/${name}`, description: null, homepage: null, language: "Python", default_branch: "main", fork: false, archived: false, disabled: false, private: false, size: 10 });
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

function fetcher(options: { brokenRepo?: string; slowOnce?: string } = {}) {
  const seen = new Map<string, number>();
  const fetchImpl: typeof fetch = async (input) => {
    const path = String(input).replace("https://api.github.com", "");
    seen.set(path, (seen.get(path) ?? 0) + 1);
    if (options.slowOnce && path.includes(options.slowOnce) && seen.get(path) === 1) throw new DOMException("The operation timed out.", "TimeoutError");
    if (path.startsWith("/users/")) return json([repo(1, "good-repo"), repo(2, "broken-repo")]);
    if (options.brokenRepo && path.includes(options.brokenRepo) && path.endsWith("/languages")) return new Response(new Uint8Array([0xff, 0xfe, 0xfd]), { status: 200 });
    if (path.includes("/readme")) return new Response("# Project\nBuilt with Python.", { status: 200 });
    if (path.endsWith("/languages")) return json({ Python: 100 });
    if (path.includes("/commits")) return json([{ sha: "abc" }]);
    if (path.includes("/git/trees/")) return json({ truncated: false, tree: [] });
    return new Response("not found", { status: 404 });
  };
  return { client: createGithubFetcher({ fetchImpl }), seen };
}

describe("GitHub evidence resilience", () => {
  it("skips a repository GitHub can't serve properly instead of failing the whole CV", async () => {
    const { client } = fetcher({ brokenRepo: "broken-repo" });
    expect((await client.fetchGithubRepos("sample-student")).map((row) => row.name)).toEqual(["good-repo"]);
  });

  it("retries a request that timed out once", async () => {
    const { client, seen } = fetcher({ slowOnce: "/repos/sample-student/good-repo/languages" });
    expect((await client.fetchGithubRepos("sample-student")).map((row) => row.name).sort()).toEqual(["broken-repo", "good-repo"]);
    expect(seen.get("/repos/sample-student/good-repo/languages")).toBe(2);
  });

  it("still reports a failure when no repository can be read", async () => {
    const fetchImpl: typeof fetch = async (input) => String(input).includes("/users/") ? json([repo(1, "only-repo")]) : new Response(new Uint8Array([0xff]), { status: 200 });
    await expect(createGithubFetcher({ fetchImpl }).fetchGithubRepos("sample-student")).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
  });
});
