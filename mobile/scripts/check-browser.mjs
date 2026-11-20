import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

// The browser profile is private to this test. Native Browser calls are stubbed;
// these checks verify the packaged launcher, not Android Custom Tabs itself.
const root = fileURLToPath(new URL("../", import.meta.url));
const audit = join(root, ".android-test");
const profile = join(audit, `edge-profile-${process.pid}`);
await mkdir(profile, { recursive: true });
const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  const file = req.url === "/" ? "index.html" : req.url.slice(1);
  if (!["index.html", "main.js", "styles.css"].includes(file)) { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", contentTypes[file.slice(file.lastIndexOf("."))]);
  res.end(await readFile(join(root, "www", file)));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const edge = spawn(process.env.PLACEMENT_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", [
  "--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
  `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank",
], { windowsHide: true, stdio: "ignore" });
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const candidate = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
      await fetch(`http://127.0.0.1:${candidate}/json/version`);
      port = candidate;
      break;
    }
    catch { await new Promise((ok) => setTimeout(ok, 100)); }
  }
  assert.ok(port, "Fresh test browser started");
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
    else entry.resolve(message.result);
  };
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const callId = ++id;
    const timer = setTimeout(() => { pending.delete(callId); reject(new Error(`Timed out: ${method}`)); }, 20000);
    pending.set(callId, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id: callId, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression) => {
    for (let i = 0; i < 80; i++) { if (await evaluate(expression)) return; await new Promise((ok) => setTimeout(ok, 100)); }
    throw new Error(`Condition not met: ${expression}`);
  };
  await command("Page.enable");
  await command("Runtime.enable");
  const fixture = await command("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.androidBridge = {};
    window.__calls = []; window.__openMode = 'success';
    window.Capacitor = {
      PluginHeaders: [{ name: 'PlacementBrowser', methods: [{ name: 'open', rtype: 'promise' }] }],
      nativePromise: (plugin, method, options) => {
        window.__calls.push({ plugin, method, options });
        if (window.__openMode === 'reject') return Promise.reject(new Error('No browser'));
        if (window.__openMode === 'pending') return new Promise(resolve => { window.__complete = resolve; });
        return Promise.resolve();
      }
    };
  ` });
  const checks = [];
  const check = async (name, operation) => {
    try { checks.push({ name, status: "pass", details: await operation() }); }
    catch (error) { checks.push({ name, status: "fail", details: error.message }); }
  };
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
  await command("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await waitFor("window.__calls && document.readyState === 'complete'");
  await check("Cold launch keeps workspace choices visible without opening a browser", async () => {
    assert.equal(await evaluate("window.__calls.length"), 0);
  });
  await check("Open Placement launches the exact HTTPS home URL", async () => {
    await evaluate("document.querySelector('[data-destination=home]').click()");
    await waitFor("window.__calls.length >= 1");
    assert.equal(await evaluate("window.__calls.at(-1).options.url"), "https://placement-student-demo-jasondsouza27s-projects.vercel.app/");
  });
  await check("All five shortcuts reach the intended destination", async () => {
    for (const [key, path] of Object.entries({ home: "/", student: "/dashboard/student", tpo: "/dashboard/tpo", company: "/dashboard/company", privacy: "/privacy" })) {
      await evaluate(`document.querySelector('[data-destination="${key}"]').click()`);
      await new Promise((ok) => setTimeout(ok, 20));
      assert.equal(await evaluate("window.__calls.at(-1).options.url"), `https://placement-student-demo-jasondsouza27s-projects.vercel.app${path}`);
    }
  });
  await check("Failed browser launch displays a retryable message", async () => {
    await evaluate("window.__openMode='reject'; document.querySelector('[data-destination=student]').click()");
    await waitFor("document.querySelector('#notice').textContent.includes('Could not open')");
    await evaluate("window.__openMode='success'; document.querySelector('[data-destination=student]').click()");
    await waitFor("document.querySelector('#notice').textContent === ''");
  });
  await check("Repeated taps do not launch duplicate browser tabs", async () => {
    const before = await evaluate("window.__calls.length");
    await evaluate("window.__openMode='pending'; for(let i=0;i<5;i++) document.querySelector('[data-destination=student]').click()");
    await waitFor(`window.__calls.length === ${before + 1}`);
    assert.equal(await evaluate("window.__calls.length"), before + 1);
    await evaluate("window.__complete(); window.__openMode='success'");
  });
  await check("Opening progress is visible and controls are disabled until the browser responds", async () => {
    await evaluate("window.__openMode='pending'; document.querySelector('[data-destination=student]').click()");
    try {
      await waitFor("typeof window.__complete === 'function'");
      assert.ok(await evaluate("document.querySelector('#notice').textContent.includes('Opening')"));
      assert.ok(await evaluate("[...document.querySelectorAll('[data-destination]')].every(button=>button.disabled)"));
    } finally { await evaluate("window.__complete(); window.__openMode='success'"); }
  });
  await check("Relaunch remembers the last chosen workspace without opening a browser", async () => {
    await evaluate("document.querySelector('[data-destination=student]').click()");
    await command("Page.reload");
    await waitFor("document.readyState==='complete' && document.querySelector('.primary')?.textContent.includes('Continue to Student')");
    assert.equal(await evaluate("window.__calls.length"), 0);
    assert.equal(await evaluate("document.querySelector('.primary').dataset.destination"), "student");
    await evaluate("document.querySelector('.primary').click()");
    await waitFor("window.__calls.length===1");
    assert.ok(await evaluate("window.__calls[0].options.url.endsWith('/dashboard/student')"));
  });
  await check("Remembered workspaces keep the homepage available and privacy does not reset the choice", async () => {
    await evaluate("document.querySelector('[data-destination=home]').click()");
    await waitFor("window.__calls.at(-1).options.url.endsWith('.vercel.app/')");
    await evaluate("document.querySelector('[data-destination=privacy]').click()");
    await command("Page.reload");
    await waitFor("document.readyState==='complete' && document.querySelector('.primary')?.dataset.destination==='student'");
    assert.equal(await evaluate("window.__calls.length"), 0);
    assert.ok(await evaluate("!document.querySelector('[data-destination=home]').hidden"));
  });
  for (const [width, height] of [[320, 568], [360, 800], [800, 360]]) {
    await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await check(`Launcher has no horizontal overflow at ${width}x${height}`, async () => {
      const size = await evaluate("({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth })");
      assert.ok(size.content <= size.viewport, JSON.stringify(size));
      return size;
    });
  }
  await check("Every launcher control has at least a 48px Android touch target", async () => {
    const small = await evaluate("[...document.querySelectorAll('button')].filter(el=>el.getClientRects().length).map(el=>({name:el.textContent.trim(),height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width})).filter(el=>el.height<48 || el.width<48)");
    assert.deepEqual(small, []);
  });
  await check("All workspace shortcuts are visible on a 360x640 phone at default text size", async () => {
    await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
    assert.ok(await evaluate("document.querySelector('[data-destination=company]').getBoundingClientRect().bottom <= innerHeight"));
  });
  await check("Launcher supports 200% text without horizontal scrolling", async () => {
    await command("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
    await evaluate("document.documentElement.style.fontSize='200%'");
    try {
      assert.equal(await evaluate("document.documentElement.scrollWidth"), 320);
    } finally { await evaluate("document.documentElement.style.fontSize=''"); }
  });
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
  await check("Capacitor system insets keep launcher content clear of status bars and cutouts", async () => {
    await evaluate("scrollTo(0,0);const root=document.documentElement.style;root.setProperty('--safe-area-inset-top','36px');root.setProperty('--safe-area-inset-right','32px');root.setProperty('--safe-area-inset-bottom','24px');root.setProperty('--safe-area-inset-left','28px')");
    try {
      const insets = await evaluate("(()=>{const style=getComputedStyle(document.querySelector('main'));return ['Top','Right','Bottom','Left'].map(side=>parseFloat(style['padding'+side]))})()");
      assert.deepEqual(insets, [56, 32, 40, 28]);
      assert.equal(await evaluate("document.documentElement.scrollWidth"), 360);
    } finally { await evaluate("for(const side of ['top','right','bottom','left']) document.documentElement.style.removeProperty('--safe-area-inset-'+side)"); }
  });
  await command("Page.captureScreenshot", { format: "png" }).then((screenshot) => writeFile(join(audit, "launcher.png"), Buffer.from(screenshot.data, "base64")));
  await command("Page.removeScriptToEvaluateOnNewDocument", { identifier: fixture.identifier });
  const publicPaths = process.argv.includes("--public") ? ["/", "/signin", "/privacy", "/dashboard/student", "/dashboard/tpo", "/dashboard/company", "/onboarding"] : [];
  for (const path of publicPaths) {
    await check(`Public mobile entry ${path}`, async () => {
      const destination = `https://placement-student-demo-jasondsouza27s-projects.vercel.app${path}`;
      await command("Page.navigate", { url: destination });
      await waitFor("document.readyState === 'complete'");
      await new Promise((ok) => setTimeout(ok, 250));
      const state = await evaluate("({url:location.href,title:document.title,heading:document.querySelector('h1')?.textContent,body:document.body.innerText.slice(0,150),viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth})");
      assert.ok(!state.url.startsWith("chrome-error:"), JSON.stringify(state));
      assert.ok(state.content <= state.viewport, JSON.stringify(state));
      if (path.startsWith("/dashboard") || path === "/onboarding") assert.ok(state.url.endsWith("/signin"), JSON.stringify(state));
      if (state.url.endsWith("/signin")) assert.ok(await evaluate("!!document.querySelector('a[href=\"/api/auth/google\"]')"), "Google sign-in is offered");
      if (path === "/privacy") assert.equal(state.heading, "Privacy policy");
      return state;
    });
  }
  await writeFile(join(audit, "browser-results.json"), JSON.stringify(checks, null, 2));
  console.log(JSON.stringify(checks, null, 2));
  process.exitCode = checks.some((check) => check.status === "fail") ? 1 : 0;
  await command("Browser.close");
} finally {
  socket?.close(); edge.kill(); server.close();
}
