import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getSignedIn } from "@/lib/backend/server";
import { twoFactorOn } from "@/lib/backend/two-factor";
import { CONTACT_COLUMNS, KEY_COLUMNS, toAccessKey, toAlertContact } from "@/lib/checks/settings";
import { lineNames } from "@/lib/plc/lines";
import { LINE_PROFILE_COLUMNS, type LineProfile, toLineProfile } from "@/lib/plc/profile";
import { SettingsClient } from "./settings-client";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Settings</p>
        <h1 className="text-3xl font-semibold tracking-tight">Sign-in, alerts, lines and access</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Two-factor sign-in for your account, who is emailed when a check fails, the PLC each line hands its results to, and the keys that let an assistant or another system read your checks.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <SignedInOnly />
      </Suspense>
    </main>
  );
}

async function SignedInOnly() {
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/settings" className="underline">
          Sign in
        </Link>{" "}
        to change settings.
      </p>
    );
  }
  const [keys, contacts, twoFactor, lines, pallets] = await Promise.all([
    user.db.from("api_keys").select(KEY_COLUMNS).order("created_at", { ascending: false }).limit(100),
    user.db.from("alert_contacts").select(CONTACT_COLUMNS).order("created_at").limit(100),
    twoFactorOn(),
    user.db.from("line_profiles").select(LINE_PROFILE_COLUMNS).order("line").limit(100),
    user.db.from("pallets").select("label").order("created_at", { ascending: false }).limit(500),
  ]);
  if (keys.error || contacts.error) {
    return <p className="text-red-700 dark:text-red-400">Settings couldn&apos;t be loaded. Try again in a moment.</p>;
  }
  return (
    <SettingsClient
      initialKeys={(keys.data ?? []).map(toAccessKey)}
      initialContacts={(contacts.data ?? []).map(toAlertContact)}
      twoFactor={twoFactor}
      // Lines are an add-on: if their table can't be read, the rest of the page still works.
      initialLines={lines.error ? null : (lines.data ?? []).map(toLineProfile).filter((l): l is LineProfile => l !== null)}
      lineNames={lineNames((pallets.data ?? []) as { label: string }[])}
    />
  );
}
