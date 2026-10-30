import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { demoApplications, demoCompanies, demoContacts, demoJobs, demoOutreach, demoUsers } from "./fixtures";

export type SeedDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

function resolved(ids: Map<string, string>, fixtureId: string) {
  const databaseId = ids.get(fixtureId);
  if (!databaseId) throw new Error(`Unable to resolve demo fixture ${fixtureId}.`);
  return databaseId;
}

/** Insert fictional demo data atomically. Existing rows are never overwritten. */
export async function seedDatabase(db: SeedDatabase) {
  return db.transaction(async (tx) => {
    const userIds = new Map<string, string>();
    const companyIds = new Map<string, string>();
    const contactIds = new Map<string, string>();

    for (const fixture of demoUsers) {
      await tx.insert(schema.users).values(fixture).onConflictDoNothing();
      const [byId] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, fixture.id));
      const row = byId ?? (await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, fixture.email)))[0];
      if (!row) throw new Error("Unable to resolve a seeded user.");
      userIds.set(fixture.id, row.id);
    }

    for (const fixture of demoCompanies) {
      await tx.insert(schema.companies).values({
        ...fixture,
        discoveredByUserId: resolved(userIds, fixture.discoveredByUserId),
      }).onConflictDoNothing();
      const [byId] = await tx.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.id, fixture.id));
      const row = byId ?? (await tx.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.domain, fixture.domain)))[0];
      if (!row) throw new Error("Unable to resolve a seeded company.");
      companyIds.set(fixture.id, row.id);
    }

    for (const fixture of demoContacts) {
      await tx.insert(schema.contactsAndAlumni).values({
        ...fixture,
        companyId: resolved(companyIds, fixture.companyId),
      }).onConflictDoNothing();
      const [byId] = await tx.select({ id: schema.contactsAndAlumni.id }).from(schema.contactsAndAlumni).where(eq(schema.contactsAndAlumni.id, fixture.id));
      const row = byId ?? (await tx.select({ id: schema.contactsAndAlumni.id }).from(schema.contactsAndAlumni).where(eq(schema.contactsAndAlumni.linkedinUrl, fixture.linkedinUrl)))[0];
      if (!row) throw new Error("Unable to resolve a seeded contact.");
      contactIds.set(fixture.id, row.id);
    }

    for (const fixture of demoJobs) {
      await tx.insert(schema.jobs).values({
        ...fixture,
        companyId: resolved(companyIds, fixture.companyId),
      }).onConflictDoNothing({ target: schema.jobs.id });
    }

    for (const fixture of demoApplications) {
      await tx.insert(schema.applications).values({
        ...fixture,
        studentId: resolved(userIds, fixture.studentId),
      }).onConflictDoNothing({ target: schema.applications.id });
    }

    for (const fixture of demoOutreach) {
      await tx.insert(schema.collegeCompanyOutreach).values({
        ...fixture,
        companyId: resolved(companyIds, fixture.companyId),
        primaryContactId: resolved(contactIds, fixture.primaryContactId),
      }).onConflictDoNothing({ target: schema.collegeCompanyOutreach.id });
    }

    return {
      users: userIds.size,
      companies: companyIds.size,
      contacts: contactIds.size,
      jobs: demoJobs.length,
      applications: demoApplications.length,
      outreach: demoOutreach.length,
    };
  });
}
