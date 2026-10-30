import { browserCaptureHandlers } from "@/lib/browser-capture/server";
export const runtime = "nodejs";
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return browserCaptureHandlers.revokeDevice(request, (await params).id);
}
