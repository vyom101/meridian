import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceAccount } from "../auth/types";
import { isAdminEmail, type InvitationAdminStore } from "./invitations";

type Dependencies = {
  readAccount(): Promise<WorkspaceAccount | null>;
  store(): InvitationAdminStore;
  appUrl(): string;
  env?: Record<string, string | undefined>;
};
const noStore = { "Cache-Control": "private, no-store" };
const createSchema = z.strictObject({
  email: z.string(), role: z.enum(["tpo", "company"]), collegeName: z.string(),
  companyId: z.uuid().optional(), expiresInHours: z.number().int().min(1).max(168).default(72),
});

/** Admin-only invitation routes. The link is shown once and never stored in readable form. */
export function createAdminInvitationHandlers(dependencies: Dependencies) {
  async function requireAdmin() {
    const account = await dependencies.readAccount();
    if (!account) throw new DashboardError("ACCOUNT_REQUIRED", "Sign in to manage invitations.", 401);
    if (!isAdminEmail(account.email, dependencies.env)) throw new DashboardError("ADMIN_REQUIRED", "Only administrators can manage invitations.", 403);
    return account;
  }
  function assertFromApp(request: Request) {
    if (request.headers.get("origin") !== dependencies.appUrl() || request.headers.get("sec-fetch-site") === "cross-site") throw new DashboardError("AUTH_ORIGIN", "Use this app to manage invitations.", 403);
  }
  return {
    async GET(request: Request) {
      try {
        await requireAdmin();
        const company = new URL(request.url).searchParams.get("company");
        if (company !== null) return Response.json({ companies: await dependencies.store().searchCompanies(company) }, { headers: noStore });
        return Response.json({ invitations: await dependencies.store().list() }, { headers: noStore });
      } catch (error) { return workspaceErrorResponse(error); }
    },
    async POST(request: Request) {
      try {
        assertFromApp(request);
        await requireAdmin();
        const input = createSchema.parse(await request.json());
        if (input.role === "company" && !input.companyId) throw new DashboardError("INVITATION_COMPANY", "Choose the company this person will represent.", 400);
        const { token, expiresAt } = await dependencies.store().create(input.role === "tpo" ? { ...input, companyId: undefined } : input);
        const link = new URL("/signin", dependencies.appUrl());
        link.searchParams.set("invite", token);
        return Response.json({ link: link.toString(), expiresAt: expiresAt.toISOString() }, { status: 201, headers: noStore });
      } catch (error) { return workspaceErrorResponse(error); }
    },
    async DELETE(request: Request) {
      try {
        assertFromApp(request);
        await requireAdmin();
        const cancelled = await dependencies.store().cancel(new URL(request.url).searchParams.get("id") ?? "");
        if (!cancelled) throw new DashboardError("INVITATION_NOT_PENDING", "That invitation was already used or has expired.", 409);
        return Response.json({ cancelled: true }, { headers: noStore });
      } catch (error) { return workspaceErrorResponse(error); }
    },
  };
}
