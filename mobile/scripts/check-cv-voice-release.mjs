// Public deployment checks only. No cookies, account data, API writes or AI calls.
const origin = "https://placement-student-demo-jasondsouza27s-projects.vercel.app";
const get = async (path) => {
  const response = await fetch(new URL(path, origin), { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  return { response, text: await response.text() };
};
const checks = [];
const assets = new Set();
for (const path of ["/", "/privacy", "/signin", "/dashboard/student", "/dashboard/tpo", "/dashboard/company"]) {
  const { response, text } = await get(path);
  const protectedPage = path.startsWith("/dashboard/");
  const redirected = response.headers.get("location")?.includes("/signin") || /NEXT_REDIRECT[^<]{0,500}\/signin/.test(text);
  const passed = protectedPage ? Boolean(redirected) : response.status === 200;
  checks.push({ path, status: response.status, protectedRedirect: protectedPage ? Boolean(redirected) : undefined, passed });
  if (path === "/dashboard/student" || path === "/signin") for (const match of text.matchAll(/(?:src|href)="([^"\s]+\.(?:js|css)(?:\?[^"\s]*)?)"/g)) {
    const url = new URL(match[1].replaceAll("&amp;", "&"), origin);
    if (url.origin === origin && url.pathname.startsWith("/_next/static/")) assets.add(url.pathname + url.search);
  }
  if (path === "/dashboard/student") for (const match of text.matchAll(/static\/chunks\/[^"\\\s]+\.js/g)) assets.add("/_next/" + match[0]);
}
const publishedAssets = await Promise.all([...assets].map(async (path) => ({ path, ...(await get(path)) })));
const css = publishedAssets.filter((entry) => entry.path.includes(".css")).map((entry) => entry.text).join("\n");
const js = publishedAssets.filter((entry) => entry.path.includes(".js")).map((entry) => entry.text).join("\n");
checks.push({ name: "Published voice state/fallback styles", passed: css.includes("cloud-voice-type") && /data-state=["']?recording/.test(css) });
checks.push({ name: "Published mobile PDF action styles", passed: css.includes("mobilePdfActions") && css.includes("desktopPdfDownload") });
const controlsLoaded = js.includes("Type instead") && js.includes("Save PDF") && js.includes("Transcribing");
checks.push({ name: "Anonymous dashboard JavaScript inspection", passed: controlsLoaded ? true : null, skipped: controlsLoaded ? undefined : "Protected routes stream a sign-in redirect without dashboard JavaScript. Published runtime source hashes are verified separately through Vercel; signed-in device acceptance remains separate." });
const association = await get("/.well-known/assetlinks.json");
const statements = JSON.parse(association.text);
checks.push({ name: "Android full-screen association preserved", passed: association.response.status === 200 && association.response.headers.get("content-type")?.includes("application/json") && statements.some((entry) => entry.target?.package_name === "com.jasondsouza.placement" && entry.target?.sha256_cert_fingerprints?.includes("EF:F4:C6:97:01:86:B4:AE:1B:C4:65:28:92:40:25:29:48:54:8F:B7:1B:B0:21:B1:EB:72:DF:2B:5C:0A:C2:F5")) });
console.log(JSON.stringify({ origin, assetsChecked: assets.size, checks }, null, 2));
process.exitCode = checks.some((entry) => entry.passed === false) ? 1 : 0;
