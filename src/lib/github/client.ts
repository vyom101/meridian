import { z } from "zod";
import { GithubApiError } from "../agents/cv-generator/errors";
import { githubEvidenceSchema, githubUsernameSchema, type GithubEvidence } from "../agents/cv-generator/schemas";
import { extractTechnologies, isEvidenceFile, safeEvidencePath } from "./evidence";

const repoSchema = z.object({
  id: z.number().int().positive(), name: z.string().regex(/^[\w.-]{1,100}$/).refine((name) => ![".", ".."].includes(name)),
  owner: z.object({ login: githubUsernameSchema }), html_url: z.url(), description: z.string().nullable(),
  homepage: z.string().nullable(), language: z.string().nullable(), default_branch: z.string().nullable(),
  fork: z.boolean(), archived: z.boolean(), disabled: z.boolean(), private: z.boolean(), size: z.number().nonnegative(),
});
const treeSchema = z.object({ truncated: z.boolean(), tree: z.array(z.object({ path: z.string(), type: z.string(), mode: z.string(), size: z.number().optional() })).max(100_000) });
const contentSchema = z.object({ type: z.literal("file"), encoding: z.literal("base64"), content: z.string().max(150_000) });
type Options = { fetchImpl?: typeof fetch; token?: string; maxRepositories?: number; maxPages?: number; timeoutMs?: number; maxResponseBytes?: number };

// Keep the existing UTF-16 length budgets without splitting a supplementary
// character (for example an emoji). JSONB rejects lone UTF-16 surrogates.
function evidencePrefix(content: string, limit: number) {
  const prefix = content.slice(0, limit);
  const last = prefix.charCodeAt(prefix.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? prefix.slice(0, -1) : prefix;
}

export function createGithubFetcher(options: Options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRepositories = z.number().int().min(1).max(12).parse(options.maxRepositories ?? 6);
  const maxPages = z.number().int().min(1).max(3).parse(options.maxPages ?? 3);
  const timeoutMs = z.number().int().min(1).max(30_000).parse(options.timeoutMs ?? 10_000);
  const maxBytes = z.number().int().min(1).max(8_000_000).parse(options.maxResponseBytes ?? 2_000_000);

  async function request(path: string, raw = false, optionalStatuses: number[] = []): Promise<{ response: Response; body: unknown }> {
    try { return await requestOnce(path, raw, optionalStatuses); }
    catch (error) {
      // A slow or dropped GitHub response is usually momentary: retry once.
      if (!(error instanceof GithubApiError) || !["GITHUB_TIMEOUT", "GITHUB_UNAVAILABLE"].includes(error.code) || error.status !== undefined) throw error;
      return requestOnce(path, raw, optionalStatuses);
    }
  }
  async function requestOnce(path: string, raw = false, optionalStatuses: number[] = []) {
    const headers: Record<string, string> = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", "User-Agent": "college-placement-resume" };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    let response: Response;
    const signal = AbortSignal.timeout(timeoutMs);
    try { response = await fetchImpl(`https://api.github.com${path}`, { headers, redirect: "error", signal, cache: "no-store" }); }
    catch { throw new GithubApiError("GITHUB_UNAVAILABLE", "GitHub could not be reached or the request timed out."); }
    if (optionalStatuses.includes(response.status)) { await response.body?.cancel(); return { response, body: null }; }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429 || (response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")))) {
        const retry = response.headers.get("retry-after");
        const reset = Number(response.headers.get("x-ratelimit-reset"));
        const delay = retry && /^\d+$/.test(retry) ? Math.max(1, Number(retry)) : Number.isFinite(reset) && reset > 0 ? Math.max(1, Math.ceil(reset - Date.now() / 1000)) : undefined;
        const minutes = delay === undefined ? undefined : Math.ceil(delay / 60);
        const recovery = minutes === undefined ? "Wait for GitHub's limit to reset before retrying." : `Retry in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
        throw new GithubApiError("GITHUB_RATE_LIMITED", `GitHub is temporarily limiting repository requests. ${recovery} An administrator can configure GITHUB_TOKEN for a higher request limit.`, response.status, delay);
      }
      throw new GithubApiError(response.status === 404 ? "GITHUB_NOT_FOUND" : "GITHUB_UNAVAILABLE", "GitHub rejected the request. Check the account and token permissions.", response.status);
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("size");
      if (reader) while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error("size");
        chunks.push(value);
      }
      const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      return { response, body: raw ? body : JSON.parse(body) as unknown };
    } catch {
      await reader?.cancel().catch(() => {});
      if (signal.aborted) throw new GithubApiError("GITHUB_TIMEOUT", "GitHub took too long to respond. Try again in a moment.");
      throw new GithubApiError("GITHUB_INVALID_RESPONSE", "GitHub returned oversized, incomplete, or invalid data.");
    } finally { reader?.releaseLock(); }
  }

  function parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new GithubApiError("GITHUB_INVALID_RESPONSE", "GitHub returned an unexpected response shape.");
    return parsed.data;
  }

  async function fetchGithubRepos(username: string, targetText = ""): Promise<GithubEvidence[]> {
    githubUsernameSchema.parse(username);
    const repos: z.infer<typeof repoSchema>[] = [];
    let listingLimited = false;
    for (let page = 1; page <= maxPages; page++) {
      const { body } = await request(`/users/${encodeURIComponent(username)}/repos?type=owner&sort=updated&direction=desc&per_page=100&page=${page}`);
      const batch = parse(z.array(repoSchema).max(100), body);
      repos.push(...batch);
      if (batch.length < 100) break;
      listingLimited = page === maxPages;
    }
    const keywords = targetText.toLowerCase().match(/[\w+#.-]{2,}/g) ?? [];
    const rank = (repo: z.infer<typeof repoSchema>) => keywords.reduce((score, word) => score + (`${repo.name} ${repo.description} ${repo.language}`.toLowerCase().includes(word) ? 1 : 0), 0);
    const selected = [...new Map(repos.filter((repo) => !repo.fork && !repo.archived && !repo.disabled && !repo.private && repo.size > 0 && repo.default_branch && repo.owner.login.toLowerCase() === username.toLowerCase()).map((repo) => [repo.id, repo])).values()]
      .sort((a, b) => rank(b) - rank(a)).slice(0, maxRepositories);
    const result: GithubEvidence[] = [];
    let lastSkip: GithubApiError | undefined;
    for (const repo of selected) {
     try {
      const base = `/repos/${encodeURIComponent(repo.owner.login)}/${encodeURIComponent(repo.name)}`;
      const ref = `ref=${encodeURIComponent(repo.default_branch!)}`;
      const expectedUrl = `https://github.com/${repo.owner.login}/${repo.name}`;
      if (repo.html_url.toLowerCase() !== expectedUrl.toLowerCase()) throw new GithubApiError("GITHUB_INVALID_RESPONSE", "Repository URL did not match its owner and name.");
      const warnings: string[] = [];
      if (listingLimited) warnings.push(`Repository listing was limited to ${maxPages * 100} records.`);
      const readme = await request(`${base}/readme?${ref}`, true, [404]);
      const fullReadme = typeof readme.body === "string" ? readme.body : "";
      if (!fullReadme) warnings.push("README is unavailable.");
      if (fullReadme.length > 12_000) warnings.push("README evidence was truncated to 12000 characters.");
      const languages = parse(z.record(z.string().max(100), z.number().nonnegative()), (await request(`${base}/languages`)).body);
      const commits = await request(`${base}/commits?per_page=1&${ref.replace("ref=", "sha=")}`, false, [409]);
      const commitRows = commits.body === null ? [] : parse(z.array(z.object({ sha: z.string() })).max(1), commits.body);
      const last = commits.response.headers.get("link")?.match(/<([^>]+)>;\s*rel="last"/)?.[1];
      const commitCount = last ? Number(new URL(last).searchParams.get("page")) : commitRows.length;
      if (!Number.isSafeInteger(commitCount) || commitCount < 0) throw new GithubApiError("GITHUB_INVALID_RESPONSE", "GitHub commit pagination was invalid.");
      const tree = parse(treeSchema, (await request(`${base}/git/trees/${encodeURIComponent(repo.default_branch!)}?recursive=1`)).body);
      if (tree.truncated) warnings.push("GitHub returned a truncated file tree; some manifests may be missing.");
      const files = tree.tree.filter((file) => file.type === "blob" && file.mode !== "120000" && safeEvidencePath(file.path) && isEvidenceFile(file.path));
      files.sort((a, b) => a.path.split("/").length - b.path.split("/").length);
      if (files.length > 4) warnings.push("Only four dependency/workflow files were fetched.");
      const manifests: GithubEvidence["manifests"] = [];
      for (const file of files.slice(0, 4)) {
        if ((file.size ?? 0) > 64_000) { warnings.push(`Skipped oversized file ${file.path}.`); continue; }
        const { body } = await request(`${base}/contents/${file.path.split("/").map(encodeURIComponent).join("/")}?${ref}`, false, [404]);
        if (body === null) { warnings.push(`File ${file.path} disappeared while fetching.`); continue; }
        const data = parse(contentSchema, body);
        let content: string;
        try {
          const encoded = data.content.replace(/\s/g, "");
          if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new Error("base64");
          content = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(encoded, "base64"));
        } catch { throw new GithubApiError("GITHUB_INVALID_RESPONSE", "GitHub file contents were not valid base64 UTF-8 text."); }
        if (content.length > 6000) warnings.push(`File ${file.path} was truncated to 6000 characters.`);
        manifests.push({ path: file.path, content: evidencePrefix(content, 6000) });
      }
      const frameworks = extractTechnologies(manifests, warnings);
      let deployedUrl: string | null = null;
      if (repo.homepage) {
        try { const url = new URL(repo.homepage); if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) deployedUrl = repo.homepage; } catch { /* Ignore an invalid reported homepage. */ }
      }
      result.push(parse(githubEvidenceSchema, {
        name: repo.name, html_url: repo.html_url, description: repo.description ?? "", readme_summary: evidencePrefix(fullReadme, 600),
        readme_content: evidencePrefix(fullReadme, 12_000), languages: Object.keys(languages), dependency_frameworks: frameworks,
        dependency_files: manifests.map((file) => file.path), manifests, commit_count: commitCount,
        deployed_url: deployedUrl, fetched_at: new Date().toISOString(), evidence_warnings: warnings,
      }));
     } catch (error) {
        // Skip a repository GitHub can't serve properly; the others still count as evidence.
        // Rate limits and access problems affect every repository, so they still stop here.
        if (!(error instanceof GithubApiError) || !["GITHUB_INVALID_RESPONSE", "GITHUB_TIMEOUT", "GITHUB_UNAVAILABLE", "GITHUB_NOT_FOUND"].includes(error.code) || error.code === "GITHUB_UNAVAILABLE" && error.status !== undefined) throw error;
        lastSkip = error;
      }
    }
    if (!result.length && lastSkip) throw lastSkip;
    return result;
  }
  return { fetchGithubRepos };
}
export type GithubFetcher = ReturnType<typeof createGithubFetcher>;
