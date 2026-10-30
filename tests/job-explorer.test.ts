import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
import { JobExplorer } from "../src/components/workspace/job-explorer";
import { StudentView } from "../src/components/dashboard/student-view";
import { demoSnapshot } from "../src/lib/dashboard/demo";

it("keeps CV tailoring available for an old Jooble card alongside recheck and original-link actions", () => {
  const job = { id: "job", title: "Junior React developer", companyId: "company", companyName: "Published Employer", domain: null,
    location: "Mumbai", workPolicy: null, channel: "direct_off_campus" as const, keywords: ["React"], description: "Build React apps",
    source: "Jooble", applyUrl: "https://in.jooble.org/jdp/1234", lastVerifiedAt: "2026-10-22T17:38:00Z", isOpen: false, needsRecheck: true };
  const html = renderToStaticMarkup(createElement(JobExplorer, { initialJobs: [job], savedJobIds: [], onAsk: () => {} }));
  expect(html).toContain("Junior React developer");
  expect(html).toContain("Needs recheck");
  expect(html).toContain("22 Oct 2026");
  expect(html).toContain("Refresh this search");
  expect(html).toContain("https://in.jooble.org/jdp/1234");
  expect(html).not.toContain("Save role");
  expect(html).toContain("Tailor my CV");
  expect(html).toContain("Tailor your CV using the saved job description");
});

it("does not silently choose a stale-only catalog role as the sidebar CV target", () => {
  const snapshot = demoSnapshot("student");
  snapshot.mode = "live";
  snapshot.applications = [];
  snapshot.jobs = [{ ...snapshot.jobs[0], isOpen: false, needsRecheck: true }];
  const html = renderToStaticMarkup(createElement(StudentView, { snapshot, onAsk: () => {} }));
  expect(html).toContain("Needs recheck");
  expect(html).toContain("Choose a role for your CV");
  const sidebar = html.slice(html.indexOf('aria-label="Resume studio"'));
  expect(sidebar).not.toContain("Tailor my CV");
});
