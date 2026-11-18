import type { GmailConnectionStatus } from "./connection";

export const gmailReconnectCodes = ["GMAIL_AUTH_EXPIRED", "GMAIL_SCOPE_REQUIRED", "GMAIL_TOKEN_INVALID", "GMAIL_ACCOUNT_CHANGED"] as const;
export function isGmailReconnectRequired(code: string | null | undefined) {
  return gmailReconnectCodes.some((value) => value === code);
}

type Environment = Record<string, string | undefined>;
const pushNames = ["GMAIL_PUBSUB_TOPIC", "GMAIL_PUBSUB_SUBSCRIPTION", "GMAIL_PUBSUB_AUDIENCE", "GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL"] as const;

/** Configuration only: never returns values, contacts providers, or certifies delivery. */
export function assessGmailReadiness(env: Environment) {
  const value = (name: string) => env[name]?.trim() ?? "";
  const providerName = env.AI_TRACKER_PROVIDER ? "AI_TRACKER_PROVIDER" : "AI_PROVIDER";
  const selectedProvider = value(providerName) || "groq";
  const provider = providerName === "AI_PROVIDER" && selectedProvider === "deepseek" ? "groq" : selectedProvider;
  const providerKey = provider === "openai" ? "OPENAI_API_KEY" : provider === "deepseek" ? "DEEPSEEK_API_KEY" : "GROQ_API_KEY";
  const pollingNames = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_TOKEN_ENCRYPTION_KEY", providerKey];
  const missing = pollingNames.filter((name) => !value(name));
  // These runtime consumers use exact values. Trimming only for validation
  // would wrongly approve a key/resource name that the live path rejects.
  const hasWhitespace = (name: string) => !!env[name] && env[name] !== value(name);
  const invalid: string[] = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_TOKEN_ENCRYPTION_KEY", providerName].filter(hasWhitespace);
  if (!["groq", "openai", "deepseek"].includes(provider)) invalid.push(providerName);
  // Canonical base64 for exactly 32 bytes, without returning/decoding the key.
  if (value("GMAIL_TOKEN_ENCRYPTION_KEY") && !/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value("GMAIL_TOKEN_ENCRYPTION_KEY"))) invalid.push("GMAIL_TOKEN_ENCRYPTION_KEY");
  const polling = { configured: !missing.length && !invalid.length, missing, invalid };
  const pushMissing = [...missing, ...["APP_URL", ...pushNames].filter((name) => !value(name))];
  const pushInvalid = [...invalid, ...pushNames.filter(hasWhitespace)];
  const topic = /^projects\/([A-Za-z0-9._:-]+)\/topics\/[A-Za-z][A-Za-z0-9._~+%-]{2,254}$/.exec(value("GMAIL_PUBSUB_TOPIC"));
  const subscription = /^projects\/([A-Za-z0-9._:-]+)\/subscriptions\/[A-Za-z][A-Za-z0-9._~+%-]{2,254}$/.exec(value("GMAIL_PUBSUB_SUBSCRIPTION"));
  if (value("GMAIL_PUBSUB_TOPIC") && !topic) pushInvalid.push("GMAIL_PUBSUB_TOPIC");
  if (value("GMAIL_PUBSUB_SUBSCRIPTION") && (!subscription || (topic && subscription[1] !== topic[1]))) pushInvalid.push("GMAIL_PUBSUB_SUBSCRIPTION");
  if (value("GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL") && !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(value("GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL"))) pushInvalid.push("GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL");
  if (value("GMAIL_PUBSUB_AUDIENCE")) {
    try {
      const audience = new URL(value("GMAIL_PUBSUB_AUDIENCE"));
      const app = new URL(value("APP_URL"));
      if (app.protocol !== "https:" || app.username || app.password || app.search || app.hash || app.pathname !== "/") pushInvalid.push("APP_URL");
      if (audience.protocol !== "https:" || audience.username || audience.password || audience.search || audience.hash || audience.href !== new URL("/api/agents/tracker", app.origin).href) pushInvalid.push("GMAIL_PUBSUB_AUDIENCE");
    } catch { pushInvalid.push("GMAIL_PUBSUB_AUDIENCE"); }
  }
  return {
    polling,
    push: { requested: pushNames.some((name) => !!value(name)), configured: !pushMissing.length && !pushInvalid.length, missing: [...new Set(pushMissing)], invalid: [...new Set(pushInvalid)] },
    scheduler: { credentialConfigured: new TextEncoder().encode(value("CRON_SECRET")).length >= 32, recurringScheduleVerified: false as const },
    liveDeliveryVerified: false as const,
  };
}

export function describeGmailTracking(status: GmailConnectionStatus, now = new Date()) {
  if (!status.connected) return "Connect Gmail to start tracking new messages";
  if (status.resyncRequired) return "Reconnect Gmail to resume future-only tracking";
  if (isGmailReconnectRequired(status.lastErrorCode)) return "Google permission is needed again; automatic inbox checks are paused";
  const expiry = status.watchExpiresAt ? Date.parse(status.watchExpiresAt) : NaN;
  if (status.mode === "push" && Number.isFinite(expiry) && expiry <= now.getTime()) return "Background connection needs renewal; checks continue every minute while this dashboard is open";
  if (status.mode === "push" && status.watchRegistered && expiry > now.getTime()) return "Background connection registered; dashboard checks continue every minute while open";
  return "Checks every minute while this dashboard is open";
}

/** Render only trusted error categories, never an upstream error's contents. */
export function isGmailProgress(code:string|null|undefined) {
  return !!code&&["GMAIL_BATCH_PENDING","GMAIL_BUSY","GMAIL_HISTORY_PENDING","TRACKER_RATE_LIMITED"].includes(code);
}

export function describeGmailCheckResult(status:GmailConnectionStatus) {
  if(isGmailReconnectRequired(status.lastErrorCode))return describeGmailIssue(status.lastErrorCode!);
  if(status.throttled)return "A recent check is still within the waiting interval. The next automatic check runs in about a minute while this dashboard is open.";
  if(status.syncPending||isGmailProgress(status.lastErrorCode))return describeGmailIssue(status.lastErrorCode??"GMAIL_BATCH_PENDING");
  return "Inbox check complete. Matching application changes appear below and in your application history.";
}

export function describeGmailIssue(code: string) {
  if (isGmailReconnectRequired(code)) return "Google access expired, was revoked or no longer has the required permission. Reconnect Gmail below to resume tracking. Your saved applications and tracking history are kept.";
  if (code === "GMAIL_WATCH_UNAVAILABLE") return "Background notifications need administrator setup. Dashboard checks remain available.";
  if (code === "GMAIL_BATCH_PENDING") return "Catching up with your inbox in small batches. Some emails have been checked; more remain. Keep this dashboard open to continue automatically every minute.";
  if (code === "GMAIL_BUSY") return "A Gmail check is already running. Keep this dashboard open; the next automatic check will continue when it finishes.";
  if (code === "GMAIL_HISTORY_PENDING") return "Waiting for Google to make the latest inbox updates available. Keep this dashboard open; it will try again automatically in about a minute.";
  if (code === "TRACKER_RATE_LIMITED") return "Catching up with your inbox. The AI provider’s per-minute limit was reached, so the rest will be checked automatically in about a minute while this dashboard is open. Nothing is lost and no stage was guessed.";
  if (code === "TRACKER_AUTH_FAILED") return "Gmail is connected. An administrator needs to check the AI provider credentials and model access.";
  if (code === "TRACKER_INPUT_TOO_LARGE") return "A message exceeds the AI provider's request limit. It remains pending; an administrator needs to review the tracker input budget.";
  if (code === "UNSUPPORTED_CLASSIFICATION") return "An email's suggested stage did not match its evidence. Check new email again to record it for manual review and continue tracking; no unverified stage will be saved.";
  if (["TRACKER_INVALID_OUTPUT", "TRACKER_MODEL_INCOMPLETE", "TRACKER_MODEL_REFUSED", "INVALID_TRACKER_CLASSIFICATION"].includes(code)) return "The AI had trouble reading an email. Check new email again: emails it still cannot read are set aside for review below, and tracking continues. No stage was changed.";
  if (code === "TRACKER_MODEL_FAILED") return "The AI classification could not complete. Unprocessed messages remain pending; an administrator needs to check the provider connection.";
  return "The last Gmail check could not finish. Retry shortly; reconnect if Google access has expired.";
}
