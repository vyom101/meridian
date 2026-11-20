import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build } from "esbuild";
import postcss from "../../node_modules/postcss/lib/postcss.mjs";
import tailwind from "../../node_modules/@tailwindcss/postcss/dist/index.mjs";
import pdfLib from "../../node_modules/pdf-lib/cjs/index.js";

const { PDFDocument, StandardFonts } = pdfLib;

const root = fileURLToPath(new URL("../../", import.meta.url));
const audit = join(root, "mobile/.android-test/cv-voice");
const downloads = join(audit, `downloads-${process.pid}`);
await mkdir(audit, { recursive: true });
const globalCss = await postcss([tailwind({ base: root })]).process(await readFile(join(root, "src/app/globals.css"), "utf8"), { from: join(root, "src/app/globals.css") });
await build({ entryPoints: [join(root, "mobile/scripts/fixtures/cv-voice.jsx")], bundle: true, format: "esm", platform: "browser", jsx: "automatic", outdir: audit, entryNames: "fixture", assetNames: "assets/[name]-[hash]", loader: { ".woff2": "file", ".woff": "file" }, plugins: [{ name: "isolated-framework-and-styles", setup(builder) {
  // This fixture tests controls, not Next routing/auth. Real page routing is
  // deliberately unavailable; all feature components/controllers are real.
  builder.onResolve({ filter: /^next\/(link|navigation)$/ }, ({ path }) => ({ path, namespace: "fixture-framework" }));
  builder.onLoad({ filter: /.*/, namespace: "fixture-framework" }, ({ path }) => ({ contents: path.endsWith("navigation")
    ? "export const useRouter=()=>({refresh(){},push(){throw Error('Fixture navigation is disabled')}});export const usePathname=()=>'/dashboard/student';export const useSearchParams=()=>new URLSearchParams();"
    : "import React from 'react';export default function Link({href,children,prefetch,replace,scroll,...props}){return <a {...props} href={typeof href==='string'?href:href.pathname}>{children}</a>}", loader: "jsx", resolveDir: root }));
  builder.onLoad({ filter: /src[\\/]app[\\/]globals\.css$/ }, () => ({ contents: globalCss.css, loader: "css", resolveDir: root }));
} }] });
const fixtureCss = ".fixture{max-width:1100px;margin:auto;padding:24px;box-sizing:border-box}.fixture-label{font-size:12px;margin-bottom:18px!important;color:var(--quiet)}.fixture-toggle{margin:24px 0}.fixture .command-surface{margin:0}.fixture *{box-sizing:border-box}";
const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="utf-8"><title>Placement CV and voice preview</title><link rel="stylesheet" href="/fixture.css"><style>${fixtureCss}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>`;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (path.startsWith("/api/workspace/applications/fixture-application/resume/versions/")) {
    const version = path.includes("fixture-version-1") ? 1 : 2;
    const pdf = await PDFDocument.create(); const page = pdf.addPage();
    page.drawText(`Example Student - saved version ${version}`, { x: 40, y: 760, size: 14, font: await pdf.embedFont(StandardFonts.Helvetica) });
    res.writeHead(200, { "content-type": "application/pdf", "cache-control": "private, no-store" }).end(Buffer.from(await pdf.save())); return;
  }
  if (path === "/") { res.writeHead(200, { "content-type": "text/html" }).end(html); return; }
  const file = resolve(audit, "." + path);
  if (!file.startsWith(audit + "/") && !file.startsWith(audit + "\\")) { res.writeHead(404).end(); return; }
  try { const content = await readFile(file); res.writeHead(200, { "content-type": ({ ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff" })[extname(file)] ?? "application/octet-stream" }).end(content); }
  catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}/`;
const profile = join(audit, `edge-profile-${process.pid}`);
await mkdir(profile, { recursive: true });
const edge = spawn(process.env.PLACEMENT_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { windowsHide: true, stdio: "ignore" });
let socket;
const checks = [];
try {
  let port;
  for (let attempt = 0; attempt < 200; attempt++) {
    try { port = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]); await fetch(`http://127.0.0.1:${port}/json/version`); break; }
    catch { port = undefined; await new Promise((ok) => setTimeout(ok, 100)); }
  }
  assert.ok(port, "Fresh fixture browser started");
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  let id = 0; const pending = new Map(); const runtimeErrors = [];
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.method === "Runtime.exceptionThrown") runtimeErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text); if (!message.id) return; const entry = pending.get(message.id); if (!entry) return; pending.delete(message.id); clearTimeout(entry.timer); if (message.error) entry.reject(Error(JSON.stringify(message.error))); else entry.resolve(message.result); };
  const command = (method, params = {}) => new Promise((resolve, reject) => { const callId = ++id; const timer = setTimeout(() => { pending.delete(callId); reject(Error(`Timed out: ${method}`)); }, 20000); pending.set(callId, { resolve, reject, timer }); socket.send(JSON.stringify({ id: callId, method, params })); });
  const evaluate = async (expression) => { const result = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const waitFor = async (expression) => { for (let i = 0; i < 120; i++) { if (await evaluate(expression)) return; if (runtimeErrors.length) throw Error(`Fixture runtime: ${runtimeErrors.join("\n")}`); await new Promise((ok) => setTimeout(ok, 100)); } throw Error(`Condition not met: ${expression}`); };
  const check = async (name, work) => { try { await work(); checks.push({ name, passed: true }); } catch (error) { checks.push({ name, passed: false, error: error.message }); } };
  const clickElement = async (expression) => {
    const rect = await evaluate(`(()=>{const element=${expression};if(!element)throw Error('Fixture control missing');element.scrollIntoView({block:'center',inline:'nearest'});const box=element.getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2}})()`);
    await command("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...rect });
    await command("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...rect });
  };
  const clickText = (text, scope = "document") => clickElement(`[...${scope}.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(text)})`);
  const screenshot = async (name) => { const shot = await command("Page.captureScreenshot", { format: "png" }); await writeFile(join(audit, name), Buffer.from(shot.data, "base64")); };
  const openEditor = async () => { await clickText("Open sample resume"); await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]')?.textContent.includes('PDF ready')"); };
  const openVoice = async () => { await clickElement("document.querySelector('.command-mic')"); await waitFor("document.querySelector('dialog').open"); };
  await command("Page.enable"); await command("Runtime.enable");
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
  await command("Page.navigate", { url }); await waitFor("!!document.querySelector('.command-mic')");
  await check("Phone offers version-bound Save PDF, Open and Share", async () => { await openEditor(); const text = await evaluate("document.querySelector('[aria-label^=\"PDF actions\"]').textContent"); for (const label of ["Save PDF", "Open", "Share", "Saved version 2"]) assert.ok(text.includes(label)); assert.equal(await evaluate("window.__checks.pdfRequests.length"), 1); });
  await check("Share passes the selected saved PDF file, not a private URL", async () => { await clickText("Share"); await waitFor("window.__checks.shares.length===1"); assert.equal(await evaluate("window.__checks.shares[0].name"), "resume-v2.pdf"); assert.ok(await evaluate("window.__checks.shares[0].text.startsWith('%PDF-')")); });
  await check("Save PDF downloads a real, correctly named PDF", async () => { await command("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, eventsEnabled: true }); await clickText("Save PDF"); let downloaded; for (let i = 0; i < 50; i++) { try { downloaded = await readFile(join(downloads, "resume-v2.pdf")); break; } catch { await new Promise((ok) => setTimeout(ok, 100)); } } assert.ok(downloaded?.subarray(0, 5).equals(Buffer.from("%PDF-"))); });
  await check("Open creates a real separate PDF view", async () => { await clickText("Open"); let target; for (let i = 0; i < 40; i++) { const targets = await command("Target.getTargets"); target = targets.targetInfos.find((item) => item.type === "page" && item.url.startsWith("blob:")); if (target) break; await new Promise((ok) => setTimeout(ok, 100)); } assert.ok(target, "A PDF view opened"); assert.equal(await evaluate("location.href"), url); await command("Target.closeTarget", { targetId: target.targetId }); });
  await check("Dismissing sharing is reported as cancellation", async () => { await evaluate("window.__shareMode='cancel'"); await clickText("Share"); await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('Sharing cancelled')"); });
  await check("Changing versions replaces the prepared file", async () => { await evaluate("window.__shareMode='success'; const select=document.querySelector('select');select.value='fixture-version-1';select.dispatchEvent(new Event('change',{bubbles:true}))"); await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('Saved version 1 · PDF ready')"); await clickText("Share"); await waitFor("window.__checks.shares.at(-1)?.name==='resume-v1.pdf'"); });
  await check("PDF failure has an actionable retry", async () => { await clickText("Close sample resume"); await evaluate("window.__pdfMode='error'"); await clickText("Open sample resume"); await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('Retry PDF')"); await evaluate("window.__pdfMode='success'"); await clickText("Retry PDF"); await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('PDF ready')"); });
  await check("Unsupported sharing explains the file fallback", async () => { await clickText("Close sample resume"); await evaluate("window.__shareMode='unsupported'"); await openEditor(); assert.ok(await evaluate("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('Downloads or Files')")); assert.ok(await evaluate("[...document.querySelector('[aria-label^=\"PDF actions\"]').querySelectorAll('button')].find(button=>button.textContent==='Share').disabled")); });
  await clickText("Close sample resume"); await evaluate("window.__shareMode='success'"); await openEditor();
  await check("Phone shows one PDF action group without the desktop download duplicate", async () => { assert.equal(await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Download saved PDF')).getBoundingClientRect().height"), 0); });
  await evaluate("document.querySelector('[aria-label^=\"PDF actions\"]').scrollIntoView({block:'center'})");
  await screenshot("phone-resume.png");
  await check("Listening state and Stop/Cancel/Type instead are visible", async () => { await evaluate("document.querySelector('.command-input').focus()"); await command("Input.insertText", { text: "Keep my typed draft" }); await openVoice(); await clickText("Record"); await waitFor("document.querySelector('[data-state=recording]')?.textContent.includes('Listening')"); const buttons = await evaluate("[...document.querySelector('dialog').querySelectorAll('button')].map(button=>button.textContent.trim())"); for (const label of ["Stop recording", "Cancel", "Type instead"]) assert.ok(buttons.includes(label)); await screenshot("phone-listening.png"); });
  await check("Typing cancels recording, preserves the draft and focuses the text box", async () => { await clickText("Type instead"); assert.equal(await evaluate("document.querySelector('dialog').open"), false); assert.ok(await evaluate("document.activeElement===document.querySelector('.command-input')")); assert.equal(await evaluate("document.querySelector('.command-input').value"), "Keep my typed draft"); assert.ok(await evaluate("window.__checks.tracksStopped>0")); assert.equal(await evaluate("window.__checks.voiceUploads"), 0); });
  await check("Transcribing is distinct and can be cancelled without late draft insertion", async () => { await openVoice(); await clickText("Record"); await waitFor("!!document.querySelector('[data-state=recording]')"); await clickText("Stop recording"); await waitFor("!!document.querySelector('[data-state=ready]')"); await clickText("Transcribe"); await waitFor("!!document.querySelector('[data-state=transcribing]')"); await screenshot("phone-transcribing.png"); await clickText("Type instead"); await evaluate("window.__finishTranscription()"); assert.equal(await evaluate("document.querySelector('.command-input').value"), "Keep my typed draft"); assert.equal(await evaluate("window.__checks.commandRequests"), 0); });
  await check("Completed transcription remains editable and receives focus", async () => { await openVoice(); await clickText("Record"); await waitFor("!!document.querySelector('[data-state=recording]')"); await clickText("Stop recording"); await waitFor("!!document.querySelector('[data-state=ready]')"); await clickText("Transcribe"); await waitFor("!!document.querySelector('[data-state=transcribing]')"); await evaluate("window.__finishTranscription()"); await waitFor("!document.querySelector('dialog').open"); const draft = await evaluate("document.querySelector('.command-input').value"); assert.ok(draft.includes("Keep my typed draft") && draft.includes("Find entry-level jobs")); assert.ok(await evaluate("document.activeElement===document.querySelector('.command-input')")); assert.equal(await evaluate("window.__checks.commandRequests"), 0); });
  await check("Denied microphone access offers a working typing fallback", async () => { const draft = await evaluate("document.querySelector('.command-input').value"); await evaluate("window.__microphoneMode='denied'"); await openVoice(); await clickText("Record"); await waitFor("!!document.querySelector('dialog [role=alert]')"); await screenshot("phone-permission.png"); await clickText("Type instead"); assert.equal(await evaluate("document.querySelector('.command-input').value"), draft); assert.ok(await evaluate("document.activeElement===document.querySelector('.command-input')")); });
  for (const width of [320, 390, 800, 1280]) await check(`Layout remains usable at ${width}px`, async () => { await command("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 }); await waitFor(width <= 700 ? "!!document.querySelector('[aria-label^=\"PDF actions\"]')" : "!document.querySelector('[aria-label^=\"PDF actions\"]')"); const size = await evaluate("({viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth})"); assert.ok(size.content <= size.viewport, JSON.stringify(size)); if (width <= 700) assert.ok(await evaluate("[...document.querySelector('[aria-label^=\"PDF actions\"]').querySelectorAll('button')].every(button=>button.getBoundingClientRect().height>=48)")); else assert.ok(await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Download saved PDF')).getBoundingClientRect().height>0")); if (width === 1280) await screenshot("desktop-resume.png"); });
  await check("Touch-phone rotation keeps PDF actions and the prepared file", async () => {
    await command("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]')?.textContent.includes('PDF ready')");
    const before = await evaluate("window.__checks.pdfRequests.length");
    await command("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    assert.equal(await evaluate("matchMedia('(pointer: coarse)').matches"), true, "Touch emulation is active");
    await new Promise((ok) => setTimeout(ok, 100));
    assert.ok(await evaluate("!!document.querySelector('[aria-label^=\"PDF actions\"]')"), "Landscape phone keeps Open and Share");
    assert.ok(await evaluate("document.querySelector('[aria-label^=\"PDF actions\"]').getBoundingClientRect().height>0"));
    assert.ok(await evaluate("document.documentElement.scrollWidth<=document.documentElement.clientWidth"), "Landscape has no horizontal overflow");
    assert.ok(await evaluate("[...document.querySelector('[aria-label^=\"PDF actions\"]').querySelectorAll('button')].every(button=>button.getBoundingClientRect().height>=48)"));
    assert.equal(await evaluate("window.__checks.pdfRequests.length"), before, "Rotation does not refetch the same PDF");
    assert.equal(await evaluate("[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Download saved PDF')).getBoundingClientRect().height"), 0);
  });
  await check("A too-long transcript leaves its error visible and the typed draft intact", async () => {
    await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await evaluate("window.__microphoneMode='allow';document.querySelector('.command-input').focus()");
    await command("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
    await command("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
    await command("Input.insertText", { text: "x".repeat(1995) });
    assert.equal(await evaluate("document.querySelector('.command-input').value.length"), 1995);
    await openVoice(); await clickText("Record"); await waitFor("!!document.querySelector('[data-state=recording]')");
    await clickText("Stop recording"); await waitFor("!!document.querySelector('[data-state=ready]')");
    await clickText("Transcribe"); await waitFor("!!document.querySelector('[data-state=transcribing]')");
    await evaluate("window.__finishTranscription()");
    await waitFor("document.querySelector('dialog [role=alert]')?.textContent.includes('2,000-character')");
    assert.equal(await evaluate("document.querySelector('dialog').open"), true, "Validation feedback must not be hidden in a closed dialog");
    assert.ok(await evaluate("!!document.querySelector('[data-state=ready]')"));
    assert.equal(await evaluate("document.querySelector('.command-input').value.length"), 1995);
    await clickText("Type instead");
    assert.ok(await evaluate("document.activeElement===document.querySelector('.command-input')"));
    assert.equal(await evaluate("window.__checks.commandRequests"), 0);
  });
  await check("A stalled PDF shows its timeout and can be retried", async () => {
    await clickText("Close sample resume");
    await evaluate("window.__originalPdfTimeout=AbortSignal.timeout;AbortSignal.timeout=function(ms){return window.__originalPdfTimeout.call(AbortSignal,ms===30000?200:ms)};window.__pdfMode='pending'");
    try {
      await clickText("Open sample resume");
      await waitFor("document.querySelector('[aria-label^=\"PDF actions\"] [role=alert]')?.textContent.includes('took too long')");
      assert.ok(await evaluate("document.querySelector('[aria-label^=\"PDF actions\"]').textContent.includes('Retry PDF')"));
      await evaluate("AbortSignal.timeout=window.__originalPdfTimeout;window.__pdfMode='success'");
      await clickText("Retry PDF");
      await waitFor("document.querySelector('[aria-label^=\"PDF actions\"]')?.textContent.includes('PDF ready')");
    } finally { await evaluate("AbortSignal.timeout=window.__originalPdfTimeout;window.__pdfMode='success'"); }
  });
  await check("Phone provides a direct jump to saved PDF actions", async () => {
    await evaluate("scrollTo(0,0)");
    const jump = "[...document.querySelectorAll('a')].find(link=>link.textContent.includes('Saved PDFs'))";
    assert.ok(await evaluate(`Boolean(${jump})`));
    assert.ok(await evaluate(`(${jump}).getBoundingClientRect().height>=48`));
    await clickElement(jump);
    assert.ok(await evaluate("document.querySelector(location.hash)?.textContent.includes('Saved versions')"));
    assert.ok(await evaluate("document.querySelector(location.hash).getBoundingClientRect().top < innerHeight"));
    await screenshot("phone-saved-pdfs.png");
  });
  await check("Switching apps stops capture without uploading and leaves an explicit next step", async () => {
    await evaluate("window.__microphoneMode='allow'");
    await openVoice(); await clickText("Record"); await waitFor("!!document.querySelector('[data-state=recording]')");
    try {
      await waitFor("document.querySelector('[role=timer]')?.textContent.includes('00:01')");
      const before = await evaluate("({...window.__checks})");
      await evaluate("Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'))");
      await waitFor("!!document.querySelector('[data-state=ready]')");
      assert.equal(await evaluate("window.__checks.tracksStopped"), before.tracksStopped + 1);
      assert.equal(await evaluate("window.__checks.voiceUploads"), before.voiceUploads);
      assert.ok(await evaluate("document.querySelector('dialog').textContent.includes('switched apps')"));
      assert.equal(await evaluate("document.querySelector('[role=timer]').getAttribute('aria-live')"), "off");
      await screenshot("phone-interrupted-recording.png");
    } finally { await evaluate("delete document.visibilityState"); await clickText("Cancel", "document.querySelector('dialog')"); }
  });
  await check("Backgrounding during permission cannot start hidden recording later", async () => {
    await evaluate("window.__microphoneMode='pending'"); await openVoice(); await clickText("Record");
    await waitFor("!!document.querySelector('[data-state=starting]') && typeof window.__allowMicrophone==='function'");
    const stopped = await evaluate("window.__checks.tracksStopped");
    try {
      await evaluate("Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));window.__allowMicrophone()");
      await waitFor("!!document.querySelector('[data-state=idle]')");
      assert.equal(await evaluate("window.__checks.tracksStopped"), stopped + 1);
      assert.ok(await evaluate("document.querySelector('dialog').textContent.includes('cancelled')"));
    } finally { await evaluate("delete document.visibilityState;window.__microphoneMode='allow'"); await clickText("Cancel", "document.querySelector('dialog')"); }
  });
  await check("Desktop PDF download rejects a sign-in HTML response instead of saving it as a PDF", async () => {
    await command("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor("!document.querySelector('[aria-label^=\"PDF actions\"]')");
    await evaluate("window.__pdfMode='html'");
    try {
      await clickText("Download saved PDF");
      await waitFor("document.querySelector('section[aria-busy] [role=alert]')?.textContent.includes('Sign in again or retry')");
      assert.ok(!await evaluate("document.querySelector('section[aria-busy] [role=status]').textContent.includes('Downloaded')"));
    } finally { await evaluate("window.__pdfMode='success'"); }
  });
  await writeFile(join(audit, "results.json"), JSON.stringify(checks, null, 2));
  console.log(JSON.stringify(checks, null, 2));
  process.exitCode = checks.some((check) => !check.passed) ? 1 : 0;
  await command("Browser.close");
} finally { socket?.close(); edge.kill(); server.close(); }
