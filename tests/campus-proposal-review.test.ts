import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useState: (initial: unknown) => [initial, vi.fn()], useRef: (initial: unknown) => ({ current: initial }) }));
const send = vi.hoisted(() => vi.fn(async () => ({ saved: true })));
vi.mock("../src/components/workspace/application-controls", () => ({ workspaceRequest: send }));
import { CampusProposalReview } from "../src/components/campus/proposal-review";

type Element = ReactElement<{ children?: unknown; [key: string]: unknown }>;
function find(node: unknown, type: string, label: string): Element | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, type, label)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return undefined;
  const element = node as Element;
  return element.type === type && element.props.children === label ? element : find(element.props.children, type, label);
}

describe("campus review card", () => {
  it("shows all proposed details and submits only after confirmation", async () => {
    const applied = vi.fn(), dismissed = vi.fn();
    const tree = CampusProposalReview({ proposal: { title: "Update Acme · College", token: "signed", fields: [{ label: "Shared notes", before: "Previous note", after: "Previous note\nNew note" }] }, onApplied: applied, onDismiss: dismissed });
    expect(JSON.stringify(tree)).toContain("Previous note\\nNew note");
    expect(send).not.toHaveBeenCalled();
    const button = find(tree, "button", "Confirm change");
    expect(button).toBeDefined();
    await (button!.props.onClick as () => Promise<void>)();
    expect(send).toHaveBeenCalledWith("/api/campus/proposals", "POST", { token: "signed" });
    expect(applied).toHaveBeenCalledOnce();
  });
});
