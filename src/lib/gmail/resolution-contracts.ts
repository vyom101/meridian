import { z } from "zod";
import { applicationStageSchema } from "../workspace/schemas";
import type { DashboardApplication } from "../dashboard/types";

const base={messageId:z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),confirmed:z.literal(true),note:z.string().trim().max(500).optional()};
export const gmailResolutionSchema=z.discriminatedUnion("choice",[
  z.strictObject({...base,choice:z.literal("announcement")}),
  z.strictObject({...base,choice:z.literal("not_recruitment")}),
  z.strictObject({...base,choice:z.literal("application"),applicationId:z.uuid(),stage:applicationStageSchema.nullable(),expectedStage:applicationStageSchema,expectedUpdatedAt:z.iso.datetime({offset:true}).nullable()}),
]);
export type GmailResolution=z.infer<typeof gmailResolutionSchema>;
export type GmailResolutionApplication=Pick<DashboardApplication,"id"|"jobTitle"|"companyName"|"stage"|"updatedAt">;
export type GmailResolutionResult={outcome:string;applicationId:string|null;notification:string|null;duplicate:boolean};
