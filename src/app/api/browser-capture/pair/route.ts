import { browserCaptureHandlers } from "@/lib/browser-capture/server";
export const runtime = "nodejs";
export const POST = browserCaptureHandlers.exchangePairing;
export const OPTIONS = browserCaptureHandlers.pairOptions;
