# Android 1.2.0 — usability and recovery

Package: `com.jasondsouza.placement`. Version code: **5**. Retains the existing upload key and website identity. No repository commit or push; no new provider, subscription, Android permission or automatic AI call.

## Fixed

- Recording could continue while the dashboard was hidden. App switching and page hiding now stop microphone capture immediately and retain completed audio only in page memory for an explicit **Transcribe** action. A pending microphone request is cancelled; a stream granted later is immediately stopped. Returning does not restart recording.
- Voice service outages could display JSON parser errors or raw fetch failures. These now have readable retry/type instructions. Server-provided explanations and cancellation remain intact.
- Desktop PDF export could download a successful HTML sign-in response under a `.pdf` name. It now uses the same content-type/signature checks and 30-second deadline as phone export.
- The actual Android 17 audit emulator exposed a status-bar overlap in the local launcher. The launcher used only `env()` insets, ignoring Capacitor's injected `--safe-area-inset-*` values. It now consumes those values with browser `env()` fallbacks on all four sides, with an explicit CSS-inset configuration. A computed-layout regression reproduced the missing padding before the fix and now passes. See the installed Capacitor 8.6.0 SystemBars implementation and [official SystemBars guidance](https://capacitorjs.com/docs/apis/system-bars).

## Android improvements

- The local launcher remembers the last explicitly chosen Student, Placement team or Company shortcut. **Continue to …** is available after relaunch, with **Home**, privacy and all three workspaces still accessible. This preference is not an identity or proof of access; the hosted app still enforces authentication and role access. No browser opens automatically on startup or restoration. Blocked device storage does not break the launcher.
- The voice dialog displays elapsed recording time without announcing every timer tick to screen readers. Interruption notices explain what stopped and the available next step. Cancel and Type instead remain available.
- **Saved PDFs** near the top of the phone resume editor jumps to the saved-version selector and Save PDF, Open and Share controls. Desktop keeps its existing export layout.

## Verification

- Four added voice regressions failed before their controller fixes and passed afterward. Three focused suites / 25 tests pass; targeted lint passes.
- Four added browser cases failed before their fixes. All **25** CV/voice browser checks now pass with synthetic resumes, stubbed microphone/transcription/share APIs and real browser download/PDF opening.
- All **15** isolated launcher browser checks and **6** launcher unit tests pass, covering restoration, explicit navigation, failed launch recovery, 48px controls, rotation, overflow, system insets and 200% text.
- A stale downloads folder initially caused a false browser failure after the deliberate HTML regression. Each run now has a separate downloads folder; the fresh full browser rerun passed.

- Full application suite: **134 suites / 1,274 tests passed**. Android release APK/AAB and release lint built successfully. Existing Gradle/dependency/manifest warnings remain; lint has no release-blocking errors.
- AAB and APK signatures verify against the existing upload key. Package/target/version are `com.jasondsouza.placement` / API 36 / **1.2.0 (5)**. Both archives' HTML, JavaScript and CSS match the tested local launcher assets. Signing files are excluded from the packages.

| Artifact | Bytes | SHA-256 |
| --- | ---: | --- |
| `releases/1.2.0/placement-1.2.0.aab` | 3,936,953 | `7F1F8944E1C7C64AF83A86AB187C5B530C180CB031D7ACA443A60FA70639D988` |
| `releases/1.2.0/placement-1.2.0.apk` | 4,132,856 | `DE3ABFF9CFAC099C4F5413718FBC97025C4DFA23E98ABB7195CF34C42FF06DA6` |

The production build passed. Hosted deployment `dpl_AaKnWawUeFwBdW63nqFKwkrqdKUj` is **READY** on the existing production domains. All 11 reviewed source/test hashes match the tested local files. Nine public release checks passed, including role sign-in boundaries and the preserved Android association; anonymous dashboard-JavaScript inspection was explicitly skipped. No mobile/signing/emulator files were deployed and no repo push was performed.

The initial Android 1.2.0 package installed successfully on the audit emulator and exposed the status-inset issue. The corrected package rebuilt successfully; both final archives match the tested launcher assets and contain the explicit inset configuration. The table contains the corrected, final checksums.

## Native confirmation — 3 November 2026

- The final signed APK installed over the existing app without clearing its data. Android's package manager confirms version **1.2.0 / code 5**, minimum API 24 and target API 36.
- Actual screenshots from `Placement_Audit` / Android 17 show the launcher header clear of the status bar after correction. The earlier screenshot reproduced the overlap. Evidence is in ignored `.android-test/native-1.2.0-final-launcher.png` and `native-1.2.0-restored-launcher.png`.
- With only the audit emulator's network disabled, selected Student, returned to the local launcher, force-stopped the app and relaunched it. Its accessibility hierarchy and screenshot confirm **Continue to Student**, all role choices and Home. The local launcher remained foreground; it did not automatically open a browser. This establishes preference persistence and restoration, not authenticated dashboard access or successful offline website loading.
- The emulator's original Wi-Fi/mobile/airplane settings (**1 / 1 / 0**) were restored. The app/browser test processes and audit emulator were closed to free host memory. No account data was cleared. No private inbox reads, real audio, provider requests, application writes or outreach were used.
- The first final-package install attempt encountered a still-booting emulator. After waiting for `sys.boot_completed=1`, installation succeeded; no package change was needed.

Hardware microphone, Android share sheet and account-only workflows still require physical-device acceptance. Synthetic voice/share tests and this native-launcher check do not establish complete device feature parity or universal low-memory stability. Previous WebView/low-memory limitations remain documented in DEVICE-TESTS.md.
