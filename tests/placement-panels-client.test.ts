import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useId: () => "panel",
  useState(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next; }];
  },
  useEffect(effect: () => (() => void) | void, dependencies: unknown[]) {
    const index = hooks.cursor++, prior = hooks.values[index] as unknown[] | undefined;
    if (!prior || dependencies.some((value, i) => !Object.is(value, prior[i]))) {
      hooks.values[index] = dependencies;
      hooks.effects.push(() => { hooks.cleanups[index]?.(); const cleanup = effect(); hooks.cleanups[index] = cleanup ?? (() => {}); });
    }
  },
}));
import { CandidateMatchingPanel } from "../src/components/candidate-matching/panel";
import { PlacementIntelligencePanel } from "../src/components/placement-intelligence/panel";
import { TpoView } from "../src/components/dashboard/tpo-view";
import { CompanyView } from "../src/components/dashboard/company-view";
import { demoSnapshot } from "../src/lib/dashboard/demo";

type Element = ReactElement<{ children?: unknown; [key: string]: unknown }>;
function find(node: unknown, type: unknown): Element | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, type)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return undefined;
  const element = node as Element;
  return element.type === type ? element : find(element.props.children, type) ?? find(element.props.action, type);
}
function render(component: () => ReactElement) {
  hooks.cursor = 0;
  const tree = component();
  hooks.effects.splice(0).forEach((effect) => effect());
  return tree;
}
const request = vi.fn();
const job = demoSnapshot("tpo").jobs[0];
const matching = { jobId: job.id, jobTitle: job.title, model: "test", generatedAt: "2026-10-27T00:00:00.000Z",
  candidates: [{ id: "12000000-0000-4000-8000-000000000001", fullName: "Previously Authorized Candidate", collegeName: "College", cgpa: 8, similarity: 0.7, matchedSkills: [], missingSkills: [], projects: [], eligibilityNotes: [], inputLimited: false }],
  coverage: { total: 2, scanned: 2, eligible: 2, ranked: 1, pending: 1, prepared: 1, partial: true, jobInputLimited: false } };
const insights = { role: "tpo", generatedAt: "2026-10-27T00:00:00.000Z", windowDays: 90,
  summary: { students: 1, applications: 7, submitted: 7, stale: 0, stages: { saved: 0, applied: 7, oa_received: 0, interview_scheduled: 0, offer_received: 0, rejected: 0, not_set: 0 } },
  assessments: [], insights: [{ id: "lead", category: "outreach", title: "Previous Workspace Lead", detail: "Saved lead", href: "https://example.com/lead", sources: [] }],
  coverage: { applicationsScanned: 7, totalApplications: 7, historyApplications: 0, limited: false } };
const submit = (tree: unknown) => (find(tree, "form")!.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });

beforeEach(() => {
  hooks.cleanups.forEach((cleanup) => cleanup?.()); hooks.values = []; hooks.cleanups = []; hooks.effects = []; hooks.cursor = 0;
  request.mockReset(); vi.stubGlobal("fetch", request);
});

describe("placement panel refresh boundaries", () => {
  it.each(["tpo", "company"] as const)("hides %s matches after an authorized snapshot changes, retaining filters", async (role) => {
    let refreshKey = "before";
    const panel = () => CandidateMatchingPanel({ jobs: [job], role, onAsk: vi.fn(), refreshKey });
    let tree = render(panel);
    (find(tree, "select")!.props.onChange as (event: unknown) => void)({ target: { value: job.id } });
    tree = render(panel); request.mockResolvedValueOnce(Response.json(matching)); await submit(tree);
    expect(renderToStaticMarkup(render(panel))).toContain("Previously Authorized Candidate");
    refreshKey = "after-consent-or-submission-change";
    tree = render(panel);
    expect(renderToStaticMarkup(tree)).not.toContain("Previously Authorized Candidate");
    expect(renderToStaticMarkup(tree)).not.toContain("Prepare next batch");
    expect(find(tree, "select")!.props.value).toBe(job.id);
  });
  it("does not resurrect an old in-flight candidate response after a snapshot refresh", async () => {
    let refreshKey = "before", resolve!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }));
    const panel = () => CandidateMatchingPanel({ jobs: [job], role: "tpo", onAsk: vi.fn(), refreshKey });
    let tree = render(panel);
    (find(tree, "select")!.props.onChange as (event: unknown) => void)({ target: { value: job.id } });
    tree = render(panel); const pending = submit(tree);
    refreshKey = "new-campus-criteria"; render(panel);
    resolve(Response.json(matching)); await pending;
    expect(renderToStaticMarkup(render(panel))).not.toContain("Previously Authorized Candidate");
  });
  it("clears old insights when refreshing fails authorization", async () => {
    request.mockResolvedValueOnce(Response.json(insights));
    const panel = () => PlacementIntelligencePanel({ role: "tpo", refreshKey: "workspace" });
    render(panel);
    await vi.waitFor(() => expect(renderToStaticMarkup(render(panel))).toContain("Previous Workspace Lead"));
    request.mockResolvedValueOnce(Response.json({ error: { message: "Workspace access changed." } }, { status: 403 }));
    (find(render(panel), "button")!.props.onClick as () => void)();
    expect(renderToStaticMarkup(render(panel))).not.toContain("Previous Workspace Lead");
    await vi.waitFor(() => expect(renderToStaticMarkup(render(panel))).toContain("Workspace access changed."));
    expect(renderToStaticMarkup(render(panel))).not.toContain("7 submitted applications");
  });
  it("ignores old insights responses after the workspace refreshes", async () => {
    let refreshKey = "before", resolve!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }));
    const panel = () => PlacementIntelligencePanel({ role: "tpo", refreshKey }); render(panel);
    refreshKey = "after"; request.mockResolvedValueOnce(Response.json({ ...insights, insights: [] })); render(panel);
    resolve(Response.json(insights));
    await vi.waitFor(() => expect(renderToStaticMarkup(render(panel))).toContain("7 submitted applications"));
    expect(renderToStaticMarkup(render(panel))).not.toContain("Previous Workspace Lead");
  });
  it.each(["tpo", "company"] as const)("passes every new server revision to both %s panels even if visible records are unchanged", (role) => {
    const snapshot = { ...demoSnapshot(role), mode: "live" as const, revision: "new-server-read" };
    const tree = role === "tpo" ? TpoView({ snapshot, onAsk: vi.fn() }) : CompanyView({ snapshot, onAsk: vi.fn() });
    expect(find(tree, CandidateMatchingPanel)!.props.refreshKey).toBe("new-server-read");
    expect(find(tree, PlacementIntelligencePanel)!.props.refreshKey).toBe("new-server-read");
  });
});
