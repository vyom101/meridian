import { expect, it, vi } from "vitest";
import { createCvDraftService } from "../src/lib/agents/cv-generator/draft-service";
import { GithubApiError } from "../src/lib/agents/cv-generator/errors";
import type { ResumeTools } from "../src/lib/agents/cv-generator/service";
import { studentId, profile, target, validModelResume } from "./fixtures/resume";

// Test-only fixtures: students who have no GitHub account, or saved a username GitHub doesn't know.
const jobId = "20000000-0000-4000-8000-000000000002";
function setup(githubUsername: string | null, fetchGithubRepos = vi.fn(async (): Promise<never[]> => [])) {
  let entry: unknown = null;
  const student = { id: studentId, githubUsername, staticProfile: structuredClone(profile), cachedRepositories: null };
  const cache = { claim: vi.fn(async () => ({ leaseId: crypto.randomUUID(), entry })), complete: vi.fn(async (_s: string, _j: string, _l: string, value: unknown) => { entry = structuredClone(value); return true; }), release: vi.fn(async () => {}) };
  const store = { readStudent: vi.fn(async () => structuredClone(student)), cacheGithubRepositories: vi.fn(async () => {}) };
  const model = { extractKeywords: vi.fn(async () => ({ keywords: ["React", "TypeScript", "PostgreSQL", "Docker"] })), generate: vi.fn(async (_i: unknown, _k: unknown, tools: ResumeTools) => {
    const read = await tools.read_user_static_profile({ user_id: studentId });
    const repos = await tools.fetch_github_repos(read.github_username ? { github_username: read.github_username } : {});
    expect(repos).toEqual([]);
    return { ...validModelResume(), selected_github_projects: [] };
  }) };
  return { service: createCvDraftService({ store, cache, github: { fetchGithubRepos }, model, namespace: "test-v1" }), fetchGithubRepos, store };
}

it("creates a CV from the profile alone when no GitHub account is saved", async () => {
  const s = setup(null);
  const result = await s.service.generate(studentId, jobId, target);
  expect(result.github).toBe("none");
  expect(result.resume.selected_github_projects).toEqual([]);
  expect(result.resume.education.length).toBeGreaterThan(0);
  expect(s.fetchGithubRepos).not.toHaveBeenCalled();
});

it("creates a CV without projects when GitHub has no such user", async () => {
  const s = setup("no-such-student", vi.fn(async () => { throw new GithubApiError("GITHUB_NOT_FOUND", "GitHub rejected the request.", 404); }));
  const result = await s.service.generate(studentId, jobId, target);
  expect(result.github).toBe("not_found");
  expect(result.resume.selected_github_projects).toEqual([]);
  expect(s.store.cacheGithubRepositories).not.toHaveBeenCalled();
});

it("still stops on GitHub problems that affect everyone, such as rate limits", async () => {
  const s = setup("student", vi.fn(async () => { throw new GithubApiError("GITHUB_RATE_LIMITED", "Limited.", 429); }));
  await expect(s.service.generate(studentId, jobId, target)).rejects.toMatchObject({ code: "GITHUB_RATE_LIMITED" });
});
