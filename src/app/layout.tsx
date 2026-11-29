import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "@fontsource/anton/latin-400.css";
import "./globals.css";

// Matches the page background so the Android status bar blends with the app,
// and lets content use the full screen with safe-area padding.
export const viewport: Viewport = { themeColor: "#F4EFE6", viewportFit: "cover", width: "device-width", initialScale: 1 };

export const metadata: Metadata = {
  title: { default: "Meridian — Campus to career", template: "%s | Meridian" },
  description: "Student applications, tailored resumes, alumni discovery and campus hiring in one workspace.",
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
