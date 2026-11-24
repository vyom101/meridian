import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { placementDatabase, placementIds as id } from "./fixtures/placement";
import { createTrackerStore } from "../src/lib/agents/tracker/store";
import { createGmailSuggestionService, verifyExtraction, type ApplicationExtraction } from "../src/lib/gmail/suggest";
import { createGmailSuggestionStore } from "../src/lib/gmail/suggest-store";
import { createGmailConnectionStore } from "../src/lib/gmail/connection-store";
import type { GmailMessage } from "../src/lib/gmail/client";

// Test-only fixtures: fictional companies, roles and email text.
const email = (patch: Partial<GmailMessage> = {}): GmailMessage => ({
  id: "msg1", threadId: "thread1", receivedAt: new Date("2026-11-03T09:00:00Z"), labels: ["INBOX"],
  subject: "Your application to Acme Labs", from: "careers@acmelabs.example",
  body: "Hi Asha,\nThank you for applying to Acme Labs for the Backend Intern role. Your application has been received and our team will review it.",
  ...patch,
});
const extraction = (patch: Partial<ApplicationExtraction> = {}): ApplicationExtraction => ({
  own_application: true, company_name: "Acme Labs", role_title: "Backend Intern", stage: "applied",
  company_evidence: "Thank you for applying to Acme Labs", role_evidence: "for the Backend Intern role", stage_evidence: "Your application has been received", personal_evidence: "Thank you for applying",
  ...patch,
});

describe("checking a suggested application against the email", () => {
  it("keeps a suggestion only when company, role, stage and the student's own candidacy are quoted", () => {
    expect(verifyExtraction(email(), extraction())).toEqual({ companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "applied" });
  });
  it("drops invented quotes, mismatched stages, announcements and missing roles", () => {
    expect(verifyExtraction(email(), extraction({ role_evidence: "for the Senior Architect role", role_title: "Senior Architect" }))).toBeNull();
    expect(verifyExtraction(email(), extraction({ stage: "offer_received" }))).toBeNull();
    expect(verifyExtraction(email(), extraction({ own_application: false }))).toBeNull();
    expect(verifyExtraction(email(), extraction({ role_title: null }))).toBeNull();
    expect(verifyExtraction(email({ body: "Acme Labs is hiring a Backend Intern! Your application has been received by thousands." }), extraction({ company_evidence: "Acme Labs is hiring", role_evidence: "a Backend Intern", personal_evidence: "Acme Labs is hiring" }))).toBeNull();
  });
});

describe("finding applications in flagged emails", () => {
  function service(messages: Record<string, GmailMessage | null>, outputs: Record<string, unknown>) {
    const released: string[] = [];
    const run = createGmailSuggestionService({
      store: {
        claim: async (_student: string, ids: string[]) => ({ studentId: id.student, leaseId: "lease", emailAddress: "asha@example.test", encryptedRefreshToken: "token", receipts: ids.map((messageId) => ({ messageId, threadId: messages[messageId]?.threadId ?? "gone", receivedAt: new Date("2026-11-03T09:00:00Z") })) }),
        releaseMailbox: async (_student: string, lease: string) => { released.push(lease); },
        renewLease: async () => undefined,
      } as never,
      client: { open: async () => ({ profile: async () => "asha@example.test", message: async (messageId: string) => messages[messageId] as GmailMessage }) },
      decrypt: () => "refresh",
      model: { extract: async (message) => { const output = outputs[message.id]; if (output instanceof Error) throw output; return output; } },
      tracked: async () => [{ id: "existing-app", companyName: "Beta Works", roleTitle: "Data Intern" }],
    });
    return { run: (ids: string[]) => run.run(id.student, ids), released };
  }

  it("proposes verified applications, points at ones already tracked and explains the rest, saving nothing", async () => {
    const beta = email({ id: "msg2", threadId: "thread2", subject: "Interview with Beta Works", body: "Dear Asha, we would like to invite you to an interview for the Data Intern position at Beta Works. Please pick a slot on Calendly." });
    const alert = email({ id: "msg3", threadId: "thread3", subject: "New jobs for you", body: "10 new jobs match your search." });
    const { run, released } = service({ msg1: email(), msg2: beta, msg3: alert }, {
      msg1: extraction(),
      msg2: extraction({ company_name: "Beta Works", role_title: "Data Intern", stage: "interview_scheduled", company_evidence: "at Beta Works", role_evidence: "for the Data Intern position", stage_evidence: "invite you to an interview", personal_evidence: "we would like to invite you" }),
      msg3: { ...extraction(), own_application: false, company_name: null, role_title: null, stage: null },
    });
    const result = await run(["msg1", "msg2", "msg3"]);
    expect(result.suggestions).toEqual([
      expect.objectContaining({ messageId: "msg1", companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "applied", existingApplicationId: null, subject: "Your application to Acme Labs" }),
      expect.objectContaining({ messageId: "msg2", companyName: "Beta Works", stage: "interview_scheduled", existingApplicationId: "existing-app" }),
    ]);
    expect(result.skipped).toEqual([{ messageId: "msg3", reason: "not_own_application" }]);
    expect(released).toEqual(["lease"]);
  });

  it("keeps the other emails when one AI call fails, but reports a failure that hits the whole batch", async () => {
    const two = email({ id: "msg2", threadId: "thread2" });
    const partial = service({ msg1: email(), msg2: two }, { msg1: extraction(), msg2: new Error("provider timeout") });
    expect(await partial.run(["msg1", "msg2"])).toEqual({ suggestions: [expect.objectContaining({ messageId: "msg1" })], skipped: [{ messageId: "msg2", reason: "unavailable" }] });
    const down = service({ msg1: email(), msg2: two }, { msg1: new Error("provider down"), msg2: new Error("provider down") });
    await expect(down.run(["msg1", "msg2"])).rejects.toThrow("provider down");
    expect(down.released).toEqual(["lease"]);
  });

  it("skips unreadable or spam email and malformed AI output, and still releases the mailbox", async () => {
    const { run, released } = service({ msg1: email({ labels: ["SPAM"] }), msg2: email({ id: "msg2", threadId: "thread2" }) }, { msg2: { nonsense: true } });
    expect(await run(["msg1", "msg2"])).toEqual({ suggestions: [], skipped: [{ messageId: "msg1", reason: "unavailable" }, { messageId: "msg2", reason: "not_enough_evidence" }] });
    expect(released).toEqual(["lease"]);
  });
});

describe("adding a suggested application", () => {
  let f: Awaited<ReturnType<typeof placementDatabase>>;
  let store: ReturnType<typeof createGmailSuggestionStore>;
  let tracker: ReturnType<typeof createTrackerStore>;
  beforeAll(async () => { f = await placementDatabase(); store = createGmailSuggestionStore(f.db); tracker = createTrackerStore(f.db); });
  beforeEach(async () => {
    await f.reset(); await f.pg.query("UPDATE users SET gmail_oauth_refresh_token='synthetic' WHERE id=$1", [id.student]);
    await tracker.registerMailbox({ studentId: id.student, emailAddress: "related@example.com", historyId: "10", expiresAt: new Date(Date.now() + 86_400_000) });
    const lease = await tracker.claimMailbox("related@example.com", "20");
    for (const [messageId, threadId] of [["flag1", "t1"], ["flag2", "t2"], ["flag3", "t3"]]) await tracker.apply({ studentId: id.student, leaseId: lease!.leaseId, messageId, threadId, receivedAt: new Date("2026-11-03"), update: null, review: true });
    await tracker.releaseMailbox(id.student, lease!.leaseId);
  });
  afterAll(async () => f?.pg.close());
  const receipt = async (messageId: string) => (await f.pg.query<{ outcome: string; application_id: string | null; notification: string }>("SELECT outcome, application_id, notification FROM agent_runtime.gmail_receipts WHERE student_id=$1 AND message_id=$2", [id.student, messageId])).rows[0];
  const application = async (applicationId: string) => (await f.pg.query<{ stage: string; gmail_thread_id: string | null; title: string; company: string }>("SELECT a.stage, a.gmail_thread_id, j.title, c.name company FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id WHERE a.id=$1", [applicationId])).rows[0];

  it("lists flagged emails for the finder, then tracks a new application at its stage, linked to the email", async () => {
    expect((await createGmailConnectionStore(f.db).status(id.student)).flaggedMessageIds?.sort()).toEqual(["flag1", "flag2", "flag3"]);
    const added = await store.accept(id.student, { messageId: "flag1", companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "interview_scheduled" });
    expect(added.duplicate).toBe(false);
    expect(await application(added.applicationId!)).toEqual({ stage: "interview_scheduled", gmail_thread_id: "t1", title: "Backend Intern", company: "Acme Labs" });
    expect(await receipt("flag1")).toMatchObject({ outcome: "resolved", application_id: added.applicationId, notification: "Added to your applications from this email: Backend Intern at Acme Labs (Interview)." });
    // Adding the same email again changes nothing.
    expect(await store.accept(id.student, { messageId: "flag1", companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "interview_scheduled" })).toEqual({ applicationId: added.applicationId, duplicate: true });
    expect((await createGmailConnectionStore(f.db).status(id.student)).flaggedMessageIds?.sort()).toEqual(["flag2", "flag3"]);
  });

  it("updates a role the student already tracks instead of duplicating it, and never moves it backwards", async () => {
    // The fixture student already has Frontend Developer at Employer at the assessment stage.
    const forward = await store.accept(id.student, { messageId: "flag1", companyName: "employer", roleTitle: "frontend developer", stage: "interview_scheduled" });
    expect(forward.applicationId).toBe(id.application);
    expect((await application(id.application)).stage).toBe("interview_scheduled");
    await store.accept(id.student, { messageId: "flag2", companyName: "Employer", roleTitle: "Frontend Developer", stage: "applied" });
    expect((await application(id.application)).stage).toBe("interview_scheduled");
    expect((await f.pg.query("SELECT count(*)::int n FROM applications WHERE student_id=$1", [id.student])).rows[0]).toEqual({ n: 1 });
    // It keeps its first linked conversation rather than switching to a later one.
    expect((await application(id.application)).gmail_thread_id).toBe("t1");
  });

  it("waits for a running inbox check and refuses another student's email", async () => {
    await f.pg.query("UPDATE agent_runtime.gmail_mailboxes SET lease_until=now() + interval '1 minute' WHERE student_id=$1", [id.student]);
    await expect(store.accept(id.student, { messageId: "flag3", companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "applied" })).rejects.toMatchObject({ code: "GMAIL_BUSY" });
    await f.pg.query("UPDATE agent_runtime.gmail_mailboxes SET lease_until=null WHERE student_id=$1", [id.student]);
    await expect(store.accept(id.saver, { messageId: "flag3", companyName: "Acme Labs", roleTitle: "Backend Intern", stage: "applied" })).rejects.toThrow();
    expect((await receipt("flag3")).outcome).toBe("needs_review");
  });
});
