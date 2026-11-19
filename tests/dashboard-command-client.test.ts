import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

// Exercise the actual component handlers in Node, without a browser or live account.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: <T,>(initial: T | (() => T)) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [hooks.slots[index], (value: T | ((previous: T) => T)) => { hooks.slots[index] = typeof value === "function" ? (value as (previous: T) => T)(hooks.slots[index] as T) : value; }];
  },
  useRef: <T,>(initial: T) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useCallback: <T,>(callback: T) => callback,
  useEffect: () => {},
  useId: () => "command-test",
  useSyncExternalStore: (_subscribe: unknown, _client: unknown, server: () => unknown) => server(),
  useImperativeHandle: (ref: { current: unknown }, create: () => unknown) => { ref.current = create(); },
}));

import { CommandBar, type CommandBarHandle, type CommandBarProps } from "../src/components/dashboard/command-bar";
import { createDashboardCommandHandler, createDashboardCommandService } from "../src/lib/dashboard/command";
import { demoSnapshot } from "../src/lib/dashboard/demo";
import { GithubApiError } from "../src/lib/agents/cv-generator/errors";
import type { DashboardSnapshot } from "../src/lib/dashboard/types";
import { JobExplorer } from "../src/components/workspace/job-explorer";

type Element = ReactElement<{ children?: unknown; [key: string]: unknown }>;
type ForwardRender = { render(props: CommandBarProps, ref: { current: CommandBarHandle | null }): Element };
function commandTree(props: CommandBarProps, ref: { current: CommandBarHandle | null }) {
  hooks.cursor = 0;
  const wrapper = (CommandBar as unknown as ForwardRender).render(props, ref);
  return (wrapper.type as unknown as ForwardRender).render(wrapper.props as CommandBarProps, ref);
}
function find(node: unknown, type: string, label?: string): Element | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, type, label)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return undefined;
  const element = node as Element;
  const children = element.props.children;
  return element.type === type && (!label || children === label || Array.isArray(children) && children.includes(label)) ? element : find(children, type, label);
}

describe("selected-role CV command context", () => {
  beforeEach(() => { hooks.slots = []; hooks.cursor = 0; });

  it.each([false])("binds the Jooble card's Tailor action to its exact saved JD when needsRecheck=%s", async (needsRecheck) => {
    const original = demoSnapshot("student");
    const job = { ...original.jobs[0], source: "Jooble", isOpen: !needsRecheck, needsRecheck };
    const snapshot: DashboardSnapshot = { ...original, mode: "live", applications: [], jobs: [job] };
    const targets: unknown[] = [];
    const handler = createDashboardCommandHandler(createDashboardCommandService({ load: async () => snapshot,
      generateCv: async (studentId, target) => { targets.push({ studentId, target }); return original.applications[0].cv!; },
    }));
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return handler(new Request("https://placement.example/api/dashboard/command", { ...init, headers: { ...init.headers, origin: "https://placement.example" } }));
    });
    try {
      const onResult = vi.fn();
      const ref = { current: null as CommandBarHandle | null };
      commandTree({ role: "student", mode: "live", actorName: "Test student", prompts: [], onResult }, ref);
      const tree = JobExplorer({ initialJobs: [job], savedJobIds: [], onAsk: (text, jobId) => ref.current!.submit(text, jobId) });
      const tailor = find(tree, "button", "Tailor my CV");
      expect(tailor).toBeDefined();
      (tailor!.props.onClick as () => void)();
      await vi.waitFor(() => expect(onResult).toHaveBeenCalledOnce());
      expect(requests).toEqual([{ role: "student", text: "Tailor my CV for " + job.title, jobId: job.id }]);
      expect(targets).toEqual([{ studentId: snapshot.viewer.id, target: { target_role: job.title, job_description: job.description } }]);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([
    ["Solutions Engineer, Europe", "send"],
    ["Product Support Specialist, APAC", "enter"],
  ])("keeps %s attached when retrying with %s after a GitHub error", async (title, action) => {
    const original = demoSnapshot("student");
    const job = { ...original.jobs[0], title, description: "The full saved job description for " + title + "." };
    const snapshot: DashboardSnapshot = { ...original, mode: "live", jobs: [job] };
    const targets: unknown[] = [];
    const service = createDashboardCommandService({ load: async () => snapshot, generateCv: async (_student, target) => {
      targets.push(target);
      if (targets.length === 1) throw new GithubApiError("GITHUB_RATE_LIMITED", "GitHub limit: wait and retry.");
      return { ...original.applications[0].cv!, target_role: title };
    } });
    const requests: unknown[] = [];
    const handler = createDashboardCommandHandler(service);
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return handler(new Request("https://placement.example/api/dashboard/command", { ...init, headers: { ...init.headers, origin: "https://placement.example" } }));
    });
    try {
      const onResult = vi.fn();
      const props: CommandBarProps = { role: "student", mode: "live", actorName: "Test student", prompts: [], onResult };
      const ref = { current: null as CommandBarHandle | null };
      commandTree(props, ref);
      ref.current!.submit("Tailor my CV for " + title, job.id);
      await vi.waitFor(() => expect(hooks.slots).toContain("GitHub limit: wait and retry."));
      const tree = commandTree(props, ref);
      if (action === "send") (find(tree, "form")!.props.onSubmit as (event: unknown) => void)({ preventDefault() {} });
      else (find(tree, "textarea")!.props.onKeyDown as (event: unknown) => void)({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: false }, preventDefault() {} });
      await vi.waitFor(() => expect(requests).toHaveLength(2));
      expect(requests).toEqual([1, 2].map(() => ({ role: "student", text: "Tailor my CV for " + title, jobId: job.id })));
      await vi.waitFor(() => expect(onResult).toHaveBeenCalledOnce());
      expect(targets).toEqual([1, 2].map(() => ({ target_role: title, job_description: job.description })));
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps the conversation as a chat thread and sends earlier requests with a reply", async () => {
    const handler = createDashboardCommandHandler(createDashboardCommandService({ load: async () => demoSnapshot("student") }));
    const requests: Array<{ text: string; history?: string[] }> = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return handler(new Request("https://placement.example/api/dashboard/command", { ...init, headers: { ...init.headers, origin: "https://placement.example" } }));
    });
    try {
      const onResult = vi.fn();
      const props: CommandBarProps = { role: "student", mode: "demo", actorName: "Test student", prompts: ["Show my application stages"], onResult };
      const ref = { current: null as CommandBarHandle | null };
      commandTree(props, ref);
      ref.current!.submit("Show roles in Mumbai");
      await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
      commandTree(props, ref);
      ref.current!.submit("only hybrid");
      await vi.waitFor(() => expect(onResult).toHaveBeenCalledTimes(2));
      expect(requests[1]).toMatchObject({ text: "only hybrid", history: ["Show roles in Mumbai"] });
      const tree = commandTree(props, ref);
      const turns: Element[] = [];
      (function collect(node: unknown) {
        if (Array.isArray(node)) { node.forEach(collect); return; }
        if (!node || typeof node !== "object" || !("props" in node)) return;
        const element = node as Element;
        if (element.props.className === "assistant-turn") turns.push(element);
        collect(element.props.children);
      })(tree);
      expect(turns).toHaveLength(2);
      expect(JSON.stringify(turns.map((turn) => find(turn, "p")?.props.children))).toContain("only hybrid");
      // Suggestions give way to the conversation once it has started.
      expect(find(tree, "button", "Show my application stages")).toBeUndefined();
      (find(tree, "button", "New chat")!.props.onClick as () => void)();
      expect(find(commandTree(props, ref), "li")).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });
});
