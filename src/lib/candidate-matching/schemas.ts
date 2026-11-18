import { z } from "zod";

export const candidateMatchRequestSchema = z.strictObject({
  jobId: z.uuid(), minCgpa: z.number().min(0).max(10).nullable().default(null),
  requiredGithubTech: z.array(z.string().trim().min(1).max(60)).max(8).default([]),
  requiredSkills: z.array(z.string().trim().min(1).max(60)).max(8).default([]), githubEvidenceOnly: z.boolean().default(false),
});
const projectSchema = z.strictObject({ name: z.string(), description: z.string(), technologies: z.array(z.string()), url: z.url() });
export const candidateMatchSchema = z.strictObject({
  id: z.uuid(), fullName: z.string(), collegeName: z.string(), cgpa: z.number().nullable(),
  similarity: z.number().min(-1).max(1), matchedSkills: z.array(z.string()), missingSkills: z.array(z.string()),
  projects: z.array(projectSchema).max(4), eligibilityNotes: z.array(z.string()), inputLimited: z.boolean(),
  explanation: z.strictObject({ summary: z.string(), evidence: z.array(z.strictObject({ skill: z.string(), projects: z.array(z.strictObject({ name: z.string(), url: z.url() })) })) }).optional(),
});
export const candidateMatchResponseSchema = z.strictObject({
  jobId: z.uuid(), jobTitle: z.string(), model: z.string(), generatedAt: z.iso.datetime(),
  candidates: z.array(candidateMatchSchema).max(200),
  coverage: z.strictObject({ total: z.number().int().nonnegative(), scanned: z.number().int().nonnegative(), eligible: z.number().int().nonnegative(), ranked: z.number().int().nonnegative(), pending: z.number().int().nonnegative(), prepared: z.number().int().nonnegative(), partial: z.boolean(), jobInputLimited: z.boolean() }),
});
export type CandidateMatchRequest = z.infer<typeof candidateMatchRequestSchema>;
export type CandidateMatchResponse = z.infer<typeof candidateMatchResponseSchema>;
