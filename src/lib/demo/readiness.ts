import { z } from "zod";

const tables = [
  "public.users", "public.companies", "public.contacts_and_alumni", "public.jobs", "public.applications", 'public."college_company_Outreach"',
  "app_runtime.account_access", "app_runtime.campus_drives", "app_runtime.job_sources", "app_runtime.scout_evidence", "app_runtime.application_stage_events",
  "app_runtime.browser_capture_devices", "app_runtime.browser_capture_events", "agent_runtime.gmail_mailboxes", "agent_runtime.gmail_receipts",
] as const;

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const signalsSchema = z.object({
  studentAccounts: count, tpoAccounts: count, companyAccounts: count, completedStudentProfiles: count,
  sharedStudentsWithoutExactTpoCollege: count, savedApplications: count, submittedApplications: count,
  connectedMailboxes: count, registeredPushWatches: count, mailboxesNeedingResync: count, gmailStageUpdates: count,
  activeBrowserDevices: count, browserCaptures: count, campusDrives: count, campusRelationships: count,
  publicJobSources: count, sourcedCompanies: count, sourcedContacts: count, sourcedAlumni: count,
}).strict();

/** Pass a dedicated connection, never a pool: transaction statements must share it. */
export type DemoEvidenceClient = { query(sql: string, values?: unknown[]): Promise<{ rows: unknown[] }> };
export type DemoEvidenceReport = { schemaReady: boolean; missingTables: string[]; signals: z.infer<typeof signalsSchema> | null; liveProofVerified: false };

// Only aggregates cross the connection boundary. No identity, token, message,
// profile, resume, source excerpt or private workspace content is selected.
const evidenceQuery = `WITH enabled_accounts AS (
  SELECT u.id, u.role, u.college_name, a.company_id, a.profile_complete, a.college_sharing,
    (u.gmail_oauth_refresh_token IS NOT NULL) AS has_gmail_token
  FROM public.users u JOIN app_runtime.account_access a ON a.user_id=u.id
  WHERE NOT a.disabled AND a.google_subject IS NOT NULL
), students AS (SELECT * FROM enabled_accounts WHERE role='student'),
student_applications AS (SELECT a.id,a.student_id,a.stage FROM public.applications a JOIN students s ON s.id=a.student_id),
connected_mailboxes AS (
  SELECT m.student_id,m.sync_mode,m.watch_expires_at,m.resync_required
  FROM agent_runtime.gmail_mailboxes m JOIN students s ON s.id=m.student_id WHERE s.has_gmail_token
)
SELECT jsonb_build_object(
  'studentAccounts', (SELECT count(*) FROM students),
  'tpoAccounts', (SELECT count(*) FROM enabled_accounts WHERE role='tpo'),
  'companyAccounts', (SELECT count(*) FROM enabled_accounts WHERE role='company_rep' AND company_id IS NOT NULL),
  'completedStudentProfiles', (SELECT count(*) FROM students WHERE profile_complete),
  'sharedStudentsWithoutExactTpoCollege', (SELECT count(*) FROM students s WHERE s.college_sharing AND NOT EXISTS (SELECT 1 FROM enabled_accounts t WHERE t.role='tpo' AND t.college_name=s.college_name)),
  'savedApplications', (SELECT count(*) FROM student_applications WHERE stage='saved'),
  'submittedApplications', (SELECT count(*) FROM student_applications WHERE stage IN ('applied','oa_received','interview_scheduled','offer_received','rejected')),
  'connectedMailboxes', (SELECT count(*) FROM connected_mailboxes),
  'registeredPushWatches', (SELECT count(*) FROM connected_mailboxes WHERE sync_mode='push' AND watch_expires_at>now() AND NOT resync_required),
  'mailboxesNeedingResync', (SELECT count(*) FROM connected_mailboxes WHERE resync_required),
  'gmailStageUpdates', (SELECT count(*) FROM app_runtime.application_stage_events e JOIN student_applications a ON a.id=e.application_id
    WHERE e.source='gmail' AND EXISTS (SELECT 1 FROM agent_runtime.gmail_receipts r WHERE r.student_id=a.student_id AND r.application_id=a.id AND r.outcome='updated' AND e.event_key='gmail:' || r.message_id)),
  'activeBrowserDevices', (SELECT count(*) FROM app_runtime.browser_capture_devices d JOIN students s ON s.id=d.student_id WHERE d.revoked_at IS NULL AND d.expires_at>now()),
  'browserCaptures', (SELECT count(*) FROM app_runtime.browser_capture_events e JOIN student_applications a ON a.id=e.application_id AND a.student_id=e.student_id
    JOIN app_runtime.browser_capture_devices d ON d.id=e.device_id AND d.student_id=e.student_id),
  'campusDrives', (SELECT count(*) FROM app_runtime.campus_drives d JOIN enabled_accounts a ON a.id=d.created_by_user_id WHERE a.role='tpo' AND a.college_name=d.college_name),
  'campusRelationships', (SELECT count(*) FROM public."college_company_Outreach"),
  'publicJobSources', (SELECT count(*) FROM app_runtime.job_sources WHERE provider<>'manual'),
  'sourcedCompanies', (SELECT count(*) FROM public.companies c WHERE EXISTS (SELECT 1 FROM app_runtime.scout_evidence e WHERE e.company_id=c.id AND e.contact_id IS NULL)),
  'sourcedContacts', (SELECT count(*) FROM public.contacts_and_alumni c WHERE EXISTS (SELECT 1 FROM app_runtime.scout_evidence e WHERE e.contact_id=c.id AND e.company_id=c.company_id)),
  'sourcedAlumni', (SELECT count(*) FROM public.contacts_and_alumni c WHERE c.is_alumni AND EXISTS (SELECT 1 FROM app_runtime.scout_evidence e WHERE e.contact_id=c.id AND e.company_id=c.company_id))
) AS signals`;

/** Bounded, read-only administrative diagnostics; never proof of genuine events. */
export async function readDemoEvidence(client: DemoEvidenceClient): Promise<DemoEvidenceReport> {
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '10000ms'");
    const relations = await client.query("SELECT name, to_regclass(name)::text AS relation FROM unnest($1::text[]) AS required(name)", [[...tables]]);
    const schema = z.array(z.object({ name: z.enum(tables), relation: z.string().nullable() }).strict()).length(tables.length).parse(relations.rows);
    const missingTables = schema.filter((row) => !row.relation).map((row) => row.name);
    const signals = missingTables.length ? null : signalsSchema.parse(z.object({ signals: z.unknown() }).parse((await client.query(evidenceQuery)).rows[0]).signals);
    await client.query("COMMIT");
    return { schemaReady: !missingTables.length, missingTables, signals, liveProofVerified: false };
  } catch {
    try { await client.query("ROLLBACK"); } catch { /* Do not leak server diagnostics. */ }
    throw new Error("Demo evidence check failed; connection details are not printed.");
  }
}
