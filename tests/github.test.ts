import { describe, expect, it, vi } from "vitest";
import { createGithubFetcher } from "../src/lib/github/client";
import { canonicalTechnology, extractTechnologies } from "../src/lib/github/evidence";

const repository = (overrides: Record<string, unknown> = {}) => ({
  id: 1, name: "queue", owner: { login: "student" }, html_url: "https://github.com/student/queue",
  description: "React queue application", homepage: "https://queue.example", language: "TypeScript",
  default_branch: "main", fork: false, archived: false, disabled: false, private: false, size: 50,
  ...overrides,
});

function fixtureFetch(options: { missingReadme?: boolean; list?: unknown; tree?: unknown; status?: number } = {}) {
  const requests: { url: URL; headers: Headers; redirect?: RequestRedirect }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push({ url, headers: new Headers(init?.headers), redirect: init?.redirect });
    if (options.status) return Response.json({ message: "upstream message must not be exposed" }, { status: options.status, headers: { "x-ratelimit-remaining": "0", "retry-after": "60" } });
    if (url.pathname === "/users/student/repos") return Response.json(options.list ?? [repository()]);
    if (url.pathname.endsWith("/readme")) return options.missingReadme ? new Response(null, { status: 404 }) : new Response("# Queue\nBuilt a React queue for 20 students with TypeScript.\nAccomplished queue automation.");
    if (url.pathname.endsWith("/languages")) return Response.json({ TypeScript: 1200, CSS: 200 });
    if (url.pathname.endsWith("/commits")) return Response.json([{ sha: "abc" }], { headers: { link: '<https://api.github.com/repos/student/queue/commits?per_page=1&page=28>; rel="last"' } });
    if (url.pathname.includes("/git/trees/")) return Response.json(options.tree ?? { truncated: false, tree: [
      { path: "package.json", type: "blob", mode: "100644", size: 100 },
      { path: "Dockerfile", type: "blob", mode: "100644", size: 60 },
      { path: "backend/requirements.txt", type: "blob", mode: "100644", size: 25 },
    ] });
    if (url.pathname.includes("/contents/")) {
      const content = url.pathname.endsWith("package.json") ? '{"dependencies":{"react":"^19","next":"^16"},"devDependencies":{"typescript":"^6"}}'
        : url.pathname.endsWith("requirements.txt") ? "fastapi==0.120\n# ignore this\n-r other.txt" : "FROM node:22\nRUN npm ci";
      return Response.json({ type: "file", encoding: "base64", content: Buffer.from(content).toString("base64") });
    }
    throw new Error(`Unexpected test request ${url.pathname}`);
  };
  return { fetchImpl, requests };
}

describe("GitHub public evidence fetcher", () => {
  it.each([600, 12_000])("does not split an emoji at the README evidence boundary %s", async (limit) => {
    const transport = fixtureFetch();
    const readme = "a".repeat(limit - 1) + "🚀" + " tail";
    const fetchImpl: typeof fetch = async (input, init) => String(input).includes("/readme?")
      ? new Response(readme) : transport.fetchImpl(input, init);
    const [result] = await createGithubFetcher({ fetchImpl }).fetchGithubRepos("student");
    const excerpt = limit === 600 ? result.readme_summary : result.readme_content;
    expect(excerpt).toBe("a".repeat(limit - 1));
    expect(excerpt.isWellFormed()).toBe(true);
    expect(readme.startsWith(excerpt)).toBe(true);
  });

  it("does not split an emoji at the dependency file evidence boundary", async () => {
    const transport = fixtureFetch();
    const content = "#".repeat(5999) + "🚀" + " tail";
    const fetchImpl: typeof fetch = async (input, init) => String(input).includes("/contents/")
      ? Response.json({ type: "file", encoding: "base64", content: Buffer.from(content).toString("base64") }) : transport.fetchImpl(input, init);
    const [result] = await createGithubFetcher({ fetchImpl }).fetchGithubRepos("student");
    expect(result.manifests).toHaveLength(3);
    for (const manifest of result.manifests) {
      expect(manifest.content).toBe("#".repeat(5999));
      expect(manifest.content.isWellFormed()).toBe(true);
    }
  });

  it("collects actual source files, languages, total commits, and dependency evidence", async () => {
    const transport = fixtureFetch();
    const result = await createGithubFetcher({ ...transport, token: "test-secret" }).fetchGithubRepos("student", "React TypeScript");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ name: "queue", commit_count: 28, languages: ["TypeScript", "CSS"], deployed_url: "https://queue.example" });
    expect(result[0].dependency_frameworks).toEqual(expect.arrayContaining(["React", "Next.js", "TypeScript", "FastAPI", "Docker"]));
    expect(result[0].readme_content).toContain("20 students");
    expect(result[0].manifests).toHaveLength(3);
    expect(transport.requests.every((request) => request.url.origin === "https://api.github.com" && request.redirect === "error")).toBe(true);
    expect(transport.requests[0].headers.get("authorization")).toBe("Bearer test-secret");
  });

  it("distinguishes an absent README and skips unsafe file paths/symlinks", async () => {
    const transport = fixtureFetch({ missingReadme: true, tree: { truncated: true, tree: [
      { path: "../package.json", type: "blob", mode: "100644", size: 100 },
      { path: "package.json", type: "blob", mode: "120000", size: 100 },
      { path: "node_modules/react/package.json", type: "blob", mode: "100644", size: 100 },
    ] } });
    const [result] = await createGithubFetcher(transport).fetchGithubRepos("student");
    expect(result.readme_content).toBe("");
    expect(result.manifests).toEqual([]);
    expect(result.dependency_frameworks).toEqual([]);
    expect(result.evidence_warnings.length).toBeGreaterThan(0);
    expect(transport.requests.some(({ url }) => url.pathname.includes("/contents/"))).toBe(false);
  });

  it("excludes forks/private/archived repositories and limits enrichment by relevance", async () => {
    const transport = fixtureFetch({ list: [repository({ id: 1, name: "unrelated", description: "Old notes", language: "Ruby" }), repository({ id: 2 }), repository({ id: 3, fork: true }), repository({ id: 4, private: true }), repository({ id: 5, archived: true })] });
    const result = await createGithubFetcher({ ...transport, maxRepositories: 1 }).fetchGithubRepos("student", "React TypeScript");
    expect(result.map((repo) => repo.name)).toEqual(["queue"]);
    expect(transport.requests.filter(({ url }) => url.pathname.endsWith("/readme"))).toHaveLength(1);
  });

  it.each(["../someone", "https://github.com/student", "", "a/b"])("rejects unsafe username %s before any HTTP access", async (username) => {
    const transport = fixtureFetch();
    await expect(createGithubFetcher(transport).fetchGithubRepos(username)).rejects.toThrow();
    expect(transport.requests).toEqual([]);
  });

  it.each([403, 429])("surfaces rate limiting (%s) with retry metadata", async (status) => {
    await expect(createGithubFetcher(fixtureFetch({ status })).fetchGithubRepos("student")).rejects.toMatchObject({ code: "GITHUB_RATE_LIMITED", retryAfterSeconds: 60 });
  });

  it("gives the student a retry interval from GitHub's reset without retrying or exposing upstream text", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    let requests = 0;
    try {
      const fetcher = createGithubFetcher({ fetchImpl: async () => {
        requests++;
        return Response.json({ message: "private upstream diagnostic" }, { status: 403, headers: {
          "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.ceil(now / 1000) + 90),
        } });
      } });
      await expect(fetcher.fetchGithubRepos("student")).rejects.toMatchObject({
        code: "GITHUB_RATE_LIMITED", message: expect.stringContaining("Retry in about 2 minutes"),
      });
      expect(requests).toBe(1);
    } finally { clock.mockRestore(); }
  });

  it("rejects malformed GitHub payloads instead of caching empty evidence", async () => {
    await expect(createGithubFetcher(fixtureFetch({ list: { unexpected: true } })).fetchGithubRepos("student")).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
  });

  it("paginates metadata without enriching excluded forks", async () => {
    const transport = fixtureFetch();
    const pages: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/users/student/repos") {
        const page = url.searchParams.get("page")!;
        pages.push(page);
        return Response.json(page === "1" ? Array.from({ length: 100 }, (_, index) => repository({ id: index + 10, fork: true })) : [repository()]);
      }
      return transport.fetchImpl(input, init);
    };
    expect((await createGithubFetcher({ fetchImpl }).fetchGithubRepos("student")).map((repo) => repo.name)).toEqual(["queue"]);
    expect(pages).toEqual(["1", "2"]);
  });

  it("enforces the response byte limit before parsing JSON", async () => {
    await expect(createGithubFetcher({ ...fixtureFetch(), maxResponseBytes: 10 }).fetchGithubRepos("student")).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
  });

  it("caps manifests at four files and marks truncated README evidence", async () => {
    const transport = fixtureFetch({ tree: { truncated: false, tree: Array.from({ length: 8 }, (_, index) => ({ path: `app${index}/package.json`, type: "blob", mode: "100644", size: 100 })) } });
    const fetchImpl: typeof fetch = async (input, init) => String(input).includes("/readme?") ? new Response("a".repeat(13_000)) : transport.fetchImpl(input, init);
    const [result] = await createGithubFetcher({ fetchImpl }).fetchGithubRepos("student");
    expect(result.readme_content).toHaveLength(12_000);
    expect(result.manifests).toHaveLength(4);
    expect(result.evidence_warnings).toEqual(expect.arrayContaining(["README evidence was truncated to 12000 characters.", "Only four dependency/workflow files were fetched."]));
  });

  it.each(["%%%%", "//4="])("rejects invalid base64 or non-text contents (%s)", async (content) => {
    const transport = fixtureFetch();
    const fetchImpl: typeof fetch = async (input, init) => String(input).includes("/contents/")
      ? Response.json({ type: "file", encoding: "base64", content }) : transport.fetchImpl(input, init);
    await expect(createGithubFetcher({ fetchImpl }).fetchGithubRepos("student")).rejects.toMatchObject({ code: "GITHUB_INVALID_RESPONSE" });
  });

  it("treats inherited Object keys as plain dependency names", () => {
    expect(canonicalTechnology("constructor")).toBe("constructor");
    expect(canonicalTechnology("__proto__")).toBe("proto");
    expect(extractTechnologies([{ path: "package.json", content: '{"dependencies":{"constructor":"1.0.0"}}' }], [])).toEqual(["constructor"]);
  });
});
