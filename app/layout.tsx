import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import "./mobile.css";
import { ThemeProvider } from "../components/ui/theme-provider";
import Notifications from "../components/ui/notifications";
import { isDatabaseDataMode } from "../lib/data-mode";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

import { PLATFORM_NAME, PLATFORM_DESCRIPTION } from "../lib/config";

export const metadata: Metadata = {
  metadataBase: new URL("https://hub.nvcore.com.br"),
  openGraph: {
    siteName: "NV Hub",
    images: [{ url: "/brand/hub/og-v3.jpg", width: 1200, height: 630, alt: "NV Hub" }],
  },
  twitter: { card: "summary_large_image", images: ["/brand/hub/og-v3.jpg"] },
  title: PLATFORM_NAME,
  description: PLATFORM_DESCRIPTION,
};

const sidebarPreferenceStorageKey = isDatabaseDataMode
  ? "nv-hub-ui-storage-v1"
  : "hub-power-ponto-storage";

const uiPreferenceBootstrap = `
try {
  const theme = localStorage.getItem("hub-theme");
  const dark = theme === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : theme !== "light";
  document.documentElement.classList.toggle("dark", dark);
} catch {
  document.documentElement.classList.add("dark");
}
try {
  const persisted = JSON.parse(localStorage.getItem(${JSON.stringify(sidebarPreferenceStorageKey)}) || "null");
  document.documentElement.dataset.sidebarCollapsed = String(persisted?.state?.isSidebarCollapsed === true);
} catch {
  document.documentElement.dataset.sidebarCollapsed = "false";
}
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html
      lang="pt-BR"
      data-sidebar-collapsed="false"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script id="ui-preference-bootstrap" nonce={nonce} dangerouslySetInnerHTML={{ __html: uiPreferenceBootstrap }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <ThemeProvider>
          {children}
          <Notifications />
        </ThemeProvider>
      </body>
    </html>
  );
}
