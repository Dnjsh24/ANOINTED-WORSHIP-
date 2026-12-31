import type { Metadata, Viewport } from "next";
import { WoolyProvider } from "@/components/wooly/wooly-provider";
import { headers } from "next/headers";
import "./globals.css";
import "./website-theme.css";
import { websiteThemePrepaint } from "./website-theme-preference";
import { WebsiteThemeToggle } from "@/components/website-theme-toggle";
import { PwaRegister } from "@/components/pwa-register";
import { WebsiteWebVitals } from "@/components/website-web-vitals";
import { isDesktopRuntime } from "@/lib/desktop/runtime";

const siteUrl = new URL("https://anointed-worship-app.vercel.app");

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: {
    default: "Sunday Setlist",
    template: "%s | Sunday Setlist",
  },
  description: "Private worship team management for setlists, songs, schedules, and ministry communication.",
  applicationName: "Sunday Setlist",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/sunday-setlist-favicon-v2.ico" },
      { url: "/sunday-setlist-favicon-v2-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/sunday-setlist-favicon-v2-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/sunday-setlist-favicon-v2.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: "/sunday-setlist-apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "Sunday Setlist",
    description: "Private worship team management for setlists, songs, schedules, and ministry communication.",
    url: "/",
    siteName: "Sunday Setlist",
    images: [
      {
        url: "/brand/sunday-setlist-og.png",
        width: 1200,
        height: 630,
        alt: "Sunday Setlist logo",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Sunday Setlist",
    description: "Private worship team management for setlists, songs, schedules, and ministry communication.",
    images: ["/brand/sunday-setlist-og.png"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Sunday Setlist",
  },
};

export const viewport: Viewport = {
  themeColor: isDesktopRuntime() ? "#8b5cf6" : undefined,
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // A per-request CSP nonce is injected by Proxy. Reading headers opts the
  // private application shell into dynamic rendering so Next can attach it to
  // framework scripts instead of requiring unsafe-inline.
  const requestHeaders = await headers();
  const isWebsite = !isDesktopRuntime();

  return (
    <html
      lang="en"
      className="h-full antialiased"
      data-website={isWebsite ? "" : undefined}
      suppressHydrationWarning={isWebsite}
    >
      {isWebsite && (
        <head>
          <script nonce={requestHeaders.get("x-nonce") ?? undefined} dangerouslySetInnerHTML={{ __html: websiteThemePrepaint }} />
        </head>
      )}
      <body className="min-h-full bg-[#0d0d10] text-white">
        <PwaRegister enabled={!isDesktopRuntime()} />
        {process.env.NEXT_PUBLIC_MEASURE_WEB_VITALS === "1" && <WebsiteWebVitals />}
        <WoolyProvider enabled={process.env.WOOLY_TUTORIAL_ENABLED === "1" && !isDesktopRuntime()}>
          {children}
          {isWebsite && <WebsiteThemeToggle placement="public" />}
        </WoolyProvider>
      </body>
    </html>
  );
}
