import { expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { HiringDecision } = await import("../src/components/dashboard/hiring-decision");

// Test-only fixture: a fictional applicant.
const application = { id: "a1", studentId: "s1", studentName: "Asha", collegeName: "Example College", jobId: "j1", jobTitle: "Backend Intern", companyId: "c1", companyName: "Acme", channel: "direct_off_campus" as const, appliedVia: "direct_portal", stage: "applied" as const, location: null, workPolicy: null, updatedAt: null, reason: null, cv: null };

it("gives a live recruiter the four next steps and a note, with the current stage marked", () => {
  const html = renderToStaticMarkup(h(HiringDecision, { application: { ...application, stage: "interview_scheduled" }, mode: "live" }));
  for (const label of ["Send assessment", "Invite to interview", "Make an offer", "Not selected", "Note for the candidate"]) expect(html).toContain(label);
  expect(html).toMatch(/aria-pressed="true"[^>]*>Invite to interview/);
});

it("shows only the application in the fictional preview", () => {
  const html = renderToStaticMarkup(h(HiringDecision, { application, mode: "demo" }));
  expect(html).toContain("Backend Intern");
  expect(html).not.toContain("Make an offer");
});
