import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
import { JobExplorer } from "../src/components/workspace/job-explorer";
import { StudentView } from "../src/components/dashboard/student-view";
import { demoSnapshot } from "../src/lib/dashboard/demo";

const card = (id: string, patch: Record<string, unknown> = {}) => ({ id, title: `Role ${id}`, companyId: "company", companyName: "Published Employer", domain: null,
  location: "Mumbai", workPolicy: null, channel: "direct_off_campus" as const, keywords: ["React"], description: "Build React apps",
  source: "Ashby", applyUrl: `https://jobs.example.com/${id}`, lastVerifiedAt: "2026-11-18T05:00:00Z", isOpen: true, ...patch });

it("hides listings that could not be re-verified as open and says how many", () => {
  const html = renderToStaticMarkup(createElement(JobExplorer, { initialJobs: [card("open"), card("old", { source: "Jooble", isOpen: false, needsRecheck: true })], savedJobIds: [], onAsk: () => {} }));
  expect(html).toContain("Role open");
  expect(html).not.toContain("Role old");
  expect(html).toContain("1 older listing hidden until rechecked.");
  expect(html).toContain("checked 18 Nov");
});

it("shows six openings at a time with a control for the rest", () => {
  const html = renderToStaticMarkup(createElement(JobExplorer, { initialJobs: Array.from({ length: 10 }, (_, index) => card(String(index))), savedJobIds: [], onAsk: () => {} }));
  expect(html.match(/<article/g)).toHaveLength(6);
  expect(html).toContain("Show 4 more");
  expect(html).toContain("6 of 10 shown");
});

it("does not silently choose a stale-only catalog role as the sidebar CV target", () => {
  const snapshot = demoSnapshot("student");
  snapshot.mode = "live";
  snapshot.applications = [];
  snapshot.jobs = [{ ...snapshot.jobs[0], isOpen: false, needsRecheck: true }];
  const html = renderToStaticMarkup(createElement(StudentView, { snapshot, onAsk: () => {} }));
  expect(html).not.toContain(snapshot.jobs[0].title + "</h3>");
  expect(html).toContain("Choose a role for your CV");
  const sidebar = html.slice(html.indexOf('aria-label="Resume studio"'));
  expect(sidebar).not.toContain("Tailor my CV");
});
