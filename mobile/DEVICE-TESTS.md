# Android device test log

Date: 31 October 2026. This log records actual Android execution separately from browser-only checks. The original v1.0.x observations below are retained as history; see **v1.1.0 follow-up** for the current build.

## Device and build

- Separate audit AVD: `Placement_Audit`, ADB serial `emulator-5580`.
- Android 17 / API 37, x86_64, 16 KB system image.
- Test viewport: 720 x 1280 physical pixels, density 320 (360 CSS-pixel width).
- Chrome 145.0.7632.218.
- Initial signed release APK: `com.jasondsouza.placement`, version **1.0.1 / code 2**, minimum API 24, target API 36. Updated during testing to **1.0.2 / code 3** with the same upload key.
- No personal AVD, account, snapshot or userdata was copied. No physical phone is connected.
- Website source and production configuration remain unchanged. No commit, push or deployment.

## Recorded checks

| Check | Result and evidence |
| --- | --- |
| Native emulator startup | Passed. The new device booted after free space increased. First boot took approximately 101 seconds. |
| Signed APK installation | Passed: Android package installer returned `Success`. |
| Installed package/version | Passed: Android package manager reports the expected package, version code 2, version 1.0.1 and SDK levels. |
| Native app cold start | Passed: Android launched `com.jasondsouza.placement/.MainActivity`. Initial software-rendered launch took 6,790 ms. After switching the test environment to hardware graphics, a later cold launch took 2,868 ms. These are individual observations, not a performance benchmark. |
| Official Browser plugin handoff | Passed: Android resumed Chrome's `org.chromium.chrome.browser.customtabs.CustomTabActivity`. |
| Hosted page actually loaded on Android | Passed: on-device Chrome reported the intended HTTPS origin, path `/`, title `Placement — Your next big move`, and heading `YOUR NEXTBIG MOVE.`. Ready state was `complete`. |
| Android page width | Passed on the loaded public page: viewport width 360, document width 360. No horizontal overflow on that page. |
| Chrome first-run setup | Continued without adding a device account. A fresh Chrome installation can show its own setup before the website. |
| First-boot stability | An environment issue was observed: Chrome showed an ANR dialog. The device event log also contained startup ANRs for Play Store, Google Play services, TTS, telephony and settings. The host had about 1.1 GB free RAM at inspection. This is not established as a Placement defect. |
| Environment recovery | Restarted only this audit emulator using the laptop GPU and a 720x1280 framebuffer. The separate visible emulator window is available for the user's sign-in. Further stability checks are pending. |
| Google account sign-in | User completed sign-in in the emulator and confirmed the dashboard was visible. An on-device check then confirmed `/dashboard/student`, title `Student workspace`, all five section links, and the text command bar. No credentials or OAuth codes were collected. |
| Signed-in dashboard layout | Passed at 360px: viewport and document widths were both 360. All expected section IDs were present. MediaRecorder/getUserMedia and Blob-download browser APIs were available; API presence is not an end-to-end voice or PDF test. |
| Tab close / launcher return | A confirmed app launch returned to `MainActivity` and displayed the launcher successfully once. Other attempts returned to Android Home because the app process had died. This check is not accepted as reliably passing. |
| Native WebView crash | **Unresolved blocker.** The device event log reports a native crash in `com.jasondsouza.placement`, `SIGILL` / `ILL_ILLOPN`. The native stack enters `libwebviewchromium.so` through `WV.rg1.onTrimMemory` and Android's memory-trim dispatch. The device provider is Android System WebView **145.0.7632.218**. No JavaScript or Java exception identifies an application-code cause; the precise native cause is not established. |
| v1.0.2 update | Passed: streamed APK update returned `Success`; package manager confirms code 3 / version 1.0.2. The browser's existing data was retained. |
| Rotation, larger text, dark system | The batched launcher-only capture was attempted, but its foreground guard refused to capture another screen after the process disappeared. Settings were restored. These checks remain unverified. |
| Network loss and recovery | Pending. |
| Signed-in dashboard and file/voice flows | Pending account sign-in and feature-specific checks. No new private email classification, real application submission, outreach or invitations were performed for this test run. |

## Privacy during the sign-in step

The user selected the emulator for account checks and completed website sign-in themselves. Screen inspection, navigation automation, rotation and connectivity changes pause during credential/consent entry.

The official Play Store page for Android System WebView was opened as the next diagnostic step for the native crash. Play Store requires a separate sign-in. The user has been asked to handle sign-in and update the free component, or report that no update is offered / the update is blocked. **Do not infer that an update has fixed the crash until it is reproduced and retested.** No vendor update or native crash fix has been verified yet.

Local emulator diagnostics and public-screen captures are under ignored `.android-test/`. Account credentials, cookies and OAuth codes must not be copied into the test report or chat.

## Outstanding acceptance checks

1. Confirm the signed-in dashboard loads and remains usable after app/tab close, Back, resume and rotation.
2. Verify student navigation and the Student/TPO/Company shortcuts retain server-side role restrictions.
3. Check profile form controls and sample CV upload, review/edit, resume preview and PDF/text downloads. Avoid saving synthetic information over a real profile.
4. Check voice permission/cancel behavior and a non-sensitive recording only with the user's action. The current emulator was launched with audio disabled; live microphone transcription needs audio input enabled or a phone check.
5. Check Scout and application-workspace controls without submitting real applications or contacting anyone.
6. Verify Gmail connection status and review controls. Any new private inbox processing must stay within the account owner's authorization.
7. Test offline error presentation and recovery on the isolated device, then restore connectivity.
8. Recheck Android runtime errors after the environment has settled. Record any reproducible app defect separately from emulator/system-app timeouts.

This remains a partial device test until these checks have recorded results. It does not establish complete Android feature parity.

## Impeccable UI/UX pass

The user requested Impeccable during device testing. Its native Android, Operate and craft-floor guidance was read. Its context launcher could not initialize its external cache; existing PRODUCT.md / DESIGN.md and the implemented mobile launcher supplied context instead. Website files were not changed.

Local launcher refinements in v1.0.2:

- Removed the decorative eyebrow and excess introductory spacing so workspace choices appear sooner.
- Used a fixed rem type scale, semantic color variables and the existing paper/ink/lime identity.
- Replaced text arrows with a consistent SVG symbol.
- Added an expanded-width two-column arrangement and all four safe-area insets.
- Increased the privacy control to Android's 48px minimum; other controls remain at least 52px high.
- Added announced opening feedback and disabled controls while Browser.open is pending; errors remain retryable.
- Kept system-bar icons in the light-launcher scheme.

Three new regression checks failed before these changes (48px target, compact workspace placement, pending feedback) and passed afterward. Current results are **2 destination tests + 18 browser/public checks**, all passing. Native screenshots and final visual acceptance of v1.0.2 remain blocked by the WebView crash; browser captures are not presented as Android proof.

Current signed artifacts:

- AAB: 3,008,552 bytes; SHA-256 `E3F50EDF1677B3F3DDAF5C7FCE1EA667F0232D847DD0EF77205B23B2B667399E`.
- APK: 3,165,034 bytes; SHA-256 `E9C983AF5639F5630F4F5E14F8AB1E5963EE229AC2A9229A2A59DE454C1448DB`.
- Gradle bundle/APK build and release lint passed (warnings remain). AAB signature matches the existing upload key, APK signature verifies, and bundled HTML/JS/CSS match the tested files.

These historical v1.0.2 artifacts were not fully device validated at that point.

## v1.1.0 follow-up

Current package: `com.jasondsouza.placement`, version **1.1.0 / code 4**, target API 36. Same upload key as prior builds. The installed package manager confirms this version on the audit emulator.

- Replaced the generic Browser plugin with a locally registered Capacitor plugin backed by Google's Android Browser Helper **2.7.4**. It requests a Trusted Web Activity for the five fixed Placement destinations, with safe browser fallback on unverified origins.
- Removed automatic browser opening on activity creation. Theme/rotation restoration no longer deliberately launches another browser page; the user chooses a workspace.
- Native destination policy: **3 JVM tests passed**, with no errors/failures. A positive URL regression failed before the policy was implemented. Launcher/browser suite: **19 checks passed** on this build with the native bridge stubbed, plus **2 destination tests**. The destination tests were rerun successfully during this continuation.
- Release AAB/APK and lint built successfully; lint warnings remain. Fresh verification confirms the AAB uses the existing key and contains the native plugin plus TWA library. Packaged HTML/JS/CSS hashes match the tested `www` files. APK signing certificate matches the published association.
- User updated Android System WebView personally. The active provider is now **156.0.8078.47**, replacing 145.0.7632.218. No new repeat of the earlier SIGILL crash was recorded in this continuation. This does not establish a vendor root cause or prove all lifecycle cases fixed.
- Current 2 GB audit device ran out of memory: Android recorded `LOW_MEMORY` exits for both Placement's WebView renderer and Chrome, including Chrome before the public page completed loading. A forced memory-trim test could not run because the app process had already exited. These are not accepted as passing lifecycle checks.
- Actual native chooser captures completed at 360px portrait width, landscape, 1.3 system font scale and dark system mode. Landscape uses the two-column layout; larger text can scroll. All test settings were restored. These screenshots depict the local chooser, not account-only website workflows.
- Android Browser Helper successfully handed off to Chrome on device. The first student entry landed on `/signin`; the prior account session is no longer active. Fresh account testing has not been performed in this continuation.
- User approved publishing only the invisible verification file. Vercel production deployment `dpl_A1tdaRuuiqqWrLy52hARHEo7sLMX` is READY. All 467 source hashes returned by the old deployment's source tree matched local files; 38 omitted test/fixture files were recovered from the identical deployed commit. Only `public/.well-known/assetlinks.json` was added. No mobile files, signing files or emulator data were included; no Git commit/push.
- Public association endpoint: HTTP **200**, JSON content type, no redirect, expected package/certificate. Google's Digital Asset Links API confirms **`linked: true`**.
- Restarted the same audit emulator with **3 GB RAM** without clearing its data. An initial early-boot launcher attempt still lost its renderer; a retry after boot settled remained usable. This does not establish stability on a low-memory phone.
- **Toolbar removal verified on Android:** public `/` and `/signin` fully loaded, visible, viewport/document width 360, with no Chrome address toolbar in actual screenshots. Chrome showed its own first-launch “Running in Chrome” disclosure; its Got it action dismissed that notice. No verification bypass flags were used.
- **Navigation/lifecycle subset passed:** home → same-origin sign-in → Android Back to home → Back to local chooser. The Student shortcut then reopened sign-in full-screen. App process ID stayed **5918** during these checks.
- **Updated WebView regression passed in this bounded check:** while Chrome was foreground and Placement remained background, `am send-trim-memory ... BACKGROUND` completed; the same Placement PID remained alive and no new `am_crash` event for Placement appeared. The earlier SIGILL did not recur in this check. Broader low-memory and account acceptance remain open.
- Post-deployment public checks passed: home, privacy, sign-in and association return HTTP 200. All three unauthenticated dashboard routes include Next.js's streamed `/signin` redirect and refresh marker in their HTTP 200 streams. The visible native student entry reaches sign-in; this is not authenticated TPO/company testing.

Public-screen proof (ignored local diagnostics): `native-fullscreen-settled.png`, `native-signin-fullscreen.png` and `native-reopen-fullscreen.png` in `.android-test/`. The first image includes Chrome's one-time disclosure; the latter images show it dismissed. These images contain public pages only.

Current signed artifacts:

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `app-release.aab` | 3,936,610 | `700D8A16DC6A428AC4E15B420DA9B32CE5BFFD6DB3470FE1C195D84AD9C5E6C6` |
| `app-release.apk` | 4,132,472 | `2D39601448F74B404ABF3BDEAE6F1758D30751B589E0572209D5B36CDDD44DDE` |

Current app signing fingerprint: `EF:F4:C6:97:01:86:B4:AE:1B:C4:65:28:92:40:25:29:48:54:8F:B7:1B:B0:21:B1:EB:72:DF:2B:5C:0A:C2:F5`. This is a public certificate fingerprint. Google Play-delivered builds also need the Play app-signing fingerprint in the domain association.

The signed Android update is built, and website verification is live. Complete account/voice/file feature parity remains unverified; no private email classification, profile writes, application submission, outreach or invitations were performed during this continuation.

## v1.2.0 follow-up — 3 November 2026

Final signed release: **1.2.0 / code 5**, same package, target API 36 and existing upload key. See [Android 1.2.0 notes](ANDROID-1.2.0.md) for final artifact checksums, detailed fixes and release verification.

- Full application tests: **134 suites / 1,274 tests passed**. Production build and targeted lint passed. **25** CV/voice fixture browser checks, **15** launcher browser checks and **6** launcher unit tests pass. Voice/transcription/share APIs were stubbed; actual browser PDF download/opening were exercised.
- Android APK/AAB build and release lint passed, with existing nonblocking warnings. Both signatures verify against the existing key; both archives' launcher HTML/JS/CSS match the tested files, and the explicit SystemBars CSS-inset configuration is packaged.
- The first native inspection exposed the local header overlapping the system status bar. The launcher now uses Capacitor's injected insets with `env()` fallbacks. A computed-padding regression failed before correction and passed afterward; actual corrected screenshots confirm the header no longer overlaps. Secondary footer actions remain accessible by scrolling on short screens.
- The corrected APK installed as an update without clearing data. Package manager confirms **1.2.0 (5)**. Selecting Student offline, returning, force-stopping and relaunching retained **Continue to Student** and left the local chooser foreground. No automatic browser launch occurred on restoration. Network was deliberately disabled for this test, so this does not claim authenticated dashboard or offline website functionality.
- The audit emulator's Wi-Fi/mobile/airplane values were restored to **1 / 1 / 0** and its test app/browser processes and emulator were closed afterward. No personal device was modified.
- Approved hosted CV/voice fixes are live in production deployment `dpl_AaKnWawUeFwBdW63nqFKwkrqdKUj`. All 11 reviewed source/test hashes match local tested files; nine public release checks pass. Android association remains unchanged. No mobile/signing/emulator files were deployed, and no repository commit or push was made.

Physical microphone, Android share sheet and complete signed-in Google/Gmail/CV workflows remain separate acceptance checks. This pass did not access private inbox contents, call real AI providers, send outreach or submit applications. Earlier low-memory and WebView observations above are not erased by this bounded launcher verification.
