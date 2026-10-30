import { createAuthHandlers } from "@/lib/auth/handlers";
import { createGmailHandlers } from "@/lib/gmail/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const signIn = createAuthHandlers().callback;
const gmail = createGmailHandlers().callback;
// Distinct signed purposes share the one redirect registered with Google.
// An outstanding Gmail cookie never changes a normal sign-in callback.
export const GET = (request: Request) => new URL(request.url).searchParams.getAll("state").some((state) => state.startsWith("gmail.")) ? gmail(request) : signIn(request);
