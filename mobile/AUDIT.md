# Android feature and bug audit

Audit date: 31 October 2026. Initial audited Android release: **1.0.1 (version code 2)**; current local update: **1.1.0 (version code 4)**. Historical results below remain labeled with their original versions.

## Verdict

The Android project is a Capacitor launcher that opens the hosted website through Google's Trusted Web Activity helper, with a Custom Tab fallback. It does not bundle a second implementation of the dashboards. Student, TPO and company pages use the website's existing authentication, database and agent services. Website updates therefore appear in the app without rebuilding its launcher.

**Full Android feature parity has not been verified.** The shared web features are present in the implementation, but signed-in Android workflows still need a device check. The desktop capture extension does not run in this Android app. Offline workspaces, native push notifications, Android share intake and native background tracking have not been implemented.

**Device follow-up:** Google sign-in and the student dashboard were confirmed in the earlier emulator session. The user updated System WebView to 156.0.8078.47; native chooser rotation, larger text and dark-system captures now complete. The 2 GB emulator recorded low-memory exits. After restarting it with 3 GB and letting boot settle, loaded home/sign-in pages displayed without the address toolbar; internal navigation, Back, reopening and one background memory-trim check passed. The v1.1.0 release has 21 browser/destination checks and 3 native URL-policy unit tests recorded, plus signed build verification. The public association is live and Google reports `linked: true`. Full account/voice/file acceptance remains incomplete. See [DEVICE-TESTS.md](DEVICE-TESTS.md) for current hashes and evidence.

Website UI/backend source and production records were not edited. With explicit approval, the same deployed website source plus one public Android verification JSON file was deployed. Local tracked website files remain untouched; no commit or push.

## Verification levels

- **Public check:** exercised against the hosted website in a fresh browser at a mobile viewport. No account session was used.
- **Shared web implementation:** confirmed in source and reached through the same hosted application. This does not establish successful Android execution.
- **Device check required:** depends on Android browser permissions, file handling, sign-in or lifecycle behavior.
- **Unavailable:** not implemented by the current Android package.

## Feature comparison

| Website feature | Android implementation and verification |
| --- | --- |
| Landing page and privacy policy | Public check passed at 360px width; no horizontal overflow. |
| Student, TPO and company entry points | Launcher has all three shortcuts. Exact URLs passed the launcher tests. Unauthenticated hosted visits redirect to sign-in. |
| Google sign-in and role access | Shared web implementation. The sign-in action is present on the public page. Custom Tabs use a browser rather than an embedded OAuth WebView. Actual Google consent, session persistence and role redirects need a device check. |
| Manual onboarding, edit profile and college-sharing choice | Shared web implementation in the existing onboarding form and profile API. Save/reload needs a signed-in device check. |
| Import an existing PDF/DOCX CV | Shared web implementation: file picker, local text extraction, explicit consent to Groq, editable review before Save. Android document-picker and memory behavior need a device check with non-sensitive sample files. |
| Real job discovery and student eligibility/match explanations | Shared web implementation through Job Explorer and the existing job services. No separate mobile provider or API key is needed. Live results remain subject to the website's provider availability. |
| Save roles and open employer application pages | Shared web implementation. External employer application pages open through the browser; they are not automatically submitted by the app. |
| Application stages, notes, contacts, deadlines, interview details and history | Shared web implementation in the application workspace. Signed-in create/edit/reload behavior needs a device check. |
| GitHub evidence and role-specific CV generation | Shared web implementation using the existing server services, evidence checks and draft cache. No new AI request was made using a real student's profile during this audit. |
| Edit CV drafts and save resume versions | Shared web implementation in Resume Editor. Android keyboard and save behavior need a device check. |
| PDF and text CV export; exact submitted resume version | Shared web implementation. The browser handles Blob downloads. Download, open and file location must be checked on Android; a native export/share plugin is not included. |
| Scout company/startup search and published contacts | Shared web implementation. Same Scout agent, search providers, evidence checks and published Email/LinkedIn links as the website. No new production discovery was run. |
| Alumni search using the user's college | Shared web implementation, including profile-derived college matching. The launcher does not hard-code a college. |
| Read-through central data lake and discovery write-back | Shared server implementation. It is not a local phone database. No production data-lake mutation was performed for this audit. |
| Text commands on all three dashboards | Shared web implementation via the command bar and existing command endpoint. |
| Voice commands | Shared web implementation using browser recording/transcription and browser dictation fallback. Chrome/another supporting browser owns the microphone permission. Recording, consent, transcription and draft insertion need a device check. Native speech recognition is not added. |
| Connect/disconnect Gmail | Shared web implementation using Google's browser consent flow and the existing server integration. No real Gmail access was performed during this audit. |
| Gmail sync, AI review and manual email resolution | Shared web implementation, including Resolve email. Check these with an account on a device. The Android package does not add a new Gmail worker or change tracking boundaries. |
| Foreground automatic Gmail checks | Existing website code checks every minute while the page is visible, subject to its busy/connection state. Android background suspension can stop browser timers. This is not a native background service. |
| Desktop browser capture and device pairing management | The pairing/management page is reachable, and already paired laptop captures can appear in the shared account. **The Chrome/Edge desktop extension does not execute on Android.** |
| Automatic capture of applications submitted on this phone or in other apps | **Unavailable.** No Android share receiver, page capture or cross-app application monitor is implemented. |
| TPO student progress, application funnel and college-scoped access | Shared web implementation. The existing sharing/tenant checks remain server-side. Requires an authorized TPO account for device testing. |
| TPO campus drives and outreach management | Shared web implementation through Campus Workspace. Create/update workflows need an authorized device check. No invitations or outreach were sent. |
| TPO/company semantic candidate matching and placement intelligence | Shared web implementation through Candidate Matching and Placement Intelligence panels. Embeddings and analysis run on the server, not on the phone. Authorized signed-in device checks remain. |
| Company jobs, candidate pipeline and campus relationships | Shared web implementation through Company Jobs, candidate views and Campus Workspace. Requires an authorized company account for device testing. |
| LinkedIn, GitHub, email and employer links | Rendered by the same website. Browser/installed-app routing and returning to Placement need a device check. |
| Branded Android icon and locally bundled launcher | Included in the Android project and release artifacts. The launcher is local; the workspaces require a connection. |
| Offline dashboards, local data synchronization or offline CV generation | **Unavailable.** No offline workspace or queued local writes. |
| Native push notifications/background inbox monitoring | **Unavailable in the Android package.** Any existing server-side Gmail automation operates independently; this build does not create a schedule or push subscription. |
| Android App Links and Android Share-to-Placement | **Unavailable.** No verified App Link or share receiver is registered in the manifest. Browser URLs remain usable. |

## Current fixes and verification

The Privacy policy target increased from 16px to the current 48px minimum. The Impeccable pass retained the paper/ink/lime identity, tightened spacing, added consistent SVG arrows, an expanded-width two-column layout, safe-area insets and opening feedback. The three workspace controls fit the ordinary portrait view; larger text remains scrollable.

Automatic opening on activity creation was removed so restoring the launcher does not intentionally open another browser page. The custom native plugin restricts destinations to the same five canonical HTTPS URLs. Google's Android Browser Helper 2.7.4 requests verified full-screen browsing and retains safe browser controls on unverified origins.

| Check | Current evidence |
| --- | --- |
| Destination tests | 2 passed, 0 failed; rerun during the continuation. |
| Launcher browser tests | 12 passed, plus 7 public-hosted-page checks. Native bridge is stubbed; these are not Android account tests. |
| Native URL policy tests | 3 JVM tests passed, zero failures/errors; red/green regression recorded. |
| Release build and lint | Signed AAB/APK built; release lint passed with warnings. |
| Signatures and packaged files | AAB and APK signatures verified against the existing upload key. Native plugin/TWA classes included; HTML/JS/CSS hashes match tested files. No private signing/environment files in the AAB. |
| Installed update | Android package manager confirms version 1.1.0 / code 4, target API 36. |
| Native launcher UI | Actual portrait, landscape, 1.3 system text and dark-system captures completed; settings restored. |
| Domain verification | Public HTTPS 200 JSON without redirect; Google Digital Asset Links returns `linked: true`. |
| Address toolbar removal | Actual loaded `/` and `/signin` pages display without the Chrome address toolbar. Widths are 360/360. No verification bypass used. |
| Back, reopen, bounded memory-trim check | Passed on the 3 GB audit device after boot settled. Same Placement PID remained alive and no new Placement crash event appeared. |
| Account-only workflows | Earlier user sign-in/student dashboard confirmed; current session expired. Fresh account, voice, files and authorized TPO/company flows remain incomplete. |
| Repository state | No tracked website edits, commit or push. Production deployment adds only the separately approved verification JSON to unchanged website source. |

Run from `mobile/`: `npm test`, `npm run test:browser:public`, `npm run sync`, `./scripts/bundle-release.ps1`, and `./scripts/verify-bundle.ps1`. Native unit tests run from `android/` with `./gradlew.bat testReleaseUnitTest` and JDK 21. Diagnostics and emulator state stay in ignored `.android-test/`.

## Current signed artifacts

- [AAB for Play upload](releases/1.1.0/placement-1.1.0.aab): 3,936,610 bytes; SHA-256 `700D8A16DC6A428AC4E15B420DA9B32CE5BFFD6DB3470FE1C195D84AD9C5E6C6`.
- [Installable APK](releases/1.1.0/placement-1.1.0.apk): 4,132,472 bytes; SHA-256 `2D39601448F74B404ABF3BDEAE6F1758D30751B589E0572209D5B36CDDD44DDE`.

See [domain verification](website-verification/README.md) before Google Play distribution: Play-delivered builds also need Google's app-signing certificate fingerprint. Chrome can show a one-time “Running in Chrome” disclosure; external origins such as Google consent may retain browser controls.

## Device limits and remaining acceptance

The separate `Placement_Audit` emulator uses Android 17 / API 37, x86_64, a 16 KB system image, and a 720x1280 screen. No personal emulator was copied or wiped. The user performed credential/consent steps personally. No physical phone was tested.

The original System WebView 145 provider recorded a SIGILL crash in the memory-trim path. The user updated it to 156.0.8078.47. That crash did not recur in the bounded memory-trim retest. Low-memory exits still occurred on the 2 GB emulator and during early startup at 3 GB; stability on a low-memory phone is not established. See [DEVICE-TESTS.md](DEVICE-TESTS.md) for the history and actual evidence.

Remaining checks:

1. Repeat Google sign-in, authorized role routing, sign-out and authenticated resume in this build.
2. Use non-sensitive CV files to verify Android picker, import review, keyboard editing, PDF/text downloads and opening exports. Do not overwrite the real profile with fixtures.
3. Verify microphone permission/cancel/denial and a non-sensitive voice command. This emulator was launched without audio input.
4. Check Scout and application workspace actions without unintended submissions or outreach.
5. Check Gmail sync/review/resolution only within the account owner's authorization. No new private inbox classification was performed in this continuation.
6. Verify campus drives, outreach edits, candidate matching and placement insights with authorized TPO/company accounts. No invitations or outreach were sent.
7. Check offline error handling and recovery, then restore connectivity. Dashboards require internet.
8. Test longer sessions and memory pressure on a physical phone. A passing public-page check does not establish complete Android feature parity.
