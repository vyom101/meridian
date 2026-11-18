import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "@fontsource/anton/latin-400.css";
import "./globals.css";

// Matches the page background so the Android status bar blends with the app,
// and lets content use the full screen with safe-area padding.
export const viewport: Viewport = { themeColor: "#EAE7DC", viewportFit: "cover", width: "device-width", initialScale: 1 };

export const metadata: Metadata = {
  title: { default: "Placement — Your next big move", template: "%s | Placement" },
  description: "Your applications, career tools and placement network, connected in one AI workspace.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <a href="#main" className="sr-only z-50 rounded bg-card p-3 focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
