# Placement Android domain verification

The user approved publishing this single verification file on 31 October 2026. Deployment `dpl_A1tdaRuuiqqWrLy52hARHEo7sLMX` is **READY**. The public endpoint returns HTTP 200 with `application/json; charset=utf-8` and no redirect; Google's Digital Asset Links check returns **`linked: true`** for the package and certificate below. No file was copied into the local website source, and nothing was committed or pushed.

Chrome can hide its address bar in a Trusted Web Activity after the website verifies the Android app's identity. Serve `assetlinks.json` at:

`https://placement-student-demo-jasondsouza27s-projects.vercel.app/.well-known/assetlinks.json`

Requirements: public HTTPS, HTTP 200, JSON content type, no authentication, and no redirect. The JSON contains only the app package name and a public signing-certificate fingerprint. It does not contain the private upload key, its password, API keys or account data.

The fingerprint was obtained from the actual signed APK. It covers the locally installed build. **Before Google Play distribution**, also add the Google Play **app-signing certificate** fingerprint from Play Console; the upload certificate alone does not cover a build re-signed by Google Play.

This verification adds no visible page or design change. Publication uses the unchanged production website commit `51aba08106a5a5170c7a6bf8bda4288f2f9f57e0` plus `public/.well-known/assetlinks.json`. Existing source hashes were checked against the production deployment. The mobile folder, emulator data and private signing files are excluded from the website deployment.

Without successful verification, Chrome retains the address bar. Google consent and other external origins may still show browser controls, as they are outside the Placement domain. No verification bypass is included in the release build.

On-device verification completed on 31 October 2026: the fully loaded public home page and `/signin` display without Chrome's address toolbar. Same-origin navigation, Android Back to the local launcher and reopening the Student shortcut were checked. Chrome may show its own one-time “Running in Chrome” disclosure; it is not an address toolbar.

References: [Chrome Trusted Web Activity overview](https://developer.chrome.com/docs/android/trusted-web-activity), [Digital Asset Links integration](https://developer.chrome.com/docs/android/trusted-web-activity/integration-guide).
