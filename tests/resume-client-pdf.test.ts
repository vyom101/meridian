import { describe, expect, it, vi } from "vitest";
import { canShareResumePdf, loadSavedResumePdf, shareResumePdf } from "../src/lib/resumes/client-pdf";

const version = { id: "version/one", version: 3 };
const pdf = () => new File(["%PDF-1.7\nfixture"], "resume-v3.pdf", { type: "application/pdf" });

describe("phone saved-resume PDF", () => {
  it("fetches the exact owned version without persistent caching and keeps its filename", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(pdf(), { headers: { "content-type": "application/pdf" } }));
    const controller = new AbortController();
    const file = await loadSavedResumePdf("application/one", version, controller.signal, fetcher);
    expect(fetcher).toHaveBeenCalledWith("/api/workspace/applications/application%2Fone/resume/versions/version%2Fone/pdf", {
      credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    });
    expect(file.name).toBe("resume-v3.pdf");
    expect(file.type).toBe("application/pdf");
    expect(await file.text()).toBe(await pdf().text());
  });

  it("preserves a useful server failure instead of saving an error response as PDF", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: { message: "Sign in again to open your resume." } }, { status: 401 }));
    await expect(loadSavedResumePdf("app", version, new AbortController().signal, fetcher)).rejects.toThrow("Sign in again");
  });

  it.each([
    ["text/html", "<html>Sign in</html>"],
    ["application/pdf", "This is not a PDF"],
    ["application/pdf", ""],
  ])("rejects a non-PDF/empty success response (%s)", async (type, body) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers: { "content-type": type } }));
    await expect(loadSavedResumePdf("app", version, new AbortController().signal, fetcher)).rejects.toThrow(/PDF/);
  });

  it("propagates cancellation so a replaced version cannot show an obsolete PDF", async () => {
    const controller = new AbortController(); controller.abort();
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("Aborted", "AbortError"));
    await expect(loadSavedResumePdf("app", version, controller.signal, fetcher)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("times out a stalled PDF request and explains how to recover", async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    let requestSignal!: AbortSignal;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
      requestSignal = options!.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => requestSignal.addEventListener("abort", () => reject(requestSignal.reason), { once: true }));
    });
    try {
      const result = loadSavedResumePdf("app", version, new AbortController().signal, fetcher);
      const failure = result.catch((error: unknown) => error);
      deadline.abort(new DOMException("Deadline reached", "TimeoutError"));
      expect(requestSignal.aborted).toBe(true);
      expect(await failure).toMatchObject({ message: expect.stringMatching(/took too long.*retry/i) });
      expect(timeout).toHaveBeenCalledWith(30_000);
    } finally { timeout.mockRestore(); }
  });

  it("keeps caller cancellation distinct from a network deadline", async () => {
    const controller = new AbortController();
    let requestSignal!: AbortSignal;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
      requestSignal = options!.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => requestSignal.addEventListener("abort", () => reject(requestSignal.reason), { once: true }));
    });
    const result = loadSavedResumePdf("app", version, controller.signal, fetcher);
    const failure = result.catch((error: unknown) => error);
    controller.abort();
    expect(requestSignal.aborted).toBe(true);
    expect(await failure).toMatchObject({ name: "AbortError" });
  });

  it("shares only the prepared File and invokes the chooser before yielding user activation", async () => {
    const file = pdf();
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    expect(canShareResumePdf(file, { share, canShare })).toBe(true);
    const result = shareResumePdf(file, { share, canShare });
    expect(share).toHaveBeenCalledWith({ files: [file] });
    expect(canShare).toHaveBeenCalledWith({ files: [file] });
    expect(await result).toBe("shared");
  });

  it("treats dismissing the share chooser as cancellation", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("Dismissed", "AbortError"));
    expect(await shareResumePdf(pdf(), { canShare: () => true, share })).toBe("cancelled");
  });

  it("explains the Save PDF fallback when native file sharing is absent or blocked", async () => {
    expect(canShareResumePdf(pdf(), {})).toBe(false);
    expect(canShareResumePdf(pdf(), { canShare: () => { throw Error("Blocked"); }, share: vi.fn() })).toBe(false);
    await expect(shareResumePdf(pdf(), {})).rejects.toThrow(/Save PDF/);
    await expect(shareResumePdf(pdf(), { canShare: () => true, share: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")) })).rejects.toThrow(/Save PDF/);
  });
});
