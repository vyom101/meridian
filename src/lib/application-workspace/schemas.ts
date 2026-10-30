import { z } from "zod";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const webUrl = z.url().max(2000).refine((value) => { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password; }, "Use an HTTP or HTTPS link without credentials.");
export const privateContactSchema = z.strictObject({ name: z.string().trim().min(1).max(200), title: optionalText(200), email: z.email().max(320).nullable().optional(), linkedinUrl: webUrl.nullable().optional(), notes: optionalText(1000) });
export const workspaceDetailPatchSchema = z.strictObject({
  revision: z.number().int().positive(), notes: z.string().max(8000), deadlineAt: z.iso.datetime({ offset: true }).nullable(),
  interviewAt: z.iso.datetime({ offset: true }).nullable(),
  interviewTimeZone: z.string().max(100).refine((value) => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return value === "UTC" || value.includes("/"); } catch { return false; } }, "Choose an IANA timezone.").nullable(),
  interviewUrl: webUrl.nullable(), interviewLocation: z.string().trim().max(1000).nullable(), contacts: z.array(privateContactSchema).max(10),
}).refine((value) => !value.interviewAt || !!value.interviewTimeZone, { path: ["interviewTimeZone"], message: "Choose a timezone for the interview." });
export const resumeReviewInputSchema = z.strictObject({ resume: z.unknown() });
export const resumeSaveInputSchema = z.strictObject({ resume: z.unknown(), acknowledgeWarnings: z.boolean().optional() });
export const resumeUsedInputSchema = z.strictObject({ versionId: z.uuid() });
export type PrivateContact = z.infer<typeof privateContactSchema>;
export type WorkspaceDetailPatch = z.infer<typeof workspaceDetailPatchSchema>;
export type JobSnapshot = { title: string; description: string; companyName: string; location: string | null; workPolicy: string | null; sourceUrl: string | null; applyUrl: string | null; capturedAt: string; captureReason: "application_saved" | "first_workspace_open" };
