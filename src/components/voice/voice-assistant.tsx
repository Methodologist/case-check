"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { isDemoPath } from "@/lib/demo-paths";
import { canRecord, loadSpeech, recordQuestion, SILENT_PEAK, SPEECH_MODEL_BYTES, transcribe, worthHearing, type Recorded, type Recording } from "@/lib/speech/speech-client";
import { useVoiceSetting } from "./voice-setting";

/**
 * Ask about your checks by voice: a mic button in the corner (once turned on in Settings). Tap it, ask,
 * and the answer appears and is read aloud. Speech is turned into text by the browser's own speech
 * recognition (Chrome, Edge and Safari) or, where it has none or it fails, on the device by a small speech
 * model (lib/speech); typing works everywhere. Answers are read aloud by the browser's own voice.
 */

type Turn = { role: "user" | "assistant"; text: string };
type AnswerLink = { label: string; href: string };
type Entry = Turn & { links?: AnswerLink[]; error?: boolean };
type Status = "idle" | "listening" | "hearing" | "transcribing" | "thinking";

/** The parts of the Web Speech API used here (Chrome and Safari still name it webkitSpeechRecognition). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onspeechstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

/**
 * Browsers built on Chrome's engine without Google's speech service behind it: they offer the API, but it fails
 * at once, before any microphone prompt, which reads as a blocked mic. Their name, to say why; null elsewhere.
 */
function noSpeechService(): string | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  const brands = (navigator as unknown as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands ?? [];
  // Opera on iPhone (OPT/) is Safari's engine underneath, with Apple's service: not listed.
  if (/\bOPR\//.test(ua) || brands.some((b) => /Opera/i.test(b.brand))) return "Opera";
  if ((navigator as unknown as { brave?: unknown }).brave) return "Brave";
  if (/\bVivaldi\//.test(ua)) return "Vivaldi";
  return null;
}

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined" || noSpeechService()) return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this site. Allow it in the browser's site settings, or type instead.",
  "service-not-allowed": "Speech recognition isn't allowed here. Type your question instead.",
  "audio-capture": "No microphone was found. Type your question instead.",
  network: "Speech recognition needs a connection. Type your question instead.",
};

/** Errors from the browser's own speech service that mean the service failed, not the microphone or the speaker. */
const SERVICE_FAILED = new Set(["service-not-allowed", "network", "language-not-supported"]);

/** What Whisper writes for sounds without words ("[BLANK_AUDIO]", "(wind blowing)"), left out. */
const noWords = (text: string) => text.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();

/** Words of this app the small speech model mishears ("Which pellets need review?"). */
const ourWords = (text: string) => text.replace(/\b([Pp])ell?ets?\b/g, (w, p: string) => `${p}allet${w.endsWith("s") ? "s" : ""}`);

const mb = (bytes: number) => Math.round(bytes / 1e6);

export function VoiceAssistant() {
  const enabled = useVoiceSetting("enabled");
  const speak = useVoiceSetting("speak");
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [heard, setHeard] = useState("");
  const [typed, setTyped] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const recording = useRef<Recording | null>(null);
  const finalText = useRef("");
  const listRef = useRef<HTMLDivElement>(null);
  /** The browser's own service failed once here: questions are turned into text on the device from then on. */
  const [serviceFailed, setServiceFailed] = useState(false);
  /** Bytes of the speech model fetched so far, while it downloads (first use only). */
  const [download, setDownload] = useState<number | null>(null);
  const native = recognitionCtor() !== null && !serviceFailed;
  const local = !native && canRecord();
  const canListen = native || local;
  const noSpeech = noSpeechService();

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const say = useCallback(
    (text: string) => {
      if (!speak || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = navigator.language || "en-US";
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(u);
    },
    [speak],
  );

  const send = useCallback(
    async (question: string) => {
      const text = question.trim();
      if (!text) return;
      // Earlier turns (without failed ones) let follow-ups like "and yesterday?" make sense.
      const history: Turn[] = entries.filter((e) => !e.error).map(({ role, text }) => ({ role, text }));
      const turns = [...history, { role: "user" as const, text }].slice(-8);
      setEntries((list) => [...list, { role: "user", text }]);
      setStatus("thinking");
      setNotice(null);
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ turns, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
        const body = (await res.json().catch(() => ({}))) as { text?: string; links?: AnswerLink[]; error?: string };
        if (!res.ok || !body.text) throw new Error(body.error ?? "The assistant couldn't answer just now.");
        setEntries((list) => [...list, { role: "assistant", text: body.text!, links: body.links }]);
        say(body.text);
      } catch (e) {
        const message = e instanceof Error ? e.message : "The assistant couldn't answer just now.";
        setEntries((list) => [...list, { role: "assistant", text: message, error: true }]);
      } finally {
        setStatus("idle");
      }
    },
    [entries, say],
  );

  /** Asking with the device's own speech model: record until a pause, then turn it into text here. */
  const listenLocally = useCallback(async () => {
    if (status === "thinking" || status === "transcribing") return;
    if (status === "listening" || status === "hearing") {
      recording.current?.stop(); // tapping again ends it now
      return;
    }
    stopSpeaking();
    setNotice(null);
    setHeard("");
    // The model loads while the question is spoken (downloaded the first time only).
    let fetched = false;
    const ready = loadSpeech((bytes) => {
      fetched = true;
      setDownload(bytes);
    });
    ready.catch(() => {});
    let rec: Recording;
    try {
      setStatus("listening");
      rec = await recordQuestion(() => setStatus((s) => (s === "listening" ? "hearing" : s)));
    } catch (e) {
      setStatus("idle");
      const name = e instanceof DOMException ? e.name : "";
      setNotice(
        name === "NotAllowedError"
          ? "The microphone is blocked for this site. Allow it in the browser's site settings, or type instead."
          : name === "NotFoundError"
            ? "No microphone was found. Type your question instead."
            : "The microphone couldn't start. Try again, or type instead.",
      );
      return;
    }
    recording.current = rec;
    let got: Recorded | null;
    try {
      got = await rec.done;
    } catch {
      got = null;
    } finally {
      recording.current = null;
    }
    const audio = got && worthHearing(got) ? got.audio : null;
    if (!audio) {
      setStatus("idle");
      setNotice(
        got && got.peak < SILENT_PEAK
          ? "The microphone sent only silence. Check it isn't muted and that the browser uses the right one (the mic icon in the address bar), then try again."
          : "I didn't hear anything. Tap the mic, ask, then pause: it sends when you stop talking. Or type below.",
      );
      return;
    }
    setStatus("transcribing");
    try {
      await ready;
      setDownload(null);
      const text = ourWords(noWords(await transcribe(audio)));
      setStatus("idle");
      if (text) void send(text);
      else setNotice("I didn't catch any words. Tap the mic and try again, or type below.");
    } catch (e) {
      setStatus("idle");
      setDownload(null);
      const why = e instanceof Error ? e.message : String(e);
      setNotice(`${fetched ? "The speech model couldn't be loaded" : "Your words couldn't be made out here"} (${why.slice(0, 120)}). Type your question instead.`);
    }
  }, [send, status, stopSpeaking]);

  const listen = useCallback(() => {
    if (!native) {
      if (local) void listenLocally();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor || status === "thinking") return;
    if (status === "listening" || status === "hearing") {
      // Tapping again ends it now; onend sends what was heard.
      recognition.current?.stop();
      return;
    }
    stopSpeaking();
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    finalText.current = "";
    let failed = false;
    setHeard("");
    setNotice(null);
    r.onspeechstart = () => setStatus((s) => (s === "listening" ? "hearing" : s));
    r.onresult = (e) => {
      let interim = "";
      let done = "";
      for (let i = 0; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript ?? "";
        if (e.results[i].isFinal) done += piece;
        else interim += piece;
      }
      // Everything heard so far: Safari, and Chrome when stopped by a tap, may never mark the last words final.
      finalText.current = `${done}${interim}`;
      setHeard(`${done}${interim}`);
    };
    r.onerror = (e) => {
      if (e.error === "aborted") return;
      failed = true;
      const fallBack = () => {
        // The device's own model takes over; the tap that started this has passed, so the next one starts it.
        setServiceFailed(true);
        setNotice("This browser's speech service didn't start. Tap the mic again: your question will be turned into text on this device instead.");
      };
      if (SERVICE_FAILED.has(e.error) && canRecord()) return fallBack();
      setNotice(
        e.error === "no-speech"
          ? "I didn't hear anything. Check that this site may use the microphone, then tap the mic and speak."
          : (MIC_ERRORS[e.error] ?? "The microphone stopped. Try again, or type instead."),
      );
      // "Blocked" with no refusal on record: the browser's speech service failed, not the mic (some browsers have none).
      if (e.error === "not-allowed" && navigator.permissions) {
        navigator.permissions
          .query({ name: "microphone" as PermissionName })
          .then((p) => {
            if (p.state === "denied") return;
            if (canRecord()) fallBack();
            else setNotice("This browser's speech recognition didn't start. Type your question instead, or use Chrome, Edge or Safari to speak it.");
          })
          .catch(() => {});
      }
    };
    r.onend = () => {
      recognition.current = null;
      setStatus((s) => (s === "listening" || s === "hearing" ? "idle" : s));
      setHeard("");
      const q = finalText.current.trim();
      if (q) void send(q);
      else if (!failed) setNotice("I didn't catch any words. Tap the mic, ask, then pause: it sends when you stop talking. Or type below.");
    };
    recognition.current = r;
    setStatus("listening");
    try {
      r.start();
    } catch {
      setStatus("idle");
      setNotice("The microphone couldn't start. Try again, or type instead.");
    }
  }, [native, local, listenLocally, send, status, stopSpeaking]);

  // Keep the newest answer in view.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [entries, heard]);

  // Leaving the page, closing the panel or turning the assistant off stops the mic and the voice.
  useEffect(() => {
    if (open && enabled) return;
    recognition.current?.abort();
    recording.current?.stop();
    // Cancelling ends the spoken line, whose onend clears "speaking".
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [open, enabled]);
  useEffect(
    () => () => {
      recognition.current?.abort();
      recording.current?.stop();
    },
    [],
  );

  if (!enabled || isDemoPath(path)) return null;

  const openAndListen = () => {
    setOpen(true);
    if (canListen) listen();
  };

  return (
    <div className="print:hidden">
      {open && (
        <section
          role="dialog"
          aria-label="Ask about your checks"
          className="panel fixed inset-x-2 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex max-h-[min(70vh,34rem)] flex-col gap-3 p-4 shadow-2xl sm:inset-x-auto sm:right-4 sm:w-[24rem]"
        >
          <header className="flex items-center gap-2">
            <h2 className="mr-auto font-semibold">Ask about your checks</h2>
            {speaking && (
              <button type="button" onClick={stopSpeaking} className="border border-hairline px-2 py-1 text-xs">
                Stop reading
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="px-2 py-1 text-lg leading-none text-zinc-400">
              ×
            </button>
          </header>

          <div ref={listRef} aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto text-sm">
            {entries.length === 0 && !heard && (
              <p className="text-zinc-400">
                {canListen ? "Tap the mic and ask, for example:" : "Type a question, for example:"} &ldquo;How did the line run last night?&rdquo; or
                &ldquo;Which pallets need review?&rdquo;
              </p>
            )}
            {entries.length === 0 && !heard && !native && (
              <p className="text-xs text-zinc-500">
                {noSpeech ? `${noSpeech} has no speech service of its own` : "This browser's speech service isn't available"}
                {local
                  ? `, so spoken questions are turned into text on this device. The first one downloads a speech model (about ${mb(SPEECH_MODEL_BYTES)} MB), which the browser keeps.`
                  : ", so questions are typed here. Chrome, Edge and Safari can take spoken questions."}
              </p>
            )}
            {entries.map((e, i) => (
              <div key={i} className={e.role === "user" ? "self-end bg-white/10 px-3 py-2" : "self-start px-1 py-1"}>
                <p className={e.error ? "text-amber-400" : e.role === "user" ? "text-zinc-200" : "text-foreground"}>{e.text}</p>
                {e.links && e.links.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    {e.links.map((l) => (
                      <Link key={l.href} href={l.href} className="text-sky-300 underline underline-offset-2">
                        {l.label}
                      </Link>
                    ))}
                  </p>
                )}
              </div>
            ))}
            {heard && <p className="self-end px-3 py-2 text-zinc-400 italic">{heard}…</p>}
            {!heard && (status === "listening" || status === "hearing") && (
              <p className="text-sky-300">{status === "hearing" ? "Hearing you…" : "Listening: ask your question, then pause."}</p>
            )}
            {status === "transcribing" && (
              <p className="text-zinc-400">
                {download !== null
                  ? `Getting the speech model ready, first time only: ${mb(download)} of about ${mb(SPEECH_MODEL_BYTES)} MB…`
                  : "Making out your words…"}
              </p>
            )}
            {status === "thinking" && <p className="text-zinc-400">Looking it up…</p>}
          </div>

          {notice && <p className="text-xs text-amber-400">{notice}</p>}

          <form
            className="flex gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              const q = typed;
              setTyped("");
              // Safari reads aloud only after a tap has started speech once: an empty line here, inside the tap.
              if (speak && "speechSynthesis" in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
              void send(q);
            }}
          >
            <input
              value={typed}
              onChange={(ev) => setTyped(ev.target.value)}
              maxLength={500}
              placeholder="Or type a question"
              aria-label="Question"
              disabled={status === "thinking"}
              className="min-w-0 flex-1 border border-zinc-700 bg-zinc-900 px-2 py-2 text-sm"
            />
            <button type="submit" disabled={status === "thinking" || !typed.trim()} className="bg-foreground px-3 text-sm font-medium text-background disabled:opacity-50">
              Ask
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={open ? (canListen ? listen : () => setOpen(false)) : openAndListen}
        aria-label={status === "listening" || status === "hearing" ? "Stop listening" : open && canListen ? "Ask by voice" : "Ask about your checks"}
        aria-pressed={status === "listening" || status === "hearing"}
        disabled={status === "thinking" || status === "transcribing"}
        className={`fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full shadow-xl transition-colors disabled:opacity-60 ${
          status === "listening" || status === "hearing" ? "animate-pulse bg-red-500 text-white" : "bg-sky-500 text-white hover:bg-sky-400"
        }`}
      >
        <MicIcon />
      </button>
    </div>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
