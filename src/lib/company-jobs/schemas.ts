import { z } from "zod";
import { publicSourceUrlSchema } from "../workspace/schemas";

const details = {
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(20).max(30_000),
  location: z.string().trim().min(1).max(200).nullable(),
  workPolicy: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  applyUrl: publicSourceUrlSchema,
  isOpen: z.boolean(),
};
export const companyJobCreateSchema = z.strictObject(details);
export const companyJobCreateRequestSchema = companyJobCreateSchema.extend({ requestId: z.uuid().optional() });
export const companyJobUpdateSchema = companyJobCreateSchema.extend({ expectedUpdatedAt: z.iso.datetime({ offset: true }) });
export type CompanyJobInput = z.infer<typeof companyJobCreateSchema>;
export type CompanyJob = CompanyJobInput & { id: string; updatedAt: string };
