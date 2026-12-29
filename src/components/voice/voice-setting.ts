"use client";

import { useSyncExternalStore } from "react";

/**
 * The voice assistant's two switches, kept on this device (localStorage), so each phone or computer
 * decides for itself. Settings changes them; the mic button follows at once.
 */
export type VoiceSetting = "enabled" | "speak";

const KEYS: Record<VoiceSetting, string> = { enabled: "case-check:voice", speak: "case-check:voice-speak" };
/** Off until turned on; answers are read aloud unless that is turned off. */
const DEFAULTS: Record<VoiceSetting, boolean> = { enabled: false, speak: true };
const EVENT = "case-check:voice-setting";

function read(setting: VoiceSetting): boolean {
  try {
    const v = window.localStorage.getItem(KEYS[setting]);
    return v === null ? DEFAULTS[setting] : v === "1";
  } catch {
    return DEFAULTS[setting];
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useVoiceSetting(setting: VoiceSetting): boolean {
  return useSyncExternalStore(subscribe, () => read(setting), () => DEFAULTS[setting]);
}

export function setVoiceSetting(setting: VoiceSetting, on: boolean) {
  try {
    window.localStorage.setItem(KEYS[setting], on ? "1" : "0");
  } catch {
    // Private mode without storage: the switch lasts for this page only.
  }
  window.dispatchEvent(new Event(EVENT));
}
