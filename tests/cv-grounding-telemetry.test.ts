import { describe, expect, it } from "vitest";
import { validateGroundedResume } from "../src/lib/agents/cv-generator/grounding";
import { CvGenerationError } from "../src/lib/agents/cv-generator/errors";
import { createAtsResumeService, type ResumeTools } from "../src/lib/agents/cv-generator/service";
import type { GroundingOutcome } from "../src/lib/agents/cv-generator/telemetry";
import { profile, repositories, studentId, target, validModelResume } from "./fixtures/resume";

const keywords = ["React", "TypeScript", "PostgreSQL", "Docker"];
const check = (mutate: (resume: ReturnType<typeof validModelResume>) => void, input = target) => {
  const resume = validModelResume();
  mutate(resume);
  return () => validateGroundedResume(resume, input, keywords, profile, repositories);
};
const reasonOf = (run: () => unknown) => { try { run(); } catch (error) { return error instanceof CvGenerationError ? error.reason : "other"; } return "accepted"; };

describe("CV grounding strictness", () => {
  it("accepts generic engineering acronyms and vocabulary that name no employer or credential", () => {
    expect(check((cv) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing React with a responsive Dashboard and CRUD API."]; })).not.toThrow();
  });
  it("accepts an XYZ bullet that omits the comma before 'by implementing'", () => {
    expect(check((cv) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students by implementing React."]; })).not.toThrow();
  });
  it("accepts words from the student's chosen role title", () => {
    const input = { ...target, target_role: "Associate Full Stack Developer" };
    expect(check((cv) => { cv.target_role = input.target_role; cv.summary = "Computer science student preparing for an Associate role with TypeScript and React."; }, input)).not.toThrow();
  });
  it.each([
    ["an invented employer or product name", (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing React for Infosys."]; }, "unknown_proper_name"],
    ["an unsupported number", (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 500 students, by implementing React."]; }, "unsupported_number"],
    ["an unevidenced technology", (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Accomplished queue automation as measured by 20 students, by implementing Kubernetes."]; }, "unsupported_technology"],
    ["a non-XYZ bullet", (cv: ReturnType<typeof validModelResume>) => { cv.experience[0].bullets = ["Built a React queue."]; }, "bullet_format"],
  ])("still rejects %s and labels the reason", (_label, mutate, reason) => {
    expect(reasonOf(check(mutate))).toBe(reason);
  });
});

describe("CV grounding outcome telemetry", () => {
  function service(drafts: Array<ReturnType<typeof validModelResume>>, outcomes: GroundingOutcome[]) {
    let call = 0;
    const draft = async (_input: unknown, _keywords: string[], tools: ResumeTools) => {
      await tools.read_user_static_profile({ user_id: studentId });
      await tools.fetch_github_repos({ github_username: "student" });
      return drafts[Math.min(call++, drafts.length - 1)];
    };
    return createAtsResumeService({
      store: { async readStudent() { return { id: studentId, githubUsername: "student", staticProfile: profile, cachedRepositories: null }; }, async cacheGithubRepositories() {} },
      github: { async fetchGithubRepos() { return repositories; } },
      model: { async extractKeywords() { return { keywords }; }, generate: draft, repair: draft },
      onGrounding: (outcome) => outcomes.push(outcome),
    });
  }
  const invented = () => { const cv = validModelResume(); cv.summary = "Student who shipped software for Infosys with TypeScript."; return cv; };

  it.each([
    ["accepted", [validModelResume()], { outcome: "accepted", reasons: [] }],
    ["repaired", [invented(), validModelResume()], { outcome: "repaired", reasons: ["unknown_proper_name"] }],
    ["source_only", [invented(), invented()], { outcome: "source_only", reasons: ["unknown_proper_name", "unknown_proper_name"] }],
  ] as const)("reports %s with anonymous reasons only", async (_label, drafts, expected) => {
    const outcomes: GroundingOutcome[] = [];
    await service([...drafts], outcomes).generate(studentId, target);
    expect(outcomes).toEqual([expected]);
    expect(JSON.stringify(outcomes)).not.toMatch(/Infosys|Example College|student/);
  });
});
