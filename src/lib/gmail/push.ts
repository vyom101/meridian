import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";
import { boundedJson, decodeBase64Text } from "./http";

export const historyIdSchema = z.string().regex(/^[1-9]\d{0,29}$/);
const notificationSchema = z.strictObject({ emailAddress: z.email().max(320).transform((email) => email.toLowerCase()), historyId: historyIdSchema });
export type GmailNotification = z.infer<typeof notificationSchema>;
const envelopeSchema = z.object({ subscription: z.string().max(500), message: z.object({ data: z.string().min(1).max(16_000), messageId: z.string().min(1).max(200) }) });

export function createGooglePushVerifier({ audience, serviceAccountEmail, key }: { audience: string; serviceAccountEmail: string; key?: CryptoKey | JWTVerifyGetKey }) {
  const verificationKey = key ?? createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"), { timeoutDuration: 10_000 });
  return async (authorization: string | null): Promise<void> => {
    try {
      if (!authorization?.startsWith("Bearer ") || authorization.length > 16_000) throw new Error("missing bearer token");
      const { payload } = await jwtVerify(authorization.slice(7), verificationKey, { audience, issuer: ["https://accounts.google.com", "accounts.google.com"], algorithms: ["RS256"], requiredClaims: ["exp", "iat", "sub"], maxTokenAge: "2h", clockTolerance: 5 });
      if (payload.email !== serviceAccountEmail || payload.email_verified !== true) throw new Error("untrusted service account");
    } catch { throw new TrackerError("UNAUTHORIZED_PUSH", "The push identity could not be verified."); }
  };
}
export function createGmailPushHandler({ subscription, verify, process }: { subscription: string; verify: (header: string | null) => Promise<void>; process: (payload: GmailNotification) => Promise<void> }) {
  return async (request: Request): Promise<Response> => {
    try { await verify(request.headers.get("authorization")); }
    catch { return Response.json({ error: "UNAUTHORIZED_PUSH" }, { status: 401 }); }
    let notification: GmailNotification;
    try {
      const envelope = envelopeSchema.parse(await boundedJson(request, 32_768));
      if (envelope.subscription !== subscription) throw new TrackerError("INVALID_PAYLOAD", "Untrusted subscription.");
      notification = notificationSchema.parse(JSON.parse(decodeBase64Text(envelope.message.data)));
    } catch (error) {
      const tooLarge = error instanceof TrackerError && error.code === "BODY_TOO_LARGE";
      return Response.json({ error: tooLarge ? "BODY_TOO_LARGE" : "INVALID_PUSH" }, { status: tooLarge ? 413 : 400 });
    }
    try { await process(notification); return new Response(null, { status: 204 }); }
    catch { return Response.json({ error: "TRACKER_RETRY_REQUIRED" }, { status: 503, headers: { "Retry-After": "30" } }); }
  };
}
