import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { assertSameOrigin, readAuthConfig, type AuthConfig } from "../auth/config";
import { verifyGoogleIdToken } from "../auth/google";
import { requireWorkspaceSession } from "../auth/server";
import type { WorkspaceAccount } from "../auth/types";
import { DashboardError } from "../dashboard/read-model";
import { DASHBOARD_SESSION_COOKIE } from "../dashboard/session";
import { TrackerError } from "../agents/tracker/errors";
import type { GmailConnectionService } from "./connection";
import { beginGmailConsent, exchangeGmailCode, GMAIL_ATTEMPT_COOKIE, readGmailAttempt } from "./oauth";
import { acceptGmailSuggestion, gmailConnectionService, reviewFlaggedGmail, resolveGmailReview, suggestGmailApplications } from "./server";
import { acceptSuggestionSchema } from "./suggest-store";
import { isGmailProgress } from "./readiness";
import { boundedJson } from "./http";
import { reviewRequestSchema } from "./review-contracts";
import { gmailResolutionSchema } from "./resolution-contracts";

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const cookieOptions = (config?: AuthConfig) => ({ httpOnly: true, sameSite: "lax" as const, secure: config ? new URL(config.appUrl).protocol === "https:" : true, path: "/api/auth" });
function errorResponse(error: unknown) {
  if (error instanceof DashboardError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers: noStore });
  if (error instanceof TrackerError) {
    const status = error.code === "GMAIL_FORBIDDEN" ? 403 : error.code === "GMAIL_REVIEW_NOT_FOUND" ? 404 : error.code === "GMAIL_REVIEW_WAIT" ? 429 : ["INVALID_PAYLOAD","BODY_TOO_LARGE","GMAIL_REVIEW_INPUT"].includes(error.code) ? 400 : error.code === "GMAIL_NOT_CONNECTED" ? 409 : ["GMAIL_BUSY", "GMAIL_BATCH_PENDING", "GMAIL_HISTORY_PENDING"].includes(error.code) ? 409 : error.code === "GMAIL_CONFIGURATION" ? 503 : 502;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status, headers: noStore });
  }
  return NextResponse.json({ error: { code: "GMAIL_UNAVAILABLE", message: "Gmail could not be checked. Retry shortly or reconnect your inbox." } }, { status: 503, headers: noStore });
}

export function createGmailHandlers(deps: { config?: () => AuthConfig; requireSession?: () => Promise<WorkspaceAccount>; service?: () => GmailConnectionService; exchangeCode?: typeof exchangeGmailCode; verifyIdentity?: typeof verifyGoogleIdToken; reviewer?: typeof reviewFlaggedGmail; suggester?: typeof suggestGmailApplications; accepter?: typeof acceptGmailSuggestion;resolver?:typeof resolveGmailReview } = {}) {
  const config = deps.config ?? readAuthConfig;
  const service = deps.service ?? gmailConnectionService;
  const exchangeCode = deps.exchangeCode ?? exchangeGmailCode;
  const verifyIdentity = deps.verifyIdentity ?? verifyGoogleIdToken;
  async function student() {
    const account = await (deps.requireSession ?? requireWorkspaceSession)();
    if (account.role !== "student") throw new TrackerError("GMAIL_FORBIDDEN", "Only students can connect an application inbox.");
    return account;
  }
  async function run(request: Request | null, operation: (account: WorkspaceAccount) => Promise<unknown>) {
    try {
      if (request) { assertSameOrigin(request, config()); if (request.headers.get("sec-fetch-site") === "cross-site") throw new DashboardError("AUTH_ORIGIN", "Use this app to change Gmail settings.", 403); }
      const account = await student();
      return NextResponse.json(await operation(account), { headers: noStore });
    } catch (error) { return errorResponse(error); }
  }
  return {
    status: () => run(null, (account) => service().status(account.userId)),
    review: (request:Request)=>run(request,async(account)=>{
      const parsed=reviewRequestSchema.safeParse(await boundedJson(request,2048));
      if(!parsed.success)throw new TrackerError("GMAIL_REVIEW_INPUT","Choose up to three flagged emails and agree to AI review.");
      return (deps.reviewer??reviewFlaggedGmail)(account.userId,parsed.data.messageIds);
    }),
    suggest:(request:Request)=>run(request,async(account)=>{
      const parsed=reviewRequestSchema.safeParse(await boundedJson(request,2048));
      if(!parsed.success)throw new TrackerError("GMAIL_REVIEW_INPUT","Choose up to three flagged emails and agree to AI review.");
      return (deps.suggester??suggestGmailApplications)(account.userId,parsed.data.messageIds);
    }),
    accept:(request:Request)=>run(request,async(account)=>{
      const parsed=acceptSuggestionSchema.safeParse(await boundedJson(request,2048));
      if(!parsed.success)throw new TrackerError("GMAIL_REVIEW_INPUT","Check the company, role and stage, then add it again.");
      return (deps.accepter??acceptGmailSuggestion)(account.userId,parsed.data);
    }),
    resolve:(request:Request)=>run(request,async(account)=>{
      const parsed=gmailResolutionSchema.safeParse(await boundedJson(request,4096));
      if(!parsed.success)throw new TrackerError("GMAIL_REVIEW_INPUT","Choose how to resolve this email and confirm your review.");
      return (deps.resolver??resolveGmailReview)(account.userId,parsed.data);
    }),
    sync: (request: Request) => run(request, async (account) => {
      const connection=service();
      try { return await connection.poll(account.userId); }
      catch(error) {
        if(!(error instanceof TrackerError)||!isGmailProgress(error.code))throw error;
        // Dashboard progress returns fresh receipts even when the batch is not
        // finished. Scheduler/push retry and cursor semantics remain unchanged.
        return {...await connection.status(account.userId),syncPending:true,throttled:false};
      }
    }),
    disconnect: (request: Request) => run(request, async (account) => { await service().disconnect(account.userId); return service().status(account.userId); }),
    async connect(request: Request) {
      try {
        const configuration = config();
        assertSameOrigin(request, configuration);
        if (request.headers.get("sec-fetch-site") === "cross-site") throw new DashboardError("AUTH_ORIGIN", "Use this app to connect Gmail.", 403);
        const account = await student();
        const sessionToken = new NextRequest(request).cookies.get(DASHBOARD_SESSION_COOKIE)?.value ?? "";
        if (!sessionToken) throw new TrackerError("GMAIL_OAUTH_STATE", "Sign in before connecting Gmail.");
        const connectionVersion = await service().prepareConsent(account.userId);
        const attempt = await beginGmailConsent(configuration, { studentId: account.userId, email: account.email, sessionToken, connectionVersion });
        const response = new NextResponse(null, { status: 303, headers: { ...noStore, location: attempt.url } });
        response.cookies.set(GMAIL_ATTEMPT_COOKIE, attempt.cookie, { ...cookieOptions(configuration), maxAge: 600 });
        return response;
      } catch (error) { return errorResponse(error); }
    },
    async callback(request: Request) {
      let configuration: AuthConfig | undefined;
      let result = "unavailable";
      try {
        configuration = config();
        const url = new URL(request.url);
        const states = url.searchParams.getAll("state"), codes = url.searchParams.getAll("code");
        if (states.length !== 1 || codes.length !== 1 || url.searchParams.has("error")) throw new TrackerError("GMAIL_OAUTH_STATE", "Start the Gmail connection again.");
        const cookies = new NextRequest(request).cookies;
        const attempt = await readGmailAttempt(cookies.get(GMAIL_ATTEMPT_COOKIE)?.value, states[0], cookies.get(DASHBOARD_SESSION_COOKIE)?.value ?? "", configuration);
        const account = await student();
        if (account.userId !== attempt.studentId) throw new TrackerError("GMAIL_ACCOUNT_CHANGED", "Your signed-in account changed.");
        const grant = await exchangeCode(codes[0], attempt.verifier, configuration);
        const identity = await verifyIdentity(grant.idToken, attempt.nonce, configuration);
        await service().connect(account, { email: identity.email, refreshToken: grant.refreshToken, connectionVersion: attempt.connectionVersion });
        result = "connected";
      } catch (error) {
        result = error instanceof TrackerError ? ({ GMAIL_ACCOUNT_CHANGED: "account_changed", GMAIL_OAUTH_STATE: "expired", GMAIL_CONSENT_INCOMPLETE: "consent_required", GMAIL_RESYNC_REQUIRED: "resync_required", GMAIL_API_DISABLED: "api_disabled", GMAIL_SCOPE_REQUIRED: "consent_required", GMAIL_AUTH_EXPIRED: "access_expired", GMAIL_RATE_LIMITED: "rate_limited", GMAIL_OAUTH_UNAVAILABLE: "oauth_unavailable" }[error.code] ?? "unavailable") : "unavailable";
      }
      const response = new NextResponse(null, { status: 303, headers: { ...noStore, location: `${configuration?.appUrl ?? ""}/dashboard/student?gmail=${result}#inbox-connection` } });
      response.cookies.set(GMAIL_ATTEMPT_COOKIE, "", { ...cookieOptions(configuration), maxAge: 0 });
      return response;
    },
  };
}
