import { z } from "zod";
import type { ApplicationResult } from "../workspace/schemas";

export const extensionIdSchema = z.string().regex(/^[a-p]{32}$/, "Copy the extension ID from the extension popup.");
export const extensionOriginSchema = z.string().regex(/^chrome-extension:\/\/[a-p]{32}$/);
export const pairingCreateSchema = z.strictObject({ extensionId: extensionIdSchema, label: z.string().trim().min(1).max(80) });
export const pairingExchangeSchema = z.strictObject({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/), installationId: z.uuid() });
export const captureTokenSchema = z.string().regex(/^bcap_[A-Za-z0-9_-]{43}$/);

/** No fetching occurs here. DNS names only, with no local network, identity or URL secrets. */
export function canonicalCaptureUrl(value: string): string {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || !host.includes(".") || host.includes(":")
    || /^\d+(?:\.\d+){3}$/.test(host) || !/^[a-z0-9.-]+$/.test(host)
    || ["localhost", "local", "localdomain", "internal", "lan", "home", "corp", "test", "invalid", "onion", "linkedin.com"].some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
    throw new Error("Use a public HTTPS employer or ATS job URL.");
  }
  url.hostname = host; url.search = ""; url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (["jobs.lever.co", "jobs.eu.lever.co"].includes(host)) url.pathname = url.pathname.replace(/\/(?:thanks|apply|application|confirmation)$/, "");
  if (host === "jobs.ashbyhq.com") url.pathname = url.pathname.replace(/\/(?:application|confirmation|thank-you)$/, "");
  return url.toString().replace(/\/$/, "");
}
export const captureUrlSchema = z.string().max(2000).transform((value, context) => {
  try { return canonicalCaptureUrl(value); }
  catch { context.addIssue({ code: "custom", message: "Use a public HTTPS employer or ATS job URL." }); return z.NEVER; }
});
const shortText = z.string().trim().min(2).max(200).refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value));
export const captureRequestSchema = z.strictObject({
  captureId: z.uuid(), sourceUrl: captureUrlSchema, companyName: shortText, title: shortText,
  description: z.string().trim().min(20).max(20_000).refine((value) => !/^(?:applied successfully|application (?:received|submitted)|thank you for applying)[.!\s]*$/i.test(value), "Paste the actual job description.").optional(),
  confirmation: z.enum(["detected", "manual"]), reviewed: z.literal(true),
});
export type CaptureRequest = z.infer<typeof captureRequestSchema>;
export type CaptureResult = ApplicationResult & { duplicate: boolean };
export type CaptureDevice = { id: string; label: string; extensionOrigin: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null; createdAt: string };
