import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "../../db/client";
import { DashboardError } from "../dashboard/read-model";
import { DASHBOARD_SESSION_COOKIE, DASHBOARD_SESSION_MAX_AGE_SECONDS, signDashboardSession, verifyDashboardSession } from "../dashboard/session";
import { assertSameOrigin, readAuthConfig, type AuthConfig } from "./config";
import { beginGoogleSignIn, exchangeGoogleCode, GOOGLE_ATTEMPT_COOKIE, GOOGLE_ATTEMPT_MAX_AGE, readGoogleAttempt, verifyGoogleIdToken } from "./google";
import { createAccountStore } from "./store";

type Dependencies = {
  config?: () => AuthConfig;
  store?: () => ReturnType<typeof createAccountStore>;
  exchangeCode?: typeof exchangeGoogleCode;
  verifyIdentity?: typeof verifyGoogleIdToken;
};

function cookieOptions(config?: AuthConfig) {
  return { httpOnly: true, sameSite: "lax" as const, secure: config ? new URL(config.appUrl).protocol === "https:" : true };
}

function redirect(path: string, config?: AuthConfig): NextResponse {
  return new NextResponse(null, { status: 303, headers: { location: config ? `${config.appUrl}${path}` : path, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

const errorCodes: Record<string, string> = {
  AUTH_CONFIGURATION: "setup_required", OAUTH_STATE: "oauth_state", GOOGLE_IDENTITY: "google_identity", GOOGLE_UNAVAILABLE: "google_unavailable", INVITATION_INVALID: "invitation_invalid", ACCOUNT_LINK_REQUIRED: "account_link_required", ACCOUNT_DISABLED: "account_disabled", ACCOUNT_ACCESS: "account_access",
};

function failedSignIn(error: unknown, config?: AuthConfig) {
  const code = error instanceof DashboardError ? errorCodes[error.code] ?? "signin_unavailable" : "signin_unavailable";
  const response = redirect(`/signin?error=${code}`, config);
  response.cookies.set(GOOGLE_ATTEMPT_COOKIE, "", { ...cookieOptions(config), path: "/api/auth", maxAge: 0 });
  return response;
}

export function createAuthHandlers(dependencies: Dependencies = {}) {
  const configuration = dependencies.config ?? readAuthConfig;
  const store = dependencies.store ?? (() => createAccountStore(getDb()));
  const exchangeCode = dependencies.exchangeCode ?? exchangeGoogleCode;
  const verifyIdentity = dependencies.verifyIdentity ?? verifyGoogleIdToken;
  return {
    async google(request: Request): Promise<Response> {
      let config: AuthConfig | undefined;
      try {
        config = configuration();
        const url = new URL(request.url);
        const invites = url.searchParams.getAll("invite");
        if (invites.length > 1 || (invites.length === 1 && !/^[A-Za-z0-9_-]{43}$/.test(invites[0]))) throw new DashboardError("INVITATION_INVALID", "Use a valid invitation link.", 400);
        // Loopback aliases have separate cookie jars. Start the attempt on the
        // configured callback host so the browser returns its state cookie.
        // Limit this normalization to local development to avoid proxy loops.
        const canonical = new URL(config.appUrl);
        const loopback = ["localhost", "127.0.0.1", "[::1]"];
        // Next may reconstruct request.url with its internal localhost name.
        // Host only detects a local alias; it never supplies the redirect target.
        const incoming = new URL(`http://${request.headers.get("host") ?? url.host}`);
        if (incoming.host !== canonical.host && url.protocol === "http:" && canonical.protocol === "http:"
          && loopback.includes(incoming.hostname) && loopback.includes(canonical.hostname)) {
          return redirect(`/api/auth/google${invites[0] ? `?invite=${encodeURIComponent(invites[0])}` : ""}`, config);
        }
        const attempt = await beginGoogleSignIn(config, invites[0]);
        const response = new NextResponse(null, { status: 303, headers: { location: attempt.url, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
        response.cookies.set(GOOGLE_ATTEMPT_COOKIE, attempt.cookie, { ...cookieOptions(config), path: "/api/auth", maxAge: GOOGLE_ATTEMPT_MAX_AGE });
        return response;
      } catch (error) { return failedSignIn(error, config); }
    },
    async callback(request: Request): Promise<Response> {
      let config: AuthConfig | undefined;
      try {
        config = configuration();
        const url = new URL(request.url);
        const states = url.searchParams.getAll("state");
        const codes = url.searchParams.getAll("code");
        if (states.length !== 1 || codes.length !== 1 || url.searchParams.has("error")) throw new DashboardError("OAUTH_STATE", "Start sign-in again.", 401);
        const cookie = new NextRequest(request).cookies.get(GOOGLE_ATTEMPT_COOKIE)?.value;
        const attempt = await readGoogleAttempt(cookie, states[0], config);
        const token = await exchangeCode(codes[0], attempt.verifier, config);
        const identity = await verifyIdentity(token, attempt.nonce, config);
        const result = await store().resolveGoogleIdentity(identity, attempt.inviteToken);
        const session = await signDashboardSession(result.session, config.sessionSecret);
        const response = redirect(result.account.profileComplete ? `/dashboard/${result.account.role}` : "/onboarding", config);
        response.cookies.set(GOOGLE_ATTEMPT_COOKIE, "", { ...cookieOptions(config), path: "/api/auth", maxAge: 0 });
        response.cookies.set(DASHBOARD_SESSION_COOKIE, session, { ...cookieOptions(config), path: "/", maxAge: DASHBOARD_SESSION_MAX_AGE_SECONDS });
        return response;
      } catch (error) { return failedSignIn(error, config); }
    },
    async logout(request: Request): Promise<Response> {
      let config: AuthConfig | undefined;
      let response: NextResponse;
      try {
        config = configuration();
        if (request.method !== "POST") return NextResponse.json({ error: "METHOD_NOT_ALLOWED" }, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
        assertSameOrigin(request, config);
        const token = new NextRequest(request).cookies.get(DASHBOARD_SESSION_COOKIE)?.value;
        const session = await verifyDashboardSession(token, config.sessionSecret);
        if (session) await store().revokeSessions(session.userId);
        response = redirect("/signin", config);
      } catch (error) {
        const status = error instanceof DashboardError ? error.status : 503;
        const code = error instanceof DashboardError ? error.code : "ACCOUNT_UNAVAILABLE";
        response = NextResponse.json({ error: code }, { status, headers: { "cache-control": "no-store" } });
        // A rejected cross-origin request must not modify the victim's cookies.
        if (code === "AUTH_ORIGIN") return response;
      }
      response.cookies.set(DASHBOARD_SESSION_COOKIE, "", { ...cookieOptions(config), path: "/", maxAge: 0 });
      response.cookies.set(GOOGLE_ATTEMPT_COOKIE, "", { ...cookieOptions(config), path: "/api/auth", maxAge: 0 });
      return response;
    },
  };
}
