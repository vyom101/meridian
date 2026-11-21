# Placement for Android

This standalone Capacitor Android project opens the existing hosted Placement site through Google's Trusted Web Activity launcher. Chrome hides its address toolbar only after the site verifies the app's signing certificate; otherwise it safely retains browser controls. The browser handles Google sign-in and Gmail consent; cookies are not copied into an embedded WebView. This build needs an internet connection.

Package ID: `com.jasondsouza.placement`. It must remain the same for future updates to the same Play listing. Confirm that the package ID is available before creating a listing.

## Development

Install Node 22+, Android Studio/JDK 21 and Android SDK 36. From this folder run `npm ci`, `npm test`, and `npm run sync`. Open `android/` in Android Studio or use the Gradle wrapper. The web launcher is bundled locally; no development `server.url` is configured.

Run `npm run test:browser` for launcher regression checks in an isolated Edge profile; `npm run test:browser:public` also checks public hosted mobile entry points. See [AUDIT.md](AUDIT.md) for the feature comparison, verification boundaries and remaining device checks.

## Signing

The release upload key (`signing/placement-upload.jks`) and its password (`signing/placement-upload.private.json`) are private files excluded from Git. Keep a secure backup of both. The same upload key is needed for future releases. Do not upload them to the repository or share the password in chat. On this Windows machine, run `./scripts/bundle-release.ps1` to create signed bundle/APK artifacts and run release lint, then `./scripts/verify-bundle.ps1` to check the AAB's signature, package and target. The signed release `.aab` is produced at `android/app/build/outputs/bundle/release/app-release.aab`. The installable test APK is at `android/app/build/outputs/apk/release/app-release.apk`.

Browser tab and Google sign-in behavior should be checked on a real Android device before publishing. Play Console review and account requirements are separate from building the bundle.

Current local build: **1.3.0 / version code 6**. Starting the app opens Placement's home address straight away. The site sends a signed-in person to their own dashboard (student, placement team or company, or onboarding if the profile isn't finished) and shows the public page to anyone signed out, so the app never guesses a workspace. This happens once per app start: pressing back from the site shows the local launcher with **Open Placement** and the privacy policy rather than reopening the browser in a loop. Version 1.2.0's remembered-workspace button ("Continue to …") and the three role shortcuts were removed, because a remembered choice could open the wrong workspace. Native code still accepts only the five configured HTTPS destinations and uses Android Browser Helper 2.7.4.

Versioned outputs: [signed AAB](releases/1.3.0/placement-1.3.0.aab), [installable APK](releases/1.3.0/placement-1.3.0.apk) and [SHA-256 checksums](releases/1.3.0/SHA256SUMS.txt). These copies are ignored by Git. See [Android 1.2.0](ANDROID-1.2.0.md) for the previous pass's fixes and verification. Toolbar removal was confirmed on loaded home/sign-in pages in the prior audit-emulator pass.

Because the app opens the live site, website changes reach it without a new Android release. Recent ones: phone tabs (each bottom tab shows only its own sections), Edit profile and Sign out in the ☰ menu, 44px touch targets, and 30-day sign-ins so reopening the app doesn't ask you to sign in again. A new Android build is needed only for launcher, icon, package or signing changes.

See [website-verification/README.md](website-verification/README.md) for domain verification and the additional Google Play app-signing certificate needed for Play-delivered builds. Google consent and other external domains can still show browser controls. See [DEVICE-TESTS.md](DEVICE-TESTS.md) for actual device evidence; complete account, voice and file workflows remain partially tested.
