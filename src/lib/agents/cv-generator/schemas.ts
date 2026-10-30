import { z } from "zod";

const text = z.string().trim().min(1).max(2000);
export const githubUsernameSchema = z.string().regex(/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i, "Enter a GitHub username, not a URL.");
export const generationInputSchema = z.strictObject({
  target_role: z.string().trim().min(2).max(200),
  job_description: z.string().trim().min(20).max(30_000),
});
export const experienceSchema = z.strictObject({
  company: text, title: text, start_date: text, end_date: text.nullable(),
  bullets: z.array(text).min(1).max(12),
});
export const educationSchema = z.strictObject({
  institution: text, degree: text, graduation_year: z.number().int().min(1950).max(2100),
  cgpa: z.number().min(0).max(10).optional(),
});
export const certificateSchema = z.strictObject({
  name: text, issuer: text, issued_at: text, credential_url: z.url().max(2000).optional(),
});
export const staticProfileSchema = z.strictObject({
  past_experience: z.array(experienceSchema).max(20),
  education: z.array(educationSchema).min(1).max(10),
  certificates: z.array(certificateSchema).max(30),
  skills: z.array(text).max(150),
});
export const manifestSchema = z.strictObject({ path: z.string().min(1).max(500), content: z.string().max(6000) });
export const githubEvidenceSchema = z.strictObject({
  name: z.string().min(1).max(100), html_url: z.url().max(2000),
  description: z.string().max(2000), readme_summary: z.string().max(600),
  readme_content: z.string().max(12_000), languages: z.array(text).max(100),
  dependency_frameworks: z.array(text).max(300), dependency_files: z.array(text).max(4),
  commit_count: z.number().int().nonnegative(), deployed_url: z.url().max(2000).nullable(),
  manifests: z.array(manifestSchema).max(4), fetched_at: z.iso.datetime(),
  evidence_warnings: z.array(z.string().max(500)).max(100),
});
const skillsSchema = z.strictObject({
  languages: z.array(text).max(50), frameworks: z.array(text).max(50),
  databases: z.array(text).max(50), tools: z.array(text).max(50), other: z.array(text).max(50),
});
const projectsSchema = z.array(z.strictObject({
  name: text, url: z.url().max(2000), technologies: z.array(text).max(30), bullets: z.array(text).min(1).max(5),
})).max(4);
const resumeFields = {
  target_role: text, ats_match_score: z.number().int().min(0).max(100),
  matched_keywords: z.array(text).max(15), summary: z.string().trim().min(1).max(1600),
  skills_categorized: skillsSchema, experience: z.array(experienceSchema).max(20),
  selected_github_projects: projectsSchema,
};
export const atsResumeSchema = z.strictObject({
  ...resumeFields, education: z.array(educationSchema).min(1).max(10), certifications: z.array(certificateSchema).max(30),
});
// Structured Outputs requires every property to be required. Normalize wire
// nulls to omitted optional fields before returning the domain resume.
export const resumeModelSchema = z.strictObject({
  ...resumeFields,
  selected_github_projects: z.array(projectsSchema.element.extend({ url: z.string().min(1).max(2000) })).max(4),
  education: z.array(educationSchema.extend({ cgpa: z.number().min(0).max(10).nullable() })).min(1).max(10),
  certifications: z.array(certificateSchema.extend({ credential_url: z.string().min(1).max(2000).nullable() })).max(30),
});
export const keywordsSchema = z.strictObject({ keywords: z.array(z.string().trim().min(1).max(100)).min(1).max(15) });
export const profileToolSchema = z.strictObject({ user_id: z.uuid() });
export const githubToolSchema = z.strictObject({ github_username: githubUsernameSchema });

export type AtsResume = z.infer<typeof atsResumeSchema>;
export type GenerationInput = z.infer<typeof generationInputSchema>;
export type GithubEvidence = z.infer<typeof githubEvidenceSchema>;
export type StaticProfile = z.infer<typeof staticProfileSchema>;
