import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../../src/db/schema";
import { repositories } from "./resume";

export const placementIds = {
  tpo: "13000000-0000-4000-8000-000000000001", rep: "13000000-0000-4000-8000-000000000002",
  student: "13000000-0000-4000-8000-000000000003", saver: "13000000-0000-4000-8000-000000000004",
  unshared: "13000000-0000-4000-8000-000000000005", foreign: "13000000-0000-4000-8000-000000000006",
  company: "23000000-0000-4000-8000-000000000001", otherCompany: "23000000-0000-4000-8000-000000000002",
  job: "43000000-0000-4000-8000-000000000001", otherJob: "43000000-0000-4000-8000-000000000002",
  application: "53000000-0000-4000-8000-000000000001",
};
export const placementTpo = { userId: placementIds.tpo, role: "tpo" as const };
export const placementRep = { userId: placementIds.rep, role: "company" as const };
export async function placementDatabase() {
  const pg = await PGlite.create({ extensions: { vector } });
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  async function reset() {
    await pg.exec('TRUNCATE users, companies, jobs, applications, contacts_and_alumni, "college_company_Outreach" CASCADE');
    const id = placementIds;
    await pg.query("INSERT INTO users (id,role,full_name,email,college_name,graduation_year,cgpa,github_username) VALUES ($1,'tpo','Officer','officer@example.com','Assigned College',null,null,null),($2,'company_rep','Rep','rep@example.com','Assigned College',null,null,null),($3,'student','Related Applicant','related@example.com','Assigned College',2027,8.5,'student'),($4,'student','Private Saver','saver@example.com','Assigned College',2027,9.0,null),($5,'student','Unshared Applicant','unshared@example.com','Assigned College',2027,7.0,null),($6,'student','Foreign Applicant','foreign@example.com','Other College',2027,8.0,null)", [id.tpo,id.rep,id.student,id.saver,id.unshared,id.foreign]);
    await pg.query("INSERT INTO companies (id,name,domain) VALUES ($1,'Employer','employer.example'),($2,'Other Employer','other-employer.example')", [id.company,id.otherCompany]);
    await pg.query("INSERT INTO app_runtime.account_access (user_id,company_id,college_sharing,profile_complete) VALUES ($1,null,false,true),($2,$7,false,true),($3,null,true,true),($4,null,true,true),($5,null,false,true),($6,null,true,true)", [id.tpo,id.rep,id.student,id.saver,id.unshared,id.foreign,id.company]);
    await pg.query("INSERT INTO jobs (id,company_id,title,jd_raw_text,extracted_ats_keywords,channel) VALUES ($1,$3,'Frontend Developer','Build accessible React interfaces using TypeScript and reusable web components.',ARRAY['React','TypeScript'],'direct_off_campus'),($2,$4,'Other Developer','Work on a different employer team building software.',ARRAY['Python'],'direct_off_campus')", [id.job,id.otherJob,id.company,id.otherCompany]);
    await pg.query("INSERT INTO app_runtime.job_sources (job_id,provider,board,external_id,source_url,apply_url) VALUES ($1,'ashby','fixture','frontend','https://employer.example/jobs/frontend','https://employer.example/jobs/frontend'),($2,'ashby','fixture','other','https://other-employer.example/jobs/other','https://other-employer.example/jobs/other')", [id.job,id.otherJob]);
    await pg.query("INSERT INTO applications (id,student_id,job_id,stage,updated_at) VALUES ($1,$2,$3,'oa_received','2026-10-01T12:00:00Z'),(gen_random_uuid(),$4,$3,'saved',now()),(gen_random_uuid(),$5,$3,'applied',now()),(gen_random_uuid(),$6,$3,'applied',now())", [id.application,id.student,id.job,id.saver,id.unshared,id.foreign]);
    await pg.query("UPDATE users SET static_profile_json=$1::jsonb WHERE role='student'", [JSON.stringify({ skills: ["Python"], education: [], certificates: [], past_experience: [] })]);
    await pg.query("UPDATE users SET static_profile_json=$1::jsonb, github_cached_repos_json=$2::jsonb WHERE id=$3", [JSON.stringify({ skills: ["React","TypeScript"], education: [], certificates: [], past_experience: [{ company: "PRIVATE EXPERIENCE" }] }),JSON.stringify(repositories),id.student]);
  }
  return { pg, db, reset };
}
