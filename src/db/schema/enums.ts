import { pgEnum } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["student", "tpo", "company_rep"]);
export const companyWorkPolicy = pgEnum("company_work_policy", ["remote", "hybrid", "onsite", "unknown"]);
export const jobWorkPolicy = pgEnum("job_work_policy", ["remote", "hybrid", "onsite"]);
export const seniorityLevel = pgEnum("seniority_level", ["cxo", "vp", "director", "manager", "recruiter", "ic"]);
export const jobChannel = pgEnum("job_channel", ["on_campus_tpo", "direct_off_campus"]);
export const applicationSource = pgEnum("application_source", ["college_tpo", "direct_portal", "cold_outreach"]);
export const applicationStage = pgEnum("application_stage", ["saved", "applied", "oa_received", "interview_scheduled", "offer_received", "rejected"]);
export const tpoStage = pgEnum("tpo_stage", ["lead_discovered_in_datalake", "contacted", "jd_shared", "dates_finalized", "drive_completed"]);
