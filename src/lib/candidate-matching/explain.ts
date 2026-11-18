import { canonicalTechnology } from "../github/evidence";
import type { SharedProject } from "./documents";

export type MatchEvidence = { skill: string; projects: { name: string; url: string }[] };
export type MatchExplanation = { summary: string; evidence: MatchEvidence[] };

const list = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * A one-line, evidence-backed reason for a candidate's place in the ranking.
 * Built only from the role's keywords and the candidate's saved skills and
 * shared repositories, so every claim links back to something a reviewer can
 * open. No model writes or embellishes it.
 */
export function explainMatch(candidate: { skills: string[]; projects: SharedProject[] }, roleSkills: string[]): MatchExplanation {
  const evidence: MatchEvidence[] = [];
  const profileOnly: string[] = [];
  const profileSkills = new Set(candidate.skills.map(canonicalTechnology));
  for (const skill of roleSkills) {
    const key = canonicalTechnology(skill);
    const projects = candidate.projects.filter((project) => project.technologies.some((tech) => canonicalTechnology(tech) === key)).map(({ name, url }) => ({ name, url }));
    if (projects.length) evidence.push({ skill, projects });
    else if (profileSkills.has(key)) profileOnly.push(skill);
  }
  const covered = evidence.length + profileOnly.length;
  const coverage = roleSkills.length ? ` Covers ${covered} of ${plural(roleSkills.length, "role skill")}.` : "";
  if (evidence.length) {
    const projects = [...new Map(evidence.flatMap((row) => row.projects).map((project) => [project.url, project])).values()];
    const strongest = [...evidence].sort((a, b) => b.projects.length - a.projects.length).slice(0, 3).map((row) => row.skill);
    const named = projects.slice(0, 2).map((project) => project.name);
    const extra = profileOnly.length ? ` Also lists ${list(profileOnly.slice(0, 3))} on their profile.` : "";
    return { evidence, summary: `Built ${plural(projects.length, "shared project")} using ${list(strongest)} (${named.join(", ")}${projects.length > named.length ? ", …" : ""}).${extra}${coverage}` };
  }
  if (profileOnly.length) return { evidence, summary: `Lists ${list(profileOnly.slice(0, 3))} on their profile, with no shared repository showing ${profileOnly.length === 1 ? "it" : "them"} yet.${coverage}` };
  return { evidence, summary: roleSkills.length ? `No saved skill matches this role's ${plural(roleSkills.length, "keyword")}; ranked on the overall similarity of their profile text.` : "Ranked on the overall similarity of their profile text to the job description." };
}

/** Projects that evidence the most role skills first, so the four shown are the relevant ones. */
export function relevantProjects(projects: SharedProject[], roleSkills: string[], limit = 4) {
  const wanted = new Set(roleSkills.map(canonicalTechnology));
  const score = (project: SharedProject) => new Set(project.technologies.map(canonicalTechnology).filter((tech) => wanted.has(tech))).size;
  return projects.map((project, index) => ({ project, index, score: score(project) })).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit).map((row) => row.project);
}
