import { browserCaptureHandlers } from "@/lib/browser-capture/server";
export const runtime = "nodejs";
// POST requires the browser-supplied same-app Origin even when listing devices.
export const POST = browserCaptureHandlers.listDevices;
