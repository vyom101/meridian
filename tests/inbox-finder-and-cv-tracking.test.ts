import { expect, it, vi } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { InboxApplicationFinder } = await import("../src/components/workspace/inbox-application-finder");
const { TrackWithCv } = await import("../src/components/workspace/application-controls");

it("offers to find applications in flagged emails and says what is sent to AI", () => {
  const html = renderToStaticMarkup(h(InboxApplicationFinder, { flaggedIds: ["a", "b", "c", "d"], onAdded() {} }));
  expect(html).toContain("Find applications in your inbox");
  expect(html).toContain("Find applications in 4 flagged emails");
  expect(html).toContain("sender, subject and text");
  expect(html).toContain("nothing is added until you choose");
});

it("asks after a generated CV whether the student applied with it", () => {
  const resume = { target_role: "Backend Intern" } as never;
  const html = renderToStaticMarkup(h(TrackWithCv, { jobId: "00000000-0000-4000-8000-000000000001", resume }));
  expect(html).toContain("Applied with this CV?");
  expect(html).toContain("I applied with this CV");
  expect(html).toContain("Save for later");
});
