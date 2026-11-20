# Placement Android launcher

Mode: Operate. Platform: Android via Capacitor. Scope: the locally bundled launcher only; hosted pages and backend remain unchanged.

Keep the existing paper, ink and lime identity, arrow mark, content and five destinations. Use system text, a compact heading, clear primary/outlined/text actions, at least 48 CSS pixels (dp in this WebView) for every control, and spacing that keeps the three workspace shortcuts easy to reach on a phone. Larger text may scroll; it must never clip.

Use semantic surface/text/outline/error variables. The launcher stays light and system bar icons must remain readable even when Android uses dark appearance. Respect all four safe-area insets. Landscape/expanded width may place the workspace group beside the introduction.

Opening a destination must announce progress, prevent duplicate launches, and restore enabled controls on success or failure. Keep the existing retry message and destination origin allowlist. No new permissions, providers, account writes, invitations, outreach or paid services.

Verify with failing regression checks first, followed by one batched Android review of portrait, landscape, larger text and dark-system appearance. Allow one corrective confirmation pass. Keep the current package ID and upload key; increase the release code. Do not commit, push or deploy.
