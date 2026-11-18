import { describe, expect, it } from "vitest";
import { explainMatch, relevantProjects } from "../src/lib/candidate-matching/explain";

const project = (name: string, technologies: string[]) => ({ name, description: "", technologies, url: `https://github.com/asha/${name}` });

describe("explained candidate matches", () => {
  it("names the repositories that evidence each role skill", () => {
    const result = explainMatch({ skills: ["React", "Docker"], projects: [project("shop-api", ["Node.js", "PostgreSQL"]), project("notes", ["React", "TypeScript"]), project("blog", ["React"])] }, ["React", "PostgreSQL", "Docker", "Go"]);
    expect(result.evidence).toEqual([
      { skill: "React", projects: [{ name: "notes", url: "https://github.com/asha/notes" }, { name: "blog", url: "https://github.com/asha/blog" }] },
      { skill: "PostgreSQL", projects: [{ name: "shop-api", url: "https://github.com/asha/shop-api" }] },
    ]);
    expect(result.summary).toBe("Built 3 shared projects using React and PostgreSQL (notes, blog, …). Also lists Docker on their profile. Covers 3 of 4 role skills.");
  });

  it("matches spelling variants and says when a skill has no repository behind it", () => {
    const result = explainMatch({ skills: ["postgresql"], projects: [project("ui", ["Vue"])] }, ["PostgreSQL"]);
    expect(result.evidence).toEqual([]);
    expect(result.summary).toBe("Lists PostgreSQL on their profile, with no shared repository showing it yet. Covers 1 of 1 role skill.");
  });

  it("is honest when nothing matches", () => {
    expect(explainMatch({ skills: [], projects: [] }, ["Rust", "Go"]).summary).toBe("No saved skill matches this role's 2 keywords; ranked on the overall similarity of their profile text.");
    expect(explainMatch({ skills: [], projects: [] }, []).summary).toBe("Ranked on the overall similarity of their profile text to the job description.");
  });

  it("shows the most relevant repositories first", () => {
    const projects = [project("a", ["Vue"]), project("b", ["React", "PostgreSQL"]), project("c", []), project("d", ["React"]), project("e", ["Go"])];
    expect(relevantProjects(projects, ["React", "PostgreSQL"]).map((row) => row.name)).toEqual(["b", "d", "a", "c"]);
  });
});
