export type PdfVersion = { id: string; version: number };
export type FileShareNavigator = Partial<Pick<Navigator, "share" | "canShare">>;

export async function loadSavedResumePdf(applicationId: string, version: PdfVersion, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<File> {
  const deadline = AbortSignal.timeout(30_000);
  const requestSignal = AbortSignal.any([signal, deadline]);
  try {
    const response = await fetcher(`/api/workspace/applications/${encodeURIComponent(applicationId)}/resume/versions/${encodeURIComponent(version.id)}/pdf`, {
      credentials: "same-origin", cache: "no-store", signal: requestSignal,
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : "The saved PDF could not be prepared. Please try again.");
    }
    if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/pdf") {
      throw new Error("The saved PDF could not be read. Sign in again or retry.");
    }
    const blob = await response.blob();
    requestSignal.throwIfAborted();
    if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("The saved PDF is incomplete. Please retry.");
    requestSignal.throwIfAborted();
    return new File([blob], `resume-v${version.version}.pdf`, { type: "application/pdf" });
  } catch (error) {
    if (!signal.aborted && deadline.aborted) throw new Error("PDF preparation took too long. Check your connection and retry.");
    throw error;
  }
}
const currentBrowser = (): FileShareNavigator => typeof navigator === "undefined" ? {} : navigator;

export function canShareResumePdf(file: File, browser: FileShareNavigator = currentBrowser()): boolean {
  try { return typeof browser.share === "function" && typeof browser.canShare === "function" && browser.canShare({ files: [file] }); }
  catch { return false; }
}

/** The file is already prepared: call directly from a tap, without fetching first. */
export async function shareResumePdf(file: File, browser: FileShareNavigator = currentBrowser()): Promise<"shared" | "cancelled"> {
  const fallback = "File sharing is unavailable here. Use Save PDF, then share it from Downloads or Files.";
  if (!canShareResumePdf(file, browser)) throw new Error(fallback);
  try {
    await browser.share!({ files: [file] });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    throw new Error(fallback);
  }
}
