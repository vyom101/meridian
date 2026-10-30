import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const context = vi.hoisted(() => ({ redirect: vi.fn((path: string): never => { throw new Error("REDIRECT:" + path); }) }));
vi.mock("../src/lib/auth/server", () => ({ authConfiguration: () => ({ ready: true, missing: [] }), readCurrentAccount: async () => ({ role: "student", profileComplete: true }) }));
vi.mock("next/navigation", () => ({ redirect: context.redirect }));
import SignInPage from "../src/app/signin/page";

describe("invitation entry for an existing student", () => {
  it("offers account verification instead of skipping a valid invitation", async () => {
    const invite = "a".repeat(43);
    const page = await SignInPage({ searchParams: Promise.resolve({ invite }) });
    expect(renderToStaticMarkup(page)).toContain("/api/auth/google?invite=" + invite);
  });
  it("opens the assigned dashboard when no invitation is being accepted", async () => {
    await expect(SignInPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/dashboard/student");
  });
});
