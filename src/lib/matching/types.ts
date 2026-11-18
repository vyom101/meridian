import type { GithubEvidence, StaticProfile } from "../agents/cv-generator/schemas";

export type MatchingLevel = "student" | "internship" | "entry_level" | "all";
export type JobLevel = "internship" | "entry_level" | "experienced" | "unknown";
export type MatchingOptions = { level?: MatchingLevel; showIneligible?: boolean; query?: string };
export type MatchingJob = { title: string; description: string; keywords?: string[] };
export type StudentMatchEvidence = {
  graduationYear: number | null;
  profile: Pick<StaticProfile, "skills" | "past_experience"> | null;
  repositories: GithubEvidence[];
};
export type MatchCheck = {
  criterion: "experience" | "graduation"; status: "met" | "unmet" | "unknown";
  requirement: string; quote: string; mandatory: boolean; evidence: string;
};
export type SkillSource = { kind: "profile" | "github"; label: string; url: string | null };
export type MatchedSkill = { skill: string; sources: SkillSource[] };
export type JobMatch = {
  level: JobLevel; fitScore: number; eligibility: "meets_checked" | "does_not_meet" | "needs_review";
  checks: MatchCheck[]; matchedSkills: MatchedSkill[]; missingSkills: string[]; warnings: string[];
};
export type ExperienceRequirement = { kind: "experience"; minMonths: number; quote: string; mandatory: boolean };
export type GraduationRequirement = { kind: "graduation"; years: number[]; quote: string; mandatory: boolean };
export type JobRequirement = ExperienceRequirement | GraduationRequirement;
export type ExtractedRequirements = { level: JobLevel; requirements: JobRequirement[]; warnings: string[] };
export type ExperienceDuration = { months: number; unknown: boolean };
export type MatchingSearch = MatchingOptions & { query?: string; location?: string };
export type MatchingResponse<T extends MatchingJob> = { jobs: Array<T & { match: JobMatch }>; scanned: number; limited: boolean };
