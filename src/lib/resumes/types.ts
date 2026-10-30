import type { TailoredCv } from "../../db/schema/profile-types";
import type { GithubEvidence, StaticProfile } from "../agents/cv-generator/schemas";

export type ResumeIdentity = { fullName: string; email: string; githubUrl: string | null; linkedinUrl: string | null };
export type ResumeReviewContext = { targetRole: string; jobDescription: string; profile: StaticProfile; repositories: GithubEvidence[] };
export type ResumeReviewIssue = { path: string; code: string; message: string; severity: "error" | "warning" };
export type KeywordCoverage = { percent: number; matchedKeywords: string[]; missingKeywords: string[]; totalKeywords: number };
export type ResumeReview = { resume: TailoredCv | null; canSave: boolean; issues: ResumeReviewIssue[]; coverage: KeywordCoverage };
export type ResumeVersion = { id: string; version: number; resume: TailoredCv; identity: ResumeIdentity; review: ResumeReview; createdAt: string };
