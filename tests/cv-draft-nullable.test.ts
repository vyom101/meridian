import { expect, it, vi } from "vitest";
import { createCvDraftService } from "../src/lib/agents/cv-generator/draft-service";
import type { CvDraftEntry, CvDraftStore } from "../src/lib/agents/cv-generator/draft-store";
import type { ResumeTools } from "../src/lib/agents/cv-generator/service";
import { studentId, profile, repositories, target, validModelResume } from "./fixtures/resume";

it("reuses domain drafts with absent CGPA and certificate URLs without another model call", async () => {
  let entry: CvDraftEntry | null = null;
  const education = profile.education.map(({ institution, degree, graduation_year }) => ({ institution, degree, graduation_year }));
  const certificate = { name: "Web Development", issuer: "Campus Club", issued_at: "2026" };
  const student = { id: studentId, githubUsername: "student", staticProfile: { ...profile, education, certificates: [certificate] }, cachedRepositories: repositories.map(repo => ({ ...repo, fetched_at: new Date().toISOString() })) };
  const cache: CvDraftStore = {
    async claim() { return { leaseId: crypto.randomUUID(), entry }; },
    async complete(_student, _job, _lease, value) { entry = structuredClone(value); return true; },
    async release() {},
  };
  const model = {
    extractKeywords: vi.fn(async () => ({ keywords: ["React", "TypeScript", "PostgreSQL", "Docker"] })),
    generate: vi.fn(async (_input: unknown, _keywords: unknown, tools: ResumeTools) => {
      await tools.read_user_static_profile({ user_id: studentId });
      await tools.fetch_github_repos({ github_username: "student" });
      return { ...validModelResume(), education: education.map(row => ({ ...row, cgpa: null })), certifications: [{ ...certificate, credential_url: null }] };
    }),
  };
  const service = createCvDraftService({ store: { async readStudent() { return student; }, async cacheGithubRepositories() {} }, cache, github: { async fetchGithubRepos() { return student.cachedRepositories; } }, model, namespace: "nullable-v1" });
  const jobId = "20000000-0000-4000-8000-000000000001";
  const first = await service.generate(studentId, jobId, target);
  expect(first.resume.education[0]).not.toHaveProperty("cgpa");
  expect(first.resume.certifications[0]).not.toHaveProperty("credential_url");
  expect(await service.generate(studentId, jobId, target)).toMatchObject({ reused: true, resume: first.resume });
  expect(model.generate).toHaveBeenCalledTimes(1);
  expect(model.extractKeywords).toHaveBeenCalledTimes(1);
});
