import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readDemoEvidence } from "../src/lib/demo/readiness";

const student = "10000000-0000-4000-8000-000000000001";
const tpo = "10000000-0000-4000-8000-000000000002";
const company = "10000000-0000-4000-8000-000000000003";
const employer = "20000000-0000-4000-8000-000000000001";
const job = "30000000-0000-4000-8000-000000000001";
const application = "40000000-0000-4000-8000-000000000001";
const device = "50000000-0000-4000-8000-000000000001";
const contact = "60000000-0000-4000-8000-000000000001";

describe("aggregate-only demo evidence", () => {
  let pg: PGlite;
  beforeAll(async () => {
    pg = await PGlite.create({ extensions: { vector } });
    await migrate(drizzle(pg), { migrationsFolder: "drizzle" });
  });
  beforeEach(async () => { await pg.exec("TRUNCATE users, companies CASCADE"); });
  afterAll(async () => { await pg?.close(); });

  async function workflow() {
    await pg.query("INSERT INTO companies(id,name,domain) VALUES($1,'Private employer','employer.example')", [employer]);
    await pg.query("INSERT INTO users(id,role,full_name,email,college_name,gmail_oauth_refresh_token) VALUES($1,'student','Private Student','private-student@example.com','Short College','encrypted-private-token'),($2,'tpo','Private Officer','private-officer@example.com','Official College',null),($3,'company_rep','Private Rep','private-rep@example.com','Official College',null)", [student, tpo, company]);
    await pg.query("INSERT INTO app_runtime.account_access(user_id,google_subject,profile_complete,college_sharing,company_id) VALUES($1,'subject-student',true,true,null),($2,'subject-tpo',true,false,null),($3,'subject-company',true,false,$4)", [student, tpo, company, employer]);
    await pg.query("INSERT INTO jobs(id,company_id,title,jd_raw_text,channel) VALUES($1,$2,'Private role','Private job description','on_campus_tpo')", [job, employer]);
    await pg.query("INSERT INTO applications(id,student_id,job_id,stage) VALUES($1,$2,$3,'interview_scheduled')", [application, student, job]);
    await pg.query("INSERT INTO agent_runtime.gmail_mailboxes(student_id,email_address,history_id,sync_mode,watch_expires_at) VALUES($1,'private-student@example.com','100','push',now()+interval '1 day')", [student]);
    await pg.query("INSERT INTO agent_runtime.gmail_receipts(student_id,message_id,thread_id,received_at,outcome,application_id,notification) VALUES($1,'message-1','private-thread',now(),'updated',$2,'Private notification')", [student, application]);
    await pg.query("INSERT INTO app_runtime.application_stage_events(application_id,from_stage,to_stage,source,reason,occurred_at,event_key) VALUES($1,'applied','interview_scheduled','gmail','Private email reason',now(),'gmail:message-1'),($1,'saved','applied','manual','Private manual reason',now(),'manual-event')", [application]);
    await pg.query("INSERT INTO app_runtime.browser_capture_devices(id,student_id,token_hash,extension_origin,installation_id,label,expires_at) VALUES($1,$2,'private-device-token','chrome-extension://test',$1,'Private laptop',now()+interval '1 day')", [device, student]);
    await pg.query("INSERT INTO app_runtime.browser_capture_events(student_id,device_id,capture_id,fingerprint,payload_hash,application_id,job_id,source_url,confirmation,stage) VALUES($1,$2,$2,'private-fingerprint','private-hash',$3,$4,'https://employer.example/private','manual','applied')", [student, device, application, job]);
    await pg.query("INSERT INTO app_runtime.campus_drives(job_id,college_name,created_by_user_id,description_origin) VALUES($1,'Official College',$2,'provided')", [job, tpo]);
    await pg.query('INSERT INTO "college_company_Outreach"(id,college_name,company_id,tpo_stage) VALUES($1,\'Official College\',$2,\'lead_discovered_in_datalake\')', [device, employer]);
    await pg.query("INSERT INTO contacts_and_alumni(id,company_id,full_name,job_title,linkedin_url,is_alumni,alumni_college_name) VALUES($1,$2,'Public Alumnus','Vice President','https://linkedin.com/in/public-alumnus',true,'Official College')", [contact, employer]);
    await pg.query("INSERT INTO app_runtime.scout_evidence(company_id,contact_id,source_url,quote,fingerprint) VALUES($1,null,'https://employer.example','Public company source','company'),($1,$2,'https://employer.example/team','Public person source','person')", [employer, contact]);
    await pg.query("INSERT INTO app_runtime.job_sources(job_id,provider,board,external_id,source_url,apply_url) VALUES($1,'jooble','in','posting-1','https://example.com/job','https://example.com/apply')", [job]);
  }

  it("reports missing migrations without querying absent tables or returning raw database errors", async () => {
    const empty = await PGlite.create();
    try {
      const report = await readDemoEvidence(empty);
      expect(report.schemaReady).toBe(false);
      expect(report.missingTables).toContain("public.users");
      expect(report.signals).toBeNull();
      expect(report.liveProofVerified).toBe(false);
    } finally { await empty.close(); }
  });

  it("reports zero counts for an empty migrated database and never certifies real-use proof", async () => {
    const report = await readDemoEvidence(pg);
    expect(report.schemaReady).toBe(true);
    expect(Object.values(report.signals!)).not.toHaveLength(0);
    expect(Object.values(report.signals!).every((count) => count === 0)).toBe(true);
    expect(report.liveProofVerified).toBe(false);
  });

  it("counts linked workflow signals without leaking identities, tokens, text or URLs", async () => {
    await workflow();
    const report = await readDemoEvidence(pg);
    expect(report.signals).toMatchObject({ studentAccounts: 1, tpoAccounts: 1, companyAccounts: 1, completedStudentProfiles: 1, sharedStudentsWithoutExactTpoCollege: 1, savedApplications: 0, submittedApplications: 1, connectedMailboxes: 1, registeredPushWatches: 1, mailboxesNeedingResync: 0, gmailStageUpdates: 1, activeBrowserDevices: 1, browserCaptures: 1, campusDrives: 1, campusRelationships: 1, publicJobSources: 1, sourcedCompanies: 1, sourcedContacts: 1, sourcedAlumni: 1 });
    expect(report.liveProofVerified).toBe(false);
    const output = JSON.stringify(report);
    for (const secret of ["Private", "private-", "encrypted-", "Official College", "Short College", "subject-", "https://", student, employer]) expect(output).not.toContain(secret);
    await pg.query("UPDATE users SET college_name='Official College' WHERE id=$1", [student]);
    expect((await readDemoEvidence(pg)).signals!.sharedStudentsWithoutExactTpoCollege).toBe(0);
  });

  it("requires a same-student receipt linked to its exact Gmail stage event", async () => {
    await workflow();
    await pg.query("UPDATE app_runtime.application_stage_events SET event_key='gmail:another-message' WHERE source='gmail'");
    expect((await readDemoEvidence(pg)).signals!.gmailStageUpdates).toBe(0);
    await pg.query("UPDATE app_runtime.application_stage_events SET event_key='gmail:message-1' WHERE source='gmail'");
    await pg.query("UPDATE agent_runtime.gmail_receipts SET student_id=$1", [tpo]);
    expect((await readDemoEvidence(pg)).signals!.gmailStageUpdates).toBe(0);
  });

  it("excludes disconnected, unverified and disabled accounts and distinguishes expired watches/devices", async () => {
    await workflow();
    await pg.query("UPDATE agent_runtime.gmail_mailboxes SET watch_expires_at=now()-interval '1 hour',resync_required=true");
    await pg.query("UPDATE app_runtime.browser_capture_devices SET revoked_at=now()");
    expect((await readDemoEvidence(pg)).signals).toMatchObject({ connectedMailboxes: 1, registeredPushWatches: 0, mailboxesNeedingResync: 1, activeBrowserDevices: 0, browserCaptures: 1 });
    await pg.query("UPDATE users SET gmail_oauth_refresh_token=null");
    expect((await readDemoEvidence(pg)).signals!.connectedMailboxes).toBe(0);
    await pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [student]);
    await pg.query("UPDATE app_runtime.account_access SET google_subject=null WHERE user_id=$1", [tpo]);
    await pg.query("UPDATE app_runtime.account_access SET company_id=null WHERE user_id=$1", [company]);
    expect((await readDemoEvidence(pg)).signals).toMatchObject({ studentAccounts: 0, tpoAccounts: 0, companyAccounts: 0, gmailStageUpdates: 0, submittedApplications: 0, browserCaptures: 0, campusDrives: 0 });
  });

  it("uses one bounded read-only transaction and rolls back safely on errors", async () => {
    const statements: string[] = [];
    const failing = { async query(sql: string) { statements.push(sql); if (sql.startsWith("SELECT")) throw new Error("private database details"); return { rows: [] }; } };
    await expect(readDemoEvidence(failing)).rejects.toThrow("Demo evidence check failed; connection details are not printed.");
    expect(statements[0]).toMatch(/BEGIN.*READ ONLY/i);
    expect(statements[1]).toMatch(/statement_timeout.*10000/);
    expect(statements.at(-1)).toBe("ROLLBACK");
  });
});
