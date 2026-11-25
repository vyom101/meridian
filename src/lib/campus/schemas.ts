import { z } from "zod";
import { publicSourceUrlSchema } from "../workspace/schemas";

export const driveStatusSchema = z.enum(["draft", "open", "closed", "completed", "cancelled"]);
export const outreachStages = ["lead_discovered_in_datalake", "contacted", "jd_shared", "dates_finalized", "drive_completed"] as const;
export const outreachStageSchema = z.enum(outreachStages);
const timeZoneSchema = z.string().trim().min(1).max(100).refine((value) => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Choose a valid IANA time zone.");

const details = {
  title: z.string().trim().min(2).max(200), description: z.string().trim().min(20).max(30_000),
  location: z.string().trim().min(1).max(200).nullable(), workPolicy: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  status: driveStatusSchema, descriptionOrigin: z.enum(["published", "provided"]),
  sourceUrl: publicSourceUrlSchema.nullable(), sourceNote: z.string().trim().min(5).max(500),
  applicationUrl: publicSourceUrlSchema.nullable(), applicationInstructions: z.string().trim().max(3000),
  scheduledAt: z.iso.datetime({ offset: true }).nullable(), applicationDeadline: z.iso.datetime({ offset: true }).nullable(),
  timeZone: timeZoneSchema, minCgpa: z.number().min(0).max(10).multipleOf(0.01).nullable(),
  graduationYears: z.array(z.number().int().min(1950).max(2100)).max(20).transform((years) => [...new Set(years)].sort()),
  eligibilityNotes: z.string().trim().max(3000),
};

function validateDetails(input: z.infer<typeof driveDetailsSchema>, context: z.RefinementCtx) {
  if (input.descriptionOrigin === "published" && !input.sourceUrl) context.addIssue({ code: "custom", path: ["sourceUrl"], message: "Include the original published job URL." });
  if (!input.applicationUrl && input.applicationInstructions.length < 10) context.addIssue({ code: "custom", path: ["applicationInstructions"], message: "Include an application URL or clear campus application instructions." });
  if (input.applicationDeadline && input.scheduledAt && new Date(input.applicationDeadline) > new Date(input.scheduledAt)) context.addIssue({ code: "custom", path: ["applicationDeadline"], message: "The deadline must be before the drive starts." });
}
const driveDetailsSchema = z.strictObject(details);
export const driveCreateSchema = driveDetailsSchema.extend({ companyId: z.uuid() }).superRefine(validateDetails);
export const drivePatchSchema = driveDetailsSchema.extend({ expectedRevision: z.number().int().positive() }).superRefine(validateDetails);
export const outreachCreateSchema = z.strictObject({ companyId: z.uuid(), primaryContactId: z.uuid().nullable(), notes: z.string().trim().max(5000) });
export const outreachPatchSchema = z.strictObject({ stage: outreachStageSchema, primaryContactId: z.uuid().nullable(), notes: z.string().trim().max(5000), expectedUpdatedAt: z.iso.datetime({ offset: true }).nullable() });
export type DriveCreate = z.infer<typeof driveCreateSchema>;
export type DrivePatch = z.infer<typeof drivePatchSchema>;
export type DriveStatus = z.infer<typeof driveStatusSchema>;

/** A company asking a college's placement team to run a campus drive for one role. */
export const driveRequestSchema = z.strictObject({
  collegeName: z.string().trim().min(2).max(180),
  title: details.title, description: details.description, location: details.location, workPolicy: details.workPolicy,
  applicationUrl: details.applicationUrl, applicationInstructions: details.applicationInstructions,
  scheduledAt: details.scheduledAt, applicationDeadline: details.applicationDeadline,
  minCgpa: details.minCgpa, graduationYears: details.graduationYears, eligibilityNotes: details.eligibilityNotes,
  note: z.string().trim().max(400).default(""),
}).superRefine((input, context) => {
  if (!input.applicationUrl && input.applicationInstructions.length < 10) context.addIssue({ code: "custom", path: ["applicationInstructions"], message: "Include an application URL or clear instructions for applying." });
  if (input.applicationDeadline && input.scheduledAt && new Date(input.applicationDeadline) > new Date(input.scheduledAt)) context.addIssue({ code: "custom", path: ["applicationDeadline"], message: "The deadline must be before the drive starts." });
});
export type DriveRequest = z.infer<typeof driveRequestSchema>;
