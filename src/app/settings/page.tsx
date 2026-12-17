import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getSignedIn } from "@/lib/backend/server";
import { CONTACT_COLUMNS, KEY_COLUMNS, toAccessKey, toAlertContact } from "@/lib/checks/settings";
import { SettingsClient } from "./settings-client";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Settings</p>
        <h1 className="text-3xl font-semibold tracking-tight">Alerts and access</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Who is emailed when a check fails, and the keys that let an assistant or another system read your checks.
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
  const [keys, contacts] = await Promise.all([
    user.db.from("api_keys").select(KEY_COLUMNS).order("created_at", { ascending: false }).limit(100),
    user.db.from("alert_contacts").select(CONTACT_COLUMNS).order("created_at").limit(100),
  ]);
  if (keys.error || contacts.error) {
    return <p className="text-red-700 dark:text-red-400">Settings couldn&apos;t be loaded. Try again in a moment.</p>;
  }
  return <SettingsClient initialKeys={(keys.data ?? []).map(toAccessKey)} initialContacts={(contacts.data ?? []).map(toAlertContact)} />;
}
