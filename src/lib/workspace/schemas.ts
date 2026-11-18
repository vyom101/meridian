import { z } from "zod";
import { atsResumeSchema, githubUsernameSchema, staticProfileSchema } from "../agents/cv-generator/schemas";
import { normalizeCollegeName } from "../college-name";

const shortText = z.string().trim().min(1).max(200);
export const publicSourceUrlSchema = z.url().max(2000).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.port
    && host.includes(".") && !host.includes(":") && !/^\d+(?:\.\d+){3}$/.test(host)
    && !["localhost", "local", "internal", "test", "invalid"].some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}, "Use a public HTTP or HTTPS source URL.");
const linkedinUrlSchema = z.url().max(500).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && ["linkedin.com", "www.linkedin.com"].includes(url.hostname.toLowerCase())
    && !url.username && !url.password && !url.port && /^\/in\/[^/]+\/?$/.test(url.pathname);
}, "Enter a LinkedIn profile URL.");
const companyDomainSchema = z.string().trim().toLowerCase().max(253)
  .regex(/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/, "Enter a company domain without a URL or path.");

export const workspaceProfileSchema = z.strictObject({
  fullName: shortText.min(2), collegeName: shortText.min(2).transform(normalizeCollegeName),
  graduationYear: z.number().int().min(1950).max(2100).nullable(),
  cgpa: z.number().min(0).max(10).multipleOf(0.01).nullable(),
  githubUsername: githubUsernameSchema.nullable(), linkedinUrl: linkedinUrlSchema.nullable(),
  ...staticProfileSchema.shape,
  skills: z.array(z.string().trim().min(1).max(100)).max(150),
  collegeSharing: z.boolean(),
});
export const profileWriteSchema = z.strictObject({ profile: workspaceProfileSchema });
export const applicationStageSchema = z.enum(["saved", "applied", "oa_received", "interview_scheduled", "offer_received", "rejected"]);
const appliedViaSchema = z.enum(["college_tpo", "direct_portal", "cold_outreach"]);
export const applicationCreateSchema = z.union([
  z.strictObject({ jobId: z.uuid(), stage: z.enum(["saved", "applied"]), appliedVia: appliedViaSchema.optional() }),
  z.strictObject({
    companyName: shortText.min(2), companyDomain: companyDomainSchema.optional(),
    title: shortText.min(2), description: z.string().trim().min(20).max(30_000),
    location: shortText.optional(), workPolicy: z.enum(["remote", "hybrid", "onsite"]).optional(),
    sourceUrl: publicSourceUrlSchema.optional(), stage: z.enum(["saved", "applied"]), appliedVia: appliedViaSchema.optional(),
  }),
]);
export const applicationPatchSchema = z.strictObject({ stage: applicationStageSchema, appliedVia: appliedViaSchema.optional() });
export const applicationCvSchema = z.strictObject({ resume: atsResumeSchema });
export type WorkspaceProfile = z.infer<typeof workspaceProfileSchema>;
export type ApplicationCreate = z.infer<typeof applicationCreateSchema>;
export type ApplicationPatch = z.infer<typeof applicationPatchSchema>;
export type ApplicationResult = { applicationId: string; jobId: string; stage: z.infer<typeof applicationStageSchema> };
export type WorkspaceActor = { userId: string; role: "student" | "tpo" | "company" };
