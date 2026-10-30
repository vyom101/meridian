import { browserCaptureHandlers } from "@/lib/browser-capture/server";
export const runtime = "nodejs";
export const POST = browserCaptureHandlers.capture;
export const OPTIONS = browserCaptureHandlers.captureOptions;
