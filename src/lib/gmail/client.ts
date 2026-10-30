import { z } from "zod";
import { TrackerError } from "../agents/tracker/errors";
import { boundedJson, decodeBase64Bytes } from "./http";
import { historyIdSchema } from "./push";

const messageIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const gmailMessageSchema = z.strictObject({
  id: messageIdSchema, threadId: messageIdSchema, receivedAt: z.date(),
  subject: z.string().max(2000), from: z.string().max(2000), body: z.string().max(30_000), labels: z.array(z.string().max(200)).max(100),
});
export type GmailMessage = z.infer<typeof gmailMessageSchema>;
async function providerFailure(response: Response, oauth = false): Promise<TrackerError> {
  if (oauth && response.status === 400) {
    try {
      const payload = z.object({ error: z.string().max(100) }).safeParse(await boundedJson(response, 32_768));
      if (payload.success && payload.data.error === "invalid_grant") return new TrackerError("GMAIL_AUTH_EXPIRED", "Google access expired or was revoked. Reconnect Gmail to resume tracking.");
    } catch { /* Only the stable OAuth error code is used; private diagnostics stay private. */ }
  }
  if (response.status === 401) return new TrackerError("GMAIL_AUTH_EXPIRED", "Google access expired or was revoked. Reconnect Gmail.");
  if (response.status === 429) return new TrackerError("GMAIL_RATE_LIMITED", "Google's Gmail request limit was reached. Try again later.");
  if (response.status === 403) {
    try {
      const payload = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string().max(100) })).max(25).optional(), details: z.array(z.object({ reason: z.string().max(100).optional() })).max(25).optional() }) }).safeParse(await boundedJson(response, 32_768));
      const reasons = payload.success ? [...(payload.data.error.errors ?? []), ...(payload.data.error.details ?? [])].map((item) => item.reason) : [];
      if (reasons.some((reason) => ["accessNotConfigured", "SERVICE_DISABLED"].includes(reason ?? ""))) return new TrackerError("GMAIL_API_DISABLED", "Enable Gmail API in the Google Cloud project that owns this app's OAuth client, then reconnect.");
      if (reasons.some((reason) => ["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"].includes(reason ?? ""))) return new TrackerError("GMAIL_SCOPE_REQUIRED", "Allow read-only Gmail permission when reconnecting your inbox.");
      if (reasons.some((reason) => ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"].includes(reason ?? ""))) return new TrackerError("GMAIL_RATE_LIMITED", "Google's Gmail request limit was reached. Try again later.");
    } catch { /* Never expose Google's raw response or unrecognized diagnostics. */ }
  }
  return new TrackerError("GMAIL_UNAVAILABLE", "Gmail or OAuth rejected the request. Check the connection and retry.");
}
const headersSchema = z.array(z.object({ name: z.string().max(200), value: z.string().max(16_000) })).max(200);
const mimeSchema = z.object({ mimeType: z.string().optional(), filename: z.string().optional(), headers: headersSchema.optional(), body: z.object({ data: z.string().max(2_000_000).optional() }).optional(), parts: z.array(z.unknown()).max(100).optional() });
function decodeMimeText(data: string, contentType: string): string {
  const match = /(?:^|;)\s*charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(contentType);
  const charset = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "utf-8").trim();
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(charset, { fatal: true }); }
  catch { throw new TrackerError("GMAIL_UNSUPPORTED_CHARSET", "The message uses an unsupported text encoding and requires review."); }
  return decoder.decode(decodeBase64Bytes(data));
}
function htmlText(value: string) {
  return value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (entity) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " })[entity] ?? " ")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_whole, entity: string) => { const point = entity[0].toLowerCase() === "x" ? parseInt(entity.slice(1), 16) : Number(entity); return point <= 0x10ffff ? String.fromCodePoint(point) : " "; })
    .replace(/\s+/g, " ").trim();
}
export function parseGmailMessage(value: unknown): GmailMessage {
  try {
    const raw = z.object({ id: messageIdSchema, threadId: messageIdSchema, internalDate: z.string().regex(/^\d{1,16}$/), labelIds: z.array(z.string()).max(100).optional(), snippet: z.string().max(30_000).optional(), payload: z.unknown() }).parse(value);
    const payload = z.object({ headers: headersSchema.optional() }).parse(raw.payload);
    const headers = payload.headers ?? [];
    const header = (name: string) => (headers.find((entry) => entry.name.toLowerCase() === name)?.value ?? "").slice(0, 2000);
    const plain: string[] = [], html: string[] = [];
    let partCount = 0;
    function walk(value: unknown, depth = 0) {
      if (depth > 10 || ++partCount > 100) throw new TrackerError("GMAIL_MESSAGE_LIMIT", "The email exceeds supported MIME limits.");
      const part = mimeSchema.parse(value);
      if (part.filename) return;
      const mimeType = part.mimeType?.toLowerCase();
      if (part.body?.data && ["text/plain", "text/html"].includes(mimeType ?? "")) {
        const contentType = part.headers?.find((header) => header.name.toLowerCase() === "content-type")?.value ?? "";
        const text = decodeMimeText(part.body.data, contentType).slice(0, 30_000);
        (mimeType === "text/plain" ? plain : html).push(text);
      }
      for (const child of part.parts ?? []) walk(child, depth + 1);
    }
    walk(raw.payload);
    return gmailMessageSchema.parse({ id: raw.id, threadId: raw.threadId, receivedAt: new Date(Number(raw.internalDate)), subject: header("subject"), from: header("from"), labels: raw.labelIds ?? [], body: (plain.length ? plain.join("\n") : html.length ? html.map(htmlText).join("\n") : raw.snippet ?? "").slice(0, 30_000) });
  } catch (error) {
    if (error instanceof TrackerError && ["GMAIL_MESSAGE_LIMIT", "GMAIL_UNSUPPORTED_CHARSET"].includes(error.code)) throw error;
    throw new TrackerError("GMAIL_INVALID_MESSAGE", "The Gmail message did not match its documented format.");
  }
}

export function createGmailClient({ clientId, clientSecret, fetchImpl = fetch, maxHistoryPages = 5 }: { clientId: string; clientSecret: string; fetchImpl?: typeof fetch; maxHistoryPages?: number }) {
  z.number().int().min(1).max(10).parse(maxHistoryPages);
  async function send(url: string, init: RequestInit, expiredHistory = false, allowMissing = false): Promise<unknown> {
    let response: Response;
    try { response = await fetchImpl(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) }); }
    catch { throw new TrackerError("GMAIL_UNAVAILABLE", "The Gmail connection could not complete the request."); }
    if (response.status === 404 && expiredHistory) throw new TrackerError("GMAIL_HISTORY_EXPIRED", "The saved Gmail history expired. Explicit resynchronization is required.");
    if (response.status === 404 && allowMissing) return null;
    if (!response.ok) throw await providerFailure(response, url === "https://oauth2.googleapis.com/token");
    return boundedJson(response, 3_000_000);
  }
  return {
    async open(refreshToken: string) {
      const auth = z.object({ access_token: z.string().min(1).max(16_000) }).safeParse(await send("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
      }));
      if (!auth.success) throw new TrackerError("GMAIL_UNAVAILABLE", "The OAuth provider did not return an access token.");
      const headers = { authorization: `Bearer ${auth.data.access_token}` };
      const base = "https://gmail.googleapis.com/gmail/v1/users/me";
      return {
        async history(startHistoryId: string): Promise<{ historyId: string; messageIds: string[] }> {
          historyIdSchema.parse(startHistoryId);
          const ids = new Set<string>();
          let pageToken: string | undefined;
          for (let page = 0; page < maxHistoryPages; page++) {
            const query = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", maxResults: "100" });
            if (pageToken) query.set("pageToken", pageToken);
            const result = z.object({ historyId: historyIdSchema, nextPageToken: z.string().min(1).max(2000).optional(), history: z.array(z.object({ id: historyIdSchema, messagesAdded: z.array(z.object({ message: z.object({ id: messageIdSchema }) })).max(1000).optional() })).max(100).optional() }).safeParse(await send(`${base}/history?${query}`, { headers }, true));
            if (!result.success) throw new TrackerError("GMAIL_INVALID_HISTORY", "Gmail did not return valid history records.");
            for (const entry of result.data.history ?? []) for (const added of entry.messagesAdded ?? []) ids.add(added.message.id);
            if (ids.size > 1000) throw new TrackerError("GMAIL_HISTORY_LIMIT", "The mailbox backlog requires explicit resynchronization.");
            if (!result.data.nextPageToken) return { historyId: result.data.historyId, messageIds: [...ids] };
            pageToken = result.data.nextPageToken;
          }
          throw new TrackerError("GMAIL_HISTORY_LIMIT", "The mailbox backlog exceeds the supported history page limit.");
        },
        async message(id: string): Promise<GmailMessage | null> {
          messageIdSchema.parse(id);
          const value = await send(`${base}/messages/${encodeURIComponent(id)}?format=full`, { headers }, false, true);
          return value === null ? null : parseGmailMessage(value);
        },
        async profile(): Promise<string> {
          const value = z.object({ emailAddress: z.email().max(320) }).parse(await send(`${base}/profile`, { headers }));
          return value.emailAddress.toLowerCase();
        },
        async profileSnapshot(): Promise<{ emailAddress: string; historyId: string }> {
          const value = z.object({ emailAddress: z.email().max(320), historyId: historyIdSchema }).parse(await send(`${base}/profile`, { headers }));
          return { emailAddress: value.emailAddress.toLowerCase(), historyId: value.historyId };
        },
        async watch(topicName: string): Promise<{ historyId: string; expiresAt: Date }> {
          z.string().regex(/^projects\/[a-zA-Z0-9._:-]+\/topics\/[a-zA-Z0-9._~-]+$/).parse(topicName);
          const value = z.object({ historyId: historyIdSchema, expiration: z.string().regex(/^\d{1,16}$/) }).parse(await send(`${base}/watch`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ topicName, labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE" }) }));
          return { historyId: value.historyId, expiresAt: z.date().parse(new Date(Number(value.expiration))) };
        },
      };
    },
  };
}
export type GmailClient = ReturnType<typeof createGmailClient>;
