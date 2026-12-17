import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { backendEnv } from "@/lib/backend/server";
import { signOut } from "./login/actions";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Case check", template: "%s · Case check" },
  description: "Camera inspection for cases and pallets on automated palletizing and depalletizing lines (prototype).",
  appleWebApp: { capable: true, title: "Case check", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b0b0d",
  colorScheme: "dark",
};

const NAV = [
  { href: "/capture", label: "Camera" },
  { href: "/results", label: "Dashboard" },
  { href: "/checks", label: "Saved checks" },
  { href: "/pallets", label: "Pallets" },
  { href: "/reports", label: "Reports" },
  { href: "/settings", label: "Settings" },
  { href: "/how-it-works", label: "How it works" },
] as const;

/** Sign in or out. Only looks for the session cookie (no call to the backend), so it's cheap. */
async function Account() {
  const jar = await cookies();
  if (!backendEnv()) return null;
  const signedIn = jar.getAll().some((c) => c.name.endsWith("amplifygen3.session_token") && c.value);
  const style = "rounded-full border border-hairline px-3 py-1.5 text-zinc-300 hover:bg-white/5";
  return signedIn ? (
    <form action={signOut}>
      <button type="submit" className={style}>
        Sign out
      </button>
    </form>
  ) : (
    <Link href="/login" className={style}>
      Sign in
    </Link>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <div aria-hidden className="backdrop" />
        <header className="sticky top-0 z-20 border-b border-hairline bg-background/70 backdrop-blur-xl print:hidden">
          <nav className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-1 px-4 py-3 text-sm">
            <Link href="/" className="mr-auto flex items-center gap-2 font-semibold tracking-tight">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/icon-192.png" alt="" width={24} height={24} className="size-6 rounded-md" />
              Case check
            </Link>
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="rounded-full px-3 py-1.5 text-zinc-300 hover:bg-white/5 hover:text-white">
                {n.label}
              </Link>
            ))}
            <Suspense fallback={null}>
              <Account />
            </Suspense>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
