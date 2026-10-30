import { z } from "zod";
import { publicSourceUrlSchema } from "../workspace/schemas";

export const intelligenceSourceSchema=z.strictObject({url:publicSourceUrlSchema,checkedAt:z.iso.datetime()});
export const placementIntelligenceSchema=z.strictObject({
  role:z.enum(["tpo","company"]),generatedAt:z.iso.datetime(),windowDays:z.literal(90),
  summary:z.strictObject({students:z.number().int().nonnegative(),applications:z.number().int().nonnegative(),submitted:z.number().int().nonnegative(),stale:z.number().int().nonnegative(),stages:z.record(z.enum(["saved","applied","oa_received","interview_scheduled","offer_received","rejected","not_set"]),z.number().int().nonnegative())}),
  assessments:z.array(z.strictObject({jobId:z.string(),jobTitle:z.string(),companyName:z.string(),progressed:z.number().int().nonnegative(),rejected:z.number().int().nonnegative(),unresolved:z.number().int().nonnegative(),excluded:z.number().int().nonnegative(),rate:z.number().min(0).max(1).nullable(),supportRecommended:z.boolean()})).max(500),
  insights:z.array(z.strictObject({id:z.string(),category:z.enum(["support","stale","deadline","outreach","alumni","coverage"]),title:z.string(),detail:z.string(),href:z.union([publicSourceUrlSchema,z.enum(["#students","#candidates","#campus-drives","#outreach"])]),sources:z.array(intelligenceSourceSchema).max(5)})).max(30),
  coverage:z.strictObject({applicationsScanned:z.number().int().nonnegative(),totalApplications:z.number().int().nonnegative(),historyApplications:z.number().int().nonnegative(),limited:z.boolean()}),
});
export type PlacementIntelligence=z.infer<typeof placementIntelligenceSchema>;
