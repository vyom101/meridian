import type { GithubEvidence, StaticProfile } from "../../src/lib/agents/cv-generator/schemas";

export const studentId = "10000000-0000-4000-8000-000000000001";
export const target = { target_role: "Full Stack Developer", job_description: "Build applications using React, TypeScript, PostgreSQL, Docker, Python, FastAPI, Java, Redis, Kubernetes, and AWS." };
export const profile: StaticProfile = {
  past_experience: [{ company: "Campus Club", title: "Student Developer", start_date: "2026-01", end_date: "2026-06", bullets: ["Built a React queue application for 20 students."] }],
  education: [{ institution: "Example College", degree: "B.Tech Computer Science", graduation_year: 2027, cgpa: 8.6 }],
  certificates: [], skills: ["TypeScript", "React", "PostgreSQL", "Docker"],
};
export const repositories: GithubEvidence[] = ["queue", "api", "insights"].map((name) => ({
  name, html_url: `https://github.com/student/${name}`, description: "React student application",
  readme_summary: "Built a queue for 20 students.", readme_content: "Built a React queue for 20 students with TypeScript and PostgreSQL.",
  languages: ["TypeScript", "SQL"], dependency_frameworks: ["React", "PostgreSQL", "Docker"],
  dependency_files: ["package.json", "Dockerfile"], commit_count: 28, deployed_url: null,
  manifests: [{ path: "package.json", content: '{"dependencies":{"react":"19","pg":"8"}}' }, { path: "Dockerfile", content: "FROM node:22" }],
  fetched_at: "2026-10-19T08:00:00.000Z", evidence_warnings: [],
}));
export function validModelResume() {
  return {
    target_role: target.target_role, ats_match_score: 99,
    matched_keywords: ["React", "TypeScript", "PostgreSQL", "Docker"],
    summary: "Computer science student building applications with TypeScript and React.",
    skills_categorized: { languages: ["TypeScript"], frameworks: ["React"], databases: ["PostgreSQL"], tools: ["Docker"], other: [] },
    experience: [{ ...profile.past_experience[0], bullets: ["Accomplished queue automation as measured by 20 students, by implementing React."] }],
    selected_github_projects: repositories.map((repo) => ({ name: repo.name, url: repo.html_url, technologies: ["React", "TypeScript"], bullets: ["Accomplished queue automation as measured by 20 students, by implementing React."] })),
    education: profile.education.map((entry) => ({ ...entry, cgpa: entry.cgpa ?? null })), certifications: [],
  };
}
