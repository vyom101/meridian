# Reviewed application capture

The Chrome/Edge Manifest V3 extension records a real application the student has already submitted. It never clicks Apply or Submit and never sends outreach. Opening the popup is the only page-access trigger. Greenhouse, Lever and Ashby have bounded, best-effort extraction; other public HTTPS employer/job pages use manually reviewed details without DOM extraction.

## Install locally

1. Start the Next Move app with its normal authenticated student account flow. `APP_URL` must be the exact origin the student uses, such as `http://localhost:3000`.
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge), enable Developer mode, select **Load unpacked**, then choose the repository's `extension` folder. No extension build or dependency install is required.
3. Pin the extension and open its popup. Copy the displayed extension ID.
4. In the student workspace's **Browser connections**, expand **Connect Chrome or Edge**. Enter a browser name and that exact ID. Create a pairing code.
5. Paste the code into the extension within five minutes and select **Pair with my workspace**. Approve access to the configured Next Move backend origin. The extension does not request a browsing-history permission or permanent access to employer sites.

The current unpacked package defaults to `http://127.0.0.1:3000`. For a different local origin or port, change `APP_ORIGIN` and `APP_PERMISSION` in `extension/config.js` to match the real local app. For a hosted installation, set `APP_ORIGIN` to the exact public HTTPS app origin, set `APP_PERMISSION` to `https://your-actual-host/*`, and replace `optional_host_permissions` in `extension/manifest.json` with that one exact host pattern. Reload the extension and pair again. Keep `APP_URL` aligned with the real hosted app origin. Do not replace the optional list with a wildcard host or `<all_urls>`.

## Record a real submitted application

1. Apply using the employer's normal flow yourself.
2. On the successful submission page, open the extension and choose **Read this application page**.
3. Review and correct the real employer, role and original public job URL. Query strings and fragments are removed so email addresses, auth tokens and tracking parameters are not stored.
4. Review the actual job description. If the confirmation page lacks it, the server can use an accessible saved role with the same URL, company and title. Otherwise paste the genuine JD. A missing JD returns `CAPTURE_JD_REQUIRED` with no application/history changes; no substitute JD is generated.
5. Check that you reviewed the details and already submitted the application, then choose **Record my submitted application**.
6. Open or refresh the student workspace to see the application. A saved application advances to Applied. Later stages such as Interview are preserved. Retries reuse the application and history without duplicate events.

A detection message is best-effort evidence, not proof that an employer accepted the application. Every capture still requires explicit student confirmation. Some employer confirmation pages omit all job information; manual reviewed capture remains available. LinkedIn pages, browser/internal URLs, HTTP employer URLs, local/private-address hostnames, IP literals, URLs with credentials and non-default ports are rejected. No logged-in LinkedIn scraping is used. Custom ATS domains support manual capture.

## Connection and privacy controls

- Pairing is available only to an authenticated, enabled student from the configured same-app Origin. A code has 256 bits of entropy, lasts five minutes, is used once and is bound to the exact extension ID. New pending codes invalidate old pending codes. At most ten codes can be created per hour.
- The server stores SHA-256 hashes of pairing secrets and capture tokens. A token is bound to its student, extension origin and installation ID, expires after thirty days, and is accepted only by capture. It cannot become an app session or select another student/role. At most five live device connections and one hundred new captures per student per rolling day are allowed.
- Tokens live in extension-local storage restricted to `TRUSTED_CONTEXTS`. App cookies, OAuth tokens, sessions, page form answers, passwords and resume files are never copied. Job evidence stays in popup memory until reviewed; confirmation text is reduced to a boolean.
- **Revoke** in Browser connections immediately invalidates that token. A disabled/deleted student also cannot capture. **Forget local connection** deletes the local token; revoke in the web app to invalidate the server record too.
- The API accepts exact registered `chrome-extension://<id>` origins and bounded JSON only. CORS is never `*` and never grants credentials. The extension fetches with `credentials: omit`, rejects redirects and has no external-message bridge.
- An atomic capture receipt and the existing workspace transaction preserve account checks, snapshots, application locks and stage history. Both the student capture ID and a canonical URL/company/title fingerprint prevent duplicates. A reused capture ID with changed details is rejected.

## Integration and checks

The operational tables are included in migration `0006`, and `BrowserCapturePanel` is mounted only in the authenticated student workspace at `#browser-connections`. The six public placement entities remain intact.

Routes are `POST /api/browser-capture/pairings`, `POST /devices` for a strict-Origin list, `DELETE /devices/:id`, and extension-only `POST /pair` and `POST /capture` with explicit OPTIONS handlers. The extension supplies no account ID, role override or application stage.

Run `npm test -- tests/browser-capture-store.test.ts tests/browser-capture-boundaries.test.ts tests/browser-capture-extension.test.ts`. The tests cover code expiry/single use, exact extension/account binding, hashing, token expiry/revocation, private URLs, missing JD, duplicate history and rollback. Extension extraction needs a human walkthrough on real submission pages after installing. Browser observation was unavailable during implementation, so installation and page detection are not claimed as a live browser demonstration.

Official API references used: [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions), [storage access levels](https://developer.chrome.com/docs/extensions/reference/api/storage), [Manifest V3 security](https://developer.chrome.com/docs/extensions/develop/migrate/improve-security).
