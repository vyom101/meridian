import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../src/lib/auth/server", () => ({ requireWorkspaceSession: async () => ({ userId: "9b7a91ce-0163-459a-bd05-eaee39abf633", role: "student" }) }));
vi.mock("../src/db/client", () => ({ getDb: () => { throw new Error("Database must not be touched for a mismatched identity"); } }));

import { refreshJobsForAccount } from "../src/lib/jobs/server";

describe("trusted agent job-discovery entry point", () => {
  it("rejects a forged actor before loading the job database", async () => {
    await expect(refreshJobsForAccount("5af9d403-a086-45a4-9f25-2fda6672a7e9", { query: "Python" })).rejects.toMatchObject({ status: 403 });
  });
});
