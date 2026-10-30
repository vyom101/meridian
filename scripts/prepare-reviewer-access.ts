import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { openDatabase } from "../src/db/connection";
import { companies, scoutEvidence } from "../src/db/schema";
import { readAuthConfig } from "../src/lib/auth/config";
import { createAccountStore } from "../src/lib/auth/store";
import { validateDiscoveryBatch } from "../src/lib/agents/scout/evidence";
import { discoveryBatchSchema, sourceDocumentSchema } from "../src/lib/agents/scout/schemas";

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) { raw += chunk.toString(); if (raw.length > 100_000) throw new Error("Input is too large."); }
  const input = z.strictObject({ tpoEmail: z.email(), collegeName: z.string().trim().min(1).max(180), collegeDomain: z.string().min(3).max(253), companyEmail: z.email(), batch: discoveryBatchSchema, sources: z.array(sourceDocumentSchema).min(1).max(5) }).parse(JSON.parse(raw));
  const batch = validateDiscoveryBatch(input.batch, input.sources);
  if (batch.companies.length !== 1 || batch.contacts.length) throw new Error("Prepare one publicly sourced company without inventing a contact's title.");
  const company = batch.companies[0];
  if (input.tpoEmail.split("@")[1] !== input.collegeDomain || input.companyEmail.split("@")[1] !== company.domain) throw new Error("Reviewer email domains must match their selected organizations.");
  const config = readAuthConfig();
  const connection = process.env.DATABASE_URL ?? "";
  if (!new URL(connection).hostname.endsWith(".neon.tech") || !config.appUrl.startsWith("https:")) throw new Error("Use the selected hosted demo environment.");
  const { db, pool } = openDatabase(connection);
  try {
    const result = await db.transaction(async (tx) => {
      const [saved] = await tx.insert(companies).values({ id: randomUUID(), name: company.name, domain: company.domain, hqLocation: company.hq_location, headcountRange: company.headcount_range, workPolicy: company.work_policy, industryTags: company.industry_tags }).onConflictDoUpdate({ target: companies.domain, set: { lastEnrichedAt: new Date() } }).returning();
      for (const evidence of company.evidence) {
        const fingerprint = createHash("sha256").update(JSON.stringify({ companyId: saved.id, contactId: null, ...evidence })).digest("hex");
        await tx.insert(scoutEvidence).values({ companyId: saved.id, contactId: null, sourceUrl: evidence.source_url, quote: evidence.quote, fingerprint }).onConflictDoUpdate({ target: scoutEvidence.fingerprint, set: { lastVerifiedAt: new Date() } });
      }
      const accounts = createAccountStore(tx);
      const tpo = await accounts.createInvitation({ email: input.tpoEmail, role: "tpo", collegeName: input.collegeName, expiresInHours: 168 });
      const representative = await accounts.createInvitation({ email: input.companyEmail, role: "company", collegeName: "Company representative", companyId: saved.id, expiresInHours: 168 });
      return { companyId: saved.id, companyName: saved.name, tpo, representative };
    });
    const link = (token: string) => `${config.appUrl}/signin?invite=${encodeURIComponent(token)}`;
    mkdirSync("tmp", { recursive: true });
    writeFileSync("tmp/reviewer-access.private.md", `# Private reviewer access — not sent\n\nThese links were prepared at the user's request. Ask the user before any delivery. They are email-bound, one-use and expire after seven days.\n\n## Placement officer\n\nEmail: ${input.tpoEmail}\nCollege: ${input.collegeName}\nExpires: ${result.tpo.expiresAt.toISOString()}\n\n${link(result.tpo.token)}\n\n## Company representative\n\nEmail: ${input.companyEmail}\nCompany: ${result.companyName}\nCompany ID: ${result.companyId}\nExpires: ${result.representative.expiresAt.toISOString()}\n\n${link(result.representative.token)}\n\nCompany identity was verified from its official website. No contact title, employee count, hiring relationship, campus drive, login acceptance or student interview has been invented. The 'Company representative' college field is a non-college role label, not a claimed educational affiliation.\n`, { mode: 0o600 });
    console.log("Prepared two private, email-bound access links and the sourced company record. No messages were sent.");
  } finally { await pool.end(); }
}
main().catch(() => { console.error("Access preparation failed; no private invitation links or credentials are printed. Check input evidence and the hosted environment."); process.exitCode = 1; });
