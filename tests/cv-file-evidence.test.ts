import { describe, expect, it } from "vitest";
import { validateGroundedResume } from "../src/lib/agents/cv-generator/grounding";
import { profile, repositories, target, validModelResume } from "./fixtures/resume";

describe("grounding named dependency files", () => {
  it("accepts a Dockerfile named in fetched evidence without inventing an unreturned file", () => {
    const resume = validModelResume();
    resume.selected_github_projects[0].bullets = ["Accomplished container configuration as measured by the Dockerfile, by implementing Docker."];
    const keywords = ["React", "TypeScript", "PostgreSQL", "Docker"];
    expect(() => validateGroundedResume(resume, target, keywords, profile, repositories)).not.toThrow();
    resume.selected_github_projects[0].bullets = ["Accomplished container configuration as measured by the InventedManifest, by implementing Docker."];
    expect(() => validateGroundedResume(resume, target, keywords, profile, repositories)).toThrow();
  });
});
