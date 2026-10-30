import { z } from "zod";
import type { WorkspaceProfile } from "../workspace/schemas";
import { MAX_CV_TEXT } from "./limits";

export const importRequestSchema = z.strictObject({ text: z.string().trim().min(80).max(MAX_CV_TEXT), consent: z.literal(true) });
const text = z.string().trim().min(1).max(200);
const year = z.number().int().min(1950).max(2100).nullable();
const cgpa = z.number().min(0).max(10).nullable();
export const importModelSchema = z.strictObject({
  fullName: text.nullable(), collegeName: text.nullable(), graduationYear: year, cgpa,
  githubUsername: z.string().max(100).nullable(), linkedinUrl: z.string().max(500).nullable(),
  skills: z.array(z.string().trim().min(1).max(100)).max(150),
  education: z.array(z.strictObject({ institution: text, degree: text.nullable(), graduation_year: year, graduation_year_evidence: z.string().min(1).max(500).nullable(), cgpa })).max(10),
  past_experience: z.array(z.strictObject({ company: text, title: text.nullable(), start_date: text.nullable(), end_date: text.nullable(), is_current: z.boolean(), bullets: z.array(z.string().trim().min(1).max(2000)).max(12) })).max(20),
  certificates: z.array(z.strictObject({ name: text, issuer: text.nullable(), issued_at: text.nullable(), credential_url: z.string().max(2000).nullable() })).max(30),
});
export type ImportModelData = z.infer<typeof importModelSchema>;
export type ProfileDraft = Omit<WorkspaceProfile, "education"> & { education: (Omit<WorkspaceProfile["education"][number], "graduation_year"> & { graduation_year: number | null })[] };
export type ImportedProfile = Omit<ProfileDraft, "fullName" | "collegeName" | "collegeSharing"> & { fullName: string | null; collegeName: string | null };
export type ImportResult = { draft: ImportedProfile; warnings: string[] };
