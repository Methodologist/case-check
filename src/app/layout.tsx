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
  description: "Camera inspection for shipping cases before and after palletizing (prototype).",
  appleWebApp: { capable: true, title: "Case check", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#18181b",
};

const NAV = [
  { href: "/capture", label: "Camera" },
  { href: "/results", label: "Line data" },
  { href: "/pallets", label: "Pallets" },
  { href: "/checks", label: "Saved checks" },
  { href: "/how-it-works", label: "How it works" },
] as const;

/** Sign in or out. Only looks for the session cookie (no call to the backend), so it's cheap. */
async function Account() {
  const jar = await cookies();
  if (!backendEnv()) return null;
  const signedIn = jar.getAll().some((c) => c.name.endsWith("amplifygen3.session_token") && c.value);
  const style = "rounded-md px-3 py-1.5 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900";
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="border-b border-zinc-200 print:hidden dark:border-zinc-800">
          <nav className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-1 px-4 py-3 text-sm">
            <Link href="/" className="mr-auto font-semibold tracking-tight">
              Case check
            </Link>
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className="rounded-md px-3 py-1.5 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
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
