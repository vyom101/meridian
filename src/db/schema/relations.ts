import { relations } from "drizzle-orm";
import { applications, collegeCompanyOutreach, companies, contactsAndAlumni, jobs, users } from "./tables";

export const usersRelations = relations(users, ({ many }) => ({
  applications: many(applications),
  discoveredCompanies: many(companies),
}));

export const companiesRelations = relations(companies, ({ one, many }) => ({
  discoveredBy: one(users, { fields: [companies.discoveredByUserId], references: [users.id] }),
  contacts: many(contactsAndAlumni),
  jobs: many(jobs),
  outreach: many(collegeCompanyOutreach),
}));

export const contactsRelations = relations(contactsAndAlumni, ({ one, many }) => ({
  company: one(companies, { fields: [contactsAndAlumni.companyId], references: [companies.id] }),
  outreach: many(collegeCompanyOutreach),
}));

export const jobsRelations = relations(jobs, ({ one, many }) => ({
  company: one(companies, { fields: [jobs.companyId], references: [companies.id] }),
  applications: many(applications),
}));

export const applicationsRelations = relations(applications, ({ one }) => ({
  student: one(users, { fields: [applications.studentId], references: [users.id] }),
  job: one(jobs, { fields: [applications.jobId], references: [jobs.id] }),
}));

export const outreachRelations = relations(collegeCompanyOutreach, ({ one }) => ({
  company: one(companies, { fields: [collegeCompanyOutreach.companyId], references: [companies.id] }),
  primaryContact: one(contactsAndAlumni, { fields: [collegeCompanyOutreach.primaryContactId], references: [contactsAndAlumni.id] }),
}));
