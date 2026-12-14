import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Inter, Marcellus } from "next/font/google";
import { SessionProvider } from "@/components/SessionProvider";
import { AppShell } from "@/components/AppShell";
import { PwaProvider } from "@/components/Pwa";
import { THEME_COLOR } from "./manifest";
import "leaflet/dist/leaflet.css";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

// Display serif for headlines, the same face as the wordmark.
const marcellus = Marcellus({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-marcellus",
});

export const metadata: Metadata = {
  title: "Feasibility3D — Spill intelligence",
  description: "Every spill found, measured and recorded.",
  applicationName: "Feasibility3D",
  appleWebApp: { capable: true, title: "Feasibility3D", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${marcellus.variable}`}>
      <body className="min-h-screen antialiased">
        {/* Providers sit inside the boundary so their startup effects can't
            update context while the app shell is still hydrating (a cold
            first load otherwise hit React error #418). */}
        <Suspense fallback={null}>
          <PwaProvider>
            <SessionProvider>
              <AppShell>{children}</AppShell>
            </SessionProvider>
          </PwaProvider>
        </Suspense>
      </body>
    </html>
  );
}