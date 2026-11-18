import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { createWorkspaceStore } from "../src/lib/workspace/store";
import { profile, repositories, validModelResume } from "./fixtures/resume";

const studentId = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const companyId = "20000000-0000-4000-8000-000000000001";
const jobId = "30000000-0000-4000-8000-000000000001";
const student = { userId: studentId, role: "student" as const };
const other = { userId: otherId, role: "student" as const };
const profileInput = { profile: { fullName: "Student Example", collegeName: "Example College", graduationYear: 2027, cgpa: 10, githubUsername: "student", linkedinUrl: null, ...profile, collegeSharing: true } };
const manual = { companyName: "New Employer", companyDomain: "new.example", title: "Developer", description: "Build reliable TypeScript applications for customers.", sourceUrl: "https://new.example/jobs/1", stage: "saved" as const };

describe("persisted student workspace", () => {
  let pg: PGlite;
  let store: ReturnType<typeof createWorkspaceStore>;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    store = createWorkspaceStore(db);
  });
  beforeEach(async () => {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,github_username,static_profile_json,github_cached_repos_json) VALUES ($1,'student','Student','student@example.com','Example College','student',$3,$4), ($2,'student','Other','other@example.com','Example College',null,null,null)", [studentId, otherId, JSON.stringify(profile), JSON.stringify(repositories)]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ($1),($2)", [studentId, otherId]);
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Acme','acme.example')", [companyId]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text,channel) VALUES($1,$2,'Full Stack Developer','Build applications using React, TypeScript, PostgreSQL, and Docker.','direct_off_campus')", [jobId, companyId]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,is_open) VALUES($1,'greenhouse','acme','1','https://acme.example/1','https://acme.example/apply/1',true)", [jobId]);
  });
  afterAll(async () => { await pg?.close(); });

  it("saves the complete owned profile and explicit consent without changing identity or another student", async () => {
    expect(await store.writeProfile(student, profileInput)).toEqual(profileInput);
    expect(await store.readProfile(student)).toEqual({ ...profileInput, knownColleges: [] });
    const rows = await pg.query<{ id: string; email: string; role: string; full_name: string; cgpa: string }>("SELECT id,email,role,full_name,cgpa FROM users ORDER BY id");
    expect(rows.rows[0]).toMatchObject({ email: "student@example.com", role: "student", full_name: "Student Example", cgpa: "10.00" });
    expect(rows.rows[1]).toMatchObject({ email: "other@example.com", full_name: "Other", cgpa: null });
    expect((await pg.query("SELECT profile_complete,college_sharing FROM app_runtime.account_access WHERE user_id=$1", [studentId])).rows).toEqual([{ profile_complete: true, college_sharing: true }]);
  });

  it("saves one official college spelling and lists colleges that have a placement officer", async () => {
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name) VALUES ('10000000-0000-4000-8000-000000000009','tpo','Officer','tpo@example.com','St. Francis Institute of Technology')");
    await pg.query("INSERT INTO app_runtime.account_access(user_id) VALUES ('10000000-0000-4000-8000-000000000009')");
    const saved = await store.writeProfile(student, { profile: { ...profileInput.profile, collegeName: "  sfit " } });
    expect(saved.profile.collegeName).toBe("St. Francis Institute of Technology");
    await store.writeProfile(other, { profile: { ...profileInput.profile, fullName: "Other Student", collegeName: "Example   College" } });
    expect((await pg.query("SELECT college_name FROM users WHERE id IN ($1,$2) ORDER BY id", [studentId, otherId])).rows).toEqual([{ college_name: "St. Francis Institute of Technology" }, { college_name: "Example College" }]);
    expect((await store.readProfile(student)).knownColleges).toEqual(["St. Francis Institute of Technology"]);
  });

  it("rolls back profile changes when the consent write fails", async () => {
    await pg.exec("ALTER TABLE app_runtime.account_access ADD CONSTRAINT test_no_sharing CHECK (NOT college_sharing)");
    try {
      await expect(store.writeProfile(student, profileInput)).rejects.toThrow();
      expect((await pg.query("SELECT full_name FROM users WHERE id=$1", [studentId])).rows).toEqual([{ full_name: "Student" }]);
    } finally { await pg.exec("ALTER TABLE app_runtime.account_access DROP CONSTRAINT test_no_sharing"); }
  });

  it("clears stale GitHub evidence when the saved username changes", async () => {
    await store.writeProfile(student, { profile: { ...profileInput.profile, githubUsername: "another-student" } });
    expect((await pg.query("SELECT github_cached_repos_json,profile_embedding FROM users WHERE id=$1", [studentId])).rows).toEqual([{ github_cached_repos_json: null, profile_embedding: null }]);
  });

  it("keeps saves idempotent and advances only an explicitly submitted saved application", async () => {
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    expect(saved.stage).toBe("saved");
    expect(await store.createApplication(student, { jobId, stage: "saved" })).toEqual(saved);
    const submitted = await store.createApplication(student, { jobId, stage: "applied" });
    expect(submitted).toEqual({ ...saved, stage: "applied" });
    expect(await store.createApplication(student, { jobId, stage: "saved" })).toEqual(submitted);
    await store.updateApplication(student, saved.applicationId, { stage: "interview_scheduled" });
    expect((await store.createApplication(student, { jobId, stage: "applied" })).stage).toBe("interview_scheduled");
    expect((await pg.query("SELECT * FROM applications WHERE student_id=$1", [studentId])).rows).toHaveLength(1);
  });

  it("rejects IDOR stage and CV writes atomically while permitting the owned application", async () => {
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    await expect(store.updateApplication(other, saved.applicationId, { stage: "offer_received" })).rejects.toMatchObject({ status: 404 });
    await expect(store.saveApplicationCv(other, saved.applicationId, { resume: validModelResume() })).rejects.toMatchObject({ status: 404 });
    await store.updateApplication(student, saved.applicationId, { stage: "applied", appliedVia: "cold_outreach" });
    expect((await pg.query("SELECT student_id,stage,applied_via,tailored_cv_json FROM applications")).rows).toEqual([{ student_id: studentId, stage: "applied", applied_via: "cold_outreach", tailored_cv_json: null }]);
  });

  it("rejects invalid payloads and disabled or wrong-role accounts without creating records", async () => {
    await expect(store.createApplication(student, { jobId, stage: "offer_received" })).rejects.toThrow();
    await expect(store.writeProfile(student, { profile: { ...profileInput.profile, email: "another@example.com" } })).rejects.toThrow();
    await expect(store.createApplication({ ...student, role: "tpo" }, { jobId, stage: "saved" })).rejects.toMatchObject({ status: 403 });
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [studentId]);
    await expect(store.createApplication(student, { jobId, stage: "saved" })).rejects.toMatchObject({ status: 403 });
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
  });

  it("creates manual provenance transactionally, deduplicates a student's repeat and keeps another student's JD private", async () => {
    const first = await store.createApplication(student, manual);
    expect(await store.createApplication(student, manual)).toEqual(first);
    const second = await store.createApplication(other, manual);
    expect(second.jobId).not.toBe(first.jobId);
    expect((await pg.query("SELECT * FROM companies WHERE domain='new.example'")).rows).toHaveLength(1);
    expect((await pg.query("SELECT provider,board,source_url,apply_url FROM app_runtime.job_sources WHERE job_id=$1", [first.jobId])).rows).toEqual([{ provider: "manual", board: studentId, source_url: manual.sourceUrl, apply_url: manual.sourceUrl }]);
    await expect(store.createApplication(other, { jobId: first.jobId, stage: "saved" })).rejects.toMatchObject({ status: 404 });
  });

  it("saves manual descriptions without a source privately and does not invent attribution", async () => {
    const withoutSource = { ...manual, sourceUrl: undefined };
    const first = await store.createApplication(student, withoutSource);
    expect(await store.createApplication(student, withoutSource)).toEqual(first);
    expect((await pg.query("SELECT * FROM app_runtime.job_sources WHERE job_id=$1", [first.jobId])).rows).toEqual([]);
    await expect(store.createApplication(other, { jobId: first.jobId, stage: "saved" })).rejects.toMatchObject({ status: 404 });
  });

  it("keeps a repeated source-free and domain-free manual submission idempotent", async () => {
    const value = { companyName: "New  Employer", title: "Developer", description: manual.description, stage: "saved" };
    const first = await store.createApplication(student, value);
    expect(await store.createApplication(student, value)).toEqual(first);
    expect((await pg.query("SELECT * FROM companies WHERE discovered_by_user_id=$1", [studentId])).rows).toHaveLength(1);
  });

  it("rejects closed public roles while retaining an open source alias", async () => {
    await pg.query("UPDATE app_runtime.job_sources SET is_open=false WHERE job_id=$1", [jobId]);
    await expect(store.createApplication(student, { jobId, stage: "saved" })).rejects.toMatchObject({ status: 409 });
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,is_open) VALUES($1,'greenhouse','acme','2','https://acme.example/2','https://acme.example/apply/2',true)", [jobId]);
    expect((await store.createApplication(student, { jobId, stage: "saved" })).stage).toBe("saved");
  });
  it("rejects an aggregator copy of a closed employer role while preserving an existing application", async () => {
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    await pg.query("UPDATE app_runtime.job_sources SET is_open=false WHERE job_id=$1", [jobId]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url,is_open) VALUES($1,'serpapi','query','alias','https://acme.example/alias','https://acme.example/apply/alias',true)", [jobId]);
    await expect(store.createApplication(other, { jobId, stage: "saved" })).rejects.toMatchObject({ code: "JOB_CLOSED" });
    expect(await store.createApplication(student, { jobId, stage: "saved" })).toEqual(saved);
  });

  it("fails closed on an unowned unsourced job ID", async () => {
    await pg.query("DELETE FROM app_runtime.job_sources WHERE job_id=$1", [jobId]);
    await expect(store.createApplication(student, { jobId, stage: "saved" })).rejects.toMatchObject({ status: 404 });
    expect((await pg.query("SELECT * FROM applications")).rows).toEqual([]);
  });

  it("rolls back company and job creation if the final application insert fails", async () => {
    await pg.exec("ALTER TABLE applications ADD CONSTRAINT test_no_saved CHECK (stage <> 'saved')");
    try {
      await expect(store.createApplication(student, manual)).rejects.toThrow();
      expect((await pg.query("SELECT * FROM companies WHERE domain='new.example'")).rows).toEqual([]);
      expect((await pg.query("SELECT * FROM jobs WHERE title='Developer'")).rows).toEqual([]);
      expect((await pg.query("SELECT * FROM app_runtime.job_sources WHERE provider='manual'")).rows).toEqual([]);
    } finally { await pg.exec("ALTER TABLE applications DROP CONSTRAINT test_no_saved"); }
  });

  it("validates the CV against the owned job and saved student evidence", async () => {
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    const resume = validModelResume();
    await expect(store.saveApplicationCv(student, saved.applicationId, { resume: { ...resume, target_role: "Data Analyst" } })).rejects.toMatchObject({ status: 400 });
    await expect(store.saveApplicationCv(student, saved.applicationId, { resume: { ...resume, education: [{ institution: "Other College", degree: "MBA", graduation_year: 2028 }] } })).rejects.toMatchObject({ status: 400 });
    await store.saveApplicationCv(student, saved.applicationId, { resume });
    expect((await pg.query<{ tailored_cv_json: { target_role: string } }>("SELECT tailored_cv_json FROM applications WHERE id=$1", [saved.applicationId])).rows[0].tailored_cv_json.target_role).toBe("Full Stack Developer");
  });

  it("rejects claimed JD keywords absent from the role and recomputes the saved score", async () => {
    await pg.query("UPDATE jobs SET jd_raw_text=jd_raw_text || ' Python is also required.', extracted_ats_keywords=ARRAY['React','TypeScript','PostgreSQL','Docker','Python'] WHERE id=$1", [jobId]);
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    const resume = validModelResume();
    await expect(store.saveApplicationCv(student, saved.applicationId, { resume: { ...resume, matched_keywords: ["SQL"] } })).rejects.toMatchObject({ code: "CV_EVIDENCE_MISMATCH" });
    await store.saveApplicationCv(student, saved.applicationId, { resume: { ...resume, ats_match_score: 100 } });
    const { rows } = await pg.query<{ tailored_cv_json: { ats_match_score: number; matched_keywords: string[] } }>("SELECT tailored_cv_json FROM applications WHERE id=$1", [saved.applicationId]);
    expect(rows[0].tailored_cv_json.ats_match_score).toBe(80);
    expect(rows[0].tailored_cv_json.matched_keywords).toEqual(["React", "TypeScript", "PostgreSQL", "Docker"]);
  });
  it("saves valid generated keywords beyond the public feed's smaller extractor list", async () => {
    const expanded = { ...profile, skills: [...profile.skills, "REST"] };
    await pg.query("UPDATE users SET static_profile_json=$2 WHERE id=$1", [studentId, JSON.stringify(expanded)]);
    await pg.query("UPDATE jobs SET jd_raw_text=jd_raw_text || ' Design REST APIs.', extracted_ats_keywords=ARRAY['React'] WHERE id=$1", [jobId]);
    const saved = await store.createApplication(student, { jobId, stage: "saved" });
    const resume = validModelResume();
    await store.saveApplicationCv(student, saved.applicationId, { resume: { ...resume, matched_keywords: [...resume.matched_keywords, "REST"], skills_categorized: { ...resume.skills_categorized, other: ["REST"] } } });
    const { rows } = await pg.query<{ tailored_cv_json: { matched_keywords: string[] } }>("SELECT tailored_cv_json FROM applications WHERE id=$1", [saved.applicationId]);
    expect(rows[0].tailored_cv_json.matched_keywords).toContain("REST");
  });
  it("reviews legacy generated saves against the frozen target and complete keyword coverage after provider changes",async()=>{
    await pg.query("UPDATE jobs SET jd_raw_text=jd_raw_text || ' Python is also required.' WHERE id=$1",[jobId]);
    const saved=await store.createApplication(student,{jobId,stage:"saved"});
    await pg.query("UPDATE jobs SET title='Senior Rust Developer',jd_raw_text='Develop Rust services.',extracted_ats_keywords=ARRAY['Rust'] WHERE id=$1",[jobId]);
    await store.saveApplicationCv(student,saved.applicationId,{resume:validModelResume()});
    const versions=await pg.query<{review:{coverage:{percent:number;missingKeywords:string[];totalKeywords:number}};resume:{target_role:string;ats_match_score:number}}>("SELECT resume,review FROM app_runtime.application_resume_versions WHERE application_id=$1",[saved.applicationId]);
    expect(versions.rows[0].resume).toMatchObject({target_role:"Full Stack Developer",ats_match_score:80});
    expect(versions.rows[0].review.coverage).toMatchObject({percent:80,missingKeywords:["Python"],totalKeywords:5});
    expect((await pg.query("SELECT stage FROM applications WHERE id=$1",[saved.applicationId])).rows).toEqual([{stage:"saved"}]);
    await expect(store.saveApplicationCv(student,saved.applicationId,{resume:{...validModelResume(),target_role:"Senior Rust Developer"}})).rejects.toMatchObject({code:"CV_ROLE_MISMATCH"});
  });
});
