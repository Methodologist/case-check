"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { layerPattern } from "@/lib/results/patterns";
import type { CheckKind, Finding } from "@/lib/results/types";
import {
  assessAim,
  FIXED_CAMERA_START,
  STILL_CAMERA_START,
  stepAutoCapture,
  stepFixedCamera,
  stepStillCamera,
  stillCameraStatus,
  type AutoCaptureState,
  type FixedCameraState,
  type StillCameraState,
} from "@/lib/vision/aim";
import { signalOf } from "@/lib/records/export";
import { loadCartonModel, ModelMissingError } from "@/lib/vision/carton-model";
import { preloadOpenCv } from "@/lib/vision/cv-client";
import { DEFAULT_MARKER_MM } from "@/lib/vision/markers";
import { caseName } from "./case-name";
import { AimChecklist, AimOverlay } from "./aim-overlay";
import { CartonOverlay } from "./carton-overlay";
import { PalletPicker, savedSteps, usePallets } from "./pallet-picker";
import { checkPhoto, PATTERN, type PhotoCheck } from "./photo-check";
import { resumeRun, startRun, stepSaved, VerificationBar, type VerifyRun } from "./verification-bar";
import { stepLabel, type Face } from "@/lib/records/verification";
import { palletBase, savedPallets, sessionKey, sessionsOf } from "@/lib/checks/pallets";
import { sameLine } from "@/lib/plc/profile";
import { PlcBadge, useLineProfiles } from "./plc-badge";
import type { LinePallet } from "@/lib/records/types";
import { canvasJpeg, layoutOf, overallVerdict, shrinkJpeg, toSavedInput } from "./save";
import { useAimAssist } from "./use-aim-assist";
import { SAVED_PHOTO_QUALITY, SAVED_PHOTO_SIDE } from "@/lib/checks/saved";
import { CheckBadge } from "@/components/verdict";
import { CodeList } from "@/components/code-list";
import { casesWithoutCode } from "@/lib/checks/codes";
import { FocusFrame } from "@/components/focus-frame";
import { focusOfCheck } from "@/lib/checks/focus";

const MODES: { kind: CheckKind; label: string; hint: string }[] = [
  { kind: "case", label: "One case", hint: "Top of the case, straight down, with marker 0 lying flat on it." },
  {
    kind: "layer",
    label: "A layer",
    hint: "Straight down from above, with corner markers 0-3 in view (clockwise from the top-left, at the height of the layer's top).",
  },
  { kind: "pallet", label: "Finished pallet", hint: "One side at a time, the whole stack in frame." },
];

type CheckState = { status: "checking" } | { status: "done"; check: PhotoCheck } | { status: "error"; message: string };

interface Shot {
  id: number;
  kind: CheckKind;
  url: string;
  width: number;
  height: number;
  takenAt: string;
  auto: boolean;
  check: CheckState;
  /** Layer number, for layer photos. */
  layer: number | null;
  /**
   * The photo as checked, kept so it can be saved: already the saved photo (upright, SAVED_PHOTO_SIDE, JPEG),
   * so Re-check on the saved page scores the very image the camera page did.
   */
  blob: Blob;
  save: SaveState;
  /** The pallet picked when the photo was taken, if any. */
  palletId: string | null;
  /** Taken unattended (fixed camera or once movement stops) while signed in: saved as soon as it's checked and drawn. */
  autoSave: boolean;
  /** Which side of the pallet, for a side photo taken as a step of the guided sequence. */
  side: Face | null;
  /** The guided sequence's run and step this photo was for, if any. */
  step: { run: number; index: number } | null;
}

/** An unattended camera: keep only this many photos on the page so memory stays flat. */
const FIXED_KEEP = 20;

/**
 * When the photo is taken. "auto": every few seconds while lined up. "still": once movement has
 * stopped and the view is lined up, then not again until something moves. "fixed": one per case
 * as it arrives. "still" and "fixed" run unattended: photos save straight away when signed in.
 */
type CaptureMode = "manual" | "auto" | "still" | "fixed";
const CAPTURE_MODES: { value: CaptureMode; label: string }[] = [
  { value: "manual", label: "When I press the button" },
  { value: "auto", label: "Automatically, every few seconds while lined up" },
  { value: "still", label: "Once movement stops and it is lined up for 1 second" },
  { value: "fixed", label: "Fixed camera: one per case as it arrives" },
];

/** `kept`: this photo retook a step, but the one it replaces couldn't be removed, so both are saved. */
type SaveState = { status: "idle" } | { status: "saving" } | { status: "saved"; id: string; kept?: boolean } | { status: "error"; message: string };

/** Whether this browser can save checks: the server has a backend and photo storage, and we're signed in. */
type SessionState = { backend: boolean; signedIn: boolean } | null;

type ModelState = "loading" | "ready" | "missing" | "error";
/** Known once the first photo is checked: the damage model loads alongside the carton model. */
type DamageModelState = "unknown" | "ready" | "missing" | "error";

function checkError(e: unknown): string {
  if (e instanceof ModelMissingError) return e.message;
  return e instanceof Error ? `The check failed: ${e.message}` : "The check failed.";
}

type CameraState = { status: "off" } | { status: "starting" } | { status: "on" } | { status: "error"; message: string };

function describeError(e: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "The live camera needs a secure (https) page. Use the button below to take a photo with the camera app.";
  }
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError") return "Camera permission was refused. Allow it in the browser's site settings and try again.";
    if (e.name === "NotFoundError") return "No camera was found on this device.";
    if (e.name === "NotReadableError") return "The camera is in use by another app.";
  }
  return "The camera could not be started.";
}

export function CaptureClient() {
  const [camera, setCamera] = useState<CameraState>({ status: "off" });
  const [shots, setShots] = useState<Shot[]>([]);
  const [model, setModel] = useState<ModelState>("loading");
  const [damageModel, setDamageModel] = useState<DamageModelState>("unknown");
  const [markerMm, setMarkerMm] = useState(DEFAULT_MARKER_MM);
  const [pallet, setPallet] = useState<LinePallet | null>(null);
  const [verifyRun, setVerify] = useState<VerifyRun | null>(null);
  // The run as it is now, for a save that finishes after the photo was taken (which photo a retake replaces).
  const verifyRef = useRef<VerifyRun | null>(null);
  useEffect(() => {
    verifyRef.current = verifyRun;
  }, [verifyRun]);
  const runCounter = useRef(0);
  /**
   * Start a pallet's sequence at the first step, then carry it on from the photos already saved to it once they are
   * known: unless a photo was taken in the meantime, which that run then keeps.
   */
  const beginRun = useCallback((p: LinePallet, layers: number) => {
    const fresh = startRun(p, layers, ++runCounter.current);
    setVerify(fresh);
    savedSteps(p.id).then(
      (checks) => {
        if (!checks.length) return;
        setVerify((v) => (v && v.run === fresh.run && v.done.every((d) => d === null) ? resumeRun(p, layers, fresh.run, checks) : v));
      },
      () => {}, // not known: it starts at the first step, as before
    );
  }, []);
  /**
   * Picking a pallet (or carrying on with one) starts its guided sequence straight away when its number of layers is
   * known; otherwise the sequence asks for it. Stable: the pallets hook keeps the first one it is given.
   */
  const choosePallet = useCallback(
    (p: LinePallet | null) => {
      setPallet(p);
      // The same pallet picked again keeps the sequence it has.
      if (p && p.layersPlanned && !p.finishedAt && verifyRef.current?.palletId !== p.id) beginRun(p, p.layersPlanned);
    },
    [beginRun],
  );
  // The sequence belongs to the pallet it started on: picking another (or none) ends it.
  const verify = verifyRun && verifyRun.palletId === pallet?.id ? verifyRun : null;
  const verifyStep = verify && verify.at < verify.steps.length ? verify.steps[verify.at] : null;
  // The sequence decides what the next photo is: a layer from above, or one side. Signed out (nothing is saved, so no
  // pallet or sequence), a photo is checked as a layer from above.
  const kind: CheckKind = verifyStep?.kind ?? "layer";
  const layerNo = verifyStep?.kind === "layer" ? verifyStep.layer : 1;
  const [captureMode, setCaptureMode] = useState<CaptureMode>("manual");
  const unattended = captureMode === "still" || captureMode === "fixed";
  const fixedRef = useRef<FixedCameraState>(FIXED_CAMERA_START);
  const stillRef = useRef<StillCameraState>(STILL_CAMERA_START);
  const [stillStatus, setStillStatus] = useState<string | null>(null);
  /** Shots already sent by auto-save, so a redraw doesn't save twice. */
  const autoSavedRef = useRef(new Set<number>());
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextId = useRef(1);
  const urlsRef = useRef<string[]>([]);
  const autoRef = useRef<AutoCaptureState>({ readySince: null, lastShotAt: -Infinity });
  /** Each shot's "What it found" canvas, saved alongside the photo. */
  const overlaysRef = useRef(new Map<number, HTMLCanvasElement>());
  const [session, setSession] = useState<SessionState>(null);
  const palletsApi = usePallets(!!session?.signedIn, choosePallet);
  // The picked pallet's line, if it has a PLC profile: its newest result is shown as the PLC would get it.
  const lineProfiles = useLineProfiles(!!session?.signedIn);
  const lineProfile = pallet ? (lineProfiles.find((l) => sameLine(l.line, palletBase(pallet.label))) ?? null) : null;
  const newestForPallet = shots[0] && pallet && shots[0].palletId === pallet.id ? shots[0] : null;
  const plcSignal = newestForPallet?.check.status === "done" ? signalOf(overallVerdict(newestForPallet.check.check)) : null;
  const signalScreen = lineProfile ? `/line?line=${encodeURIComponent(lineProfile.line)}` : pallet ? `/line?pallet=${encodeURIComponent(pallet.id)}` : "/line";

  // Which pallet of its session this is (the 4th one is Pallet 4), for the counter by the shutter.
  const groups = useMemo(() => savedPallets(palletsApi.pallets ?? []), [palletsApi.pallets]);
  const group = pallet ? groups.find((g) => g.pallets.some((p) => p.id === pallet.id)) : undefined;
  const run = group && pallet ? sessionsOf(group.pallets).find((x) => x.id === sessionKey(pallet)) : undefined;
  const palletNo = run ? run.pallets.findIndex((p) => p.id === pallet!.id) + 1 : null;
  const savedForPallet = pallet ? shots.filter((x) => x.palletId === pallet.id && x.save.status === "saved").length : 0;

  /** Finish this pallet and start the next of its line; a running sequence starts over for the new one. */
  async function nextPallet() {
    if (!pallet) return;
    const layers = verify ? verify.steps.filter((x) => x.kind === "layer").length : null;
    const next = await palletsApi.finishAndNext(pallet);
    // With its layers known, picking it has already started its sequence.
    if (next && !next.layersPlanned && layers) setVerify(startRun(next, layers, ++runCounter.current));
  }

  useEffect(() => {
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((s: SessionState) => setSession(s), () => setSession(null));
  }, []);

  const { reading, error: liveError } = useAimAssist(videoRef, camera.status === "on");
  const aim = useMemo(() => (reading ? assessAim(reading, kind) : null), [reading, kind]);

  // Start downloading the model and OpenCV straight away, so the first photo doesn't wait for them.
  useEffect(() => {
    preloadOpenCv();
    loadCartonModel().then(
      () => setModel("ready"),
      (e) => setModel(e instanceof ModelMissingError ? "missing" : "error"),
    );
  }, []);

  // Stop the camera and free photo memory when leaving the page.
  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  async function startCamera() {
    setCamera({ status: "starting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no getUserMedia");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamera({ status: "on" });
    } catch (e) {
      setCamera({ status: "error", message: describeError(e) });
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera({ status: "off" });
  }

  function updateCheck(id: number, check: CheckState) {
    setShots((s) => s.map((x) => (x.id === id ? { ...x, check } : x)));
  }

  async function addShot(taken: Blob, takenWidth: number, takenHeight: number, auto = false) {
    const id = nextId.current++;
    const shotKind = kind;
    const shotMarkerMm = markerMm;
    const shotLayer = layerNo;
    const shotPallet = pallet?.id ?? null;
    // A step of the guided sequence is saved as soon as it's checked: that's what moves it on.
    const shotStep = verify && verifyStep && shotPallet ? { run: verify.run, index: verify.at } : null;
    const shotSide = verifyStep?.kind === "pallet" ? verifyStep.face : null;
    const autoSave = !!session?.signedIn && ((auto && unattended) || shotStep !== null);
    // The photo is checked as it will be saved, not at the camera's own size: scores near a limit move with the
    // smallest change to the picture, so checking one copy and saving another let a Re-check disagree with the
    // first check. If this browser can't redraw it, it is checked as taken (and shrunk when saved).
    const { blob, width, height } = await shrinkJpeg(taken, SAVED_PHOTO_SIDE, SAVED_PHOTO_QUALITY).catch(() => ({ blob: taken, width: takenWidth, height: takenHeight }));
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);
    // Unattended, drop the oldest photos (never one still saving) so the page doesn't grow forever.
    const dropped = new Set<number>();
    if (unattended) {
      for (const old of shotsRef.current.slice(FIXED_KEEP - 1)) {
        if (old.save.status === "saving") continue;
        dropped.add(old.id);
        URL.revokeObjectURL(old.url);
        overlaysRef.current.delete(old.id);
        autoSavedRef.current.delete(old.id);
      }
    }
    setShots((s) => [
      {
        id,
        kind: shotKind,
        layer: shotKind === "layer" ? shotLayer : null,
        url,
        width,
        height,
        takenAt: new Date().toISOString(),
        auto,
        check: { status: "checking" },
        blob,
        save: { status: "idle" },
        palletId: shotPallet,
        autoSave,
        side: shotKind === "pallet" ? shotSide : null,
        step: shotStep,
      },
      ...(dropped.size ? s.filter((x) => !dropped.has(x.id)) : s),
    ]);
    try {
      const check = await checkPhoto(blob, { kind: shotKind, markerMm: shotMarkerMm, layer: shotLayer });
      updateCheck(id, { status: "done", check });
      setModel("ready");
      const run = check.result.damage.status;
      if (run !== "skipped") setDamageModel(run === "ran" ? "ready" : run);
    } catch (e) {
      updateCheck(id, { status: "error", message: checkError(e) });
      if (e instanceof ModelMissingError) setModel("missing");
    }
  }

  function takePhoto(auto = false) {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    // Barely compressed: addShot encodes it once more, as it is saved.
    canvas.toBlob((b) => b && void addShot(b, canvas.width, canvas.height, auto), "image/jpeg", 0.95);
  }

  // Auto-capture: once everything has stayed lined up for a moment, take the photo. A fixed
  // camera takes one per case: it waits for the case to leave before the next can fire. Once
  // movement stops: one photo per still moment, then it waits for something to move.
  const takePhotoRef = useRef(takePhoto);
  const shotsRef = useRef(shots);
  useEffect(() => {
    takePhotoRef.current = takePhoto;
    shotsRef.current = shots;
  });
  useEffect(() => {
    const now = performance.now();
    const ready = !!aim?.ready;
    if (captureMode === "fixed") {
      const step = stepFixedCamera(fixedRef.current, ready, now);
      fixedRef.current = step.state;
      if (step.fire) takePhotoRef.current(true);
      return;
    }
    if (captureMode === "still") {
      if (!reading) return;
      const motion = reading.motion ?? null;
      const step = stepStillCamera(stillRef.current, ready, motion, now);
      stillRef.current = step.state;
      setStillStatus(stillCameraStatus(step.state, aim?.checks ?? [], motion));
      if (step.fire) takePhotoRef.current(true);
      return;
    }
    const step = stepAutoCapture(autoRef.current, captureMode === "auto" && ready, now);
    autoRef.current = step.state;
    if (step.fire) takePhotoRef.current(true);
  }, [aim, reading, captureMode]);

  function fromFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      void addShot(file, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  function removeShot(id: number) {
    overlaysRef.current.delete(id);
    setShots((s) => {
      const shot = s.find((x) => x.id === id);
      if (shot) URL.revokeObjectURL(shot.url);
      return s.filter((x) => x.id !== id);
    });
  }

  /** Removes the saved photo `old` that `now` retook, here and on the server; says so on `now` if it can't. */
  async function replaceSaved(old: string, now: string, setSave: (save: SaveState) => void) {
    const res = await fetch(`/api/checks/${old}?replacedBy=${now}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      for (const x of shotsRef.current) if (x.save.status === "saved" && x.save.id === old) removeShot(x.id);
    } else setSave({ status: "saved", id: now, kept: true });
  }

  async function saveShot(shot: Shot) {
    if (shot.check.status !== "done") return;
    const setSave = (save: SaveState) => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, save } : x)));
    setSave({ status: "saving" });
    try {
      // Already shrunk when taken (addShot), so the bytes saved are the bytes checked.
      const ready = shot.blob.type === "image/jpeg" && Math.max(shot.width, shot.height) <= SAVED_PHOTO_SIDE;
      const photo = ready ? { blob: shot.blob, width: shot.width, height: shot.height } : await shrinkJpeg(shot.blob, SAVED_PHOTO_SIDE, SAVED_PHOTO_QUALITY);
      const overlay = overlaysRef.current.get(shot.id);
      const found = overlay ? await canvasJpeg(overlay) : null;
      const form = new FormData();
      form.set("record", JSON.stringify(toSavedInput(shot, shot.check.check, photo)));
      form.set("photo", photo.blob, "photo.jpg");
      if (found) form.set("found", found, "found.jpg");
      const res = await fetch("/api/checks", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (res.status === 401) setSession((s) => (s ? { ...s, signedIn: false } : s));
      if (!res.ok || !body.id) throw new Error(body.error ?? `The server answered ${res.status}.`);
      setSave({ status: "saved", id: body.id });
      const step = shot.step;
      const id = body.id;
      const verdict = overallVerdict(shot.check.check);
      if (step) {
        // A retake replaces the step's photo: the earlier one is removed once this one is saved.
        const run = verifyRef.current;
        const earlier = run && run.run === step.run ? (run.done[step.index]?.id ?? null) : null;
        setVerify((v) => stepSaved(v, step.run, step.index, id, verdict));
        if (earlier && earlier !== id) void replaceSaved(earlier, id, setSave);
      }
    } catch (e) {
      setSave({ status: "error", message: e instanceof Error ? e.message : "The check couldn't be saved." });
    }
  }

  const live = camera.status === "on";
  // Signed in, photos are the steps of a pallet's sequence: the camera comes up when there is a step to take.
  const cameraWanted = (session !== null && !session.signedIn) || !!verifyStep;

  return (
    <div className="flex flex-col gap-6">
      {/* The camera keeps a phone-like width; checked photos below use the full page width. */}
      <div className="flex w-full max-w-3xl flex-col gap-6">
        <PalletPicker signedIn={!!session?.signedIn} kind={kind} pallet={pallet} api={palletsApi} />

        <VerificationBar
          pallet={pallet}
          signedIn={!!session?.signedIn}
          run={verify}
          onStart={(layers) => pallet && beginRun(pallet, layers)}
          onGo={(index) => setVerify((v) => (v ? { ...v, at: Math.max(0, Math.min(v.steps.length, index)) } : v))}
          onStop={() => setVerify(null)}
          busy={palletsApi.busy}
          onNext={() => void nextPallet()}
        />

        {!cameraWanted && session?.signedIn && (
          <p className="panel p-4 text-sm text-zinc-600 dark:text-zinc-400">
            {pallet ? "All steps taken. Tap one to retake it, or finish this pallet and start the next." : "Pick a pallet or start one: its steps and the camera appear here."}
          </p>
        )}
        {session && !session.signedIn && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Not signed in: each photo is checked as a layer from above, on this device, and nothing is saved.
          </p>
        )}

        {/* Hidden rather than removed, so a running camera keeps its video. */}
        <section className={`flex flex-col gap-3 ${cameraWanted ? "" : "hidden"}`}>
          <div
            className={`relative overflow-hidden bg-zinc-900 ring-4 transition-colors ${
              live && aim?.ready ? "ring-emerald-500" : "ring-transparent"
            }`}
            style={{ aspectRatio: "16 / 9" }}
          >
            <video ref={videoRef} playsInline muted className={`h-full w-full object-contain ${live ? "" : "hidden"}`} />
            {live && <AimOverlay reading={reading} checks={aim?.checks ?? []} />}
            {!live && (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-zinc-300">
                {camera.status === "starting" ? "Starting the camera…" : camera.status === "error" ? camera.message : "Camera is off"}
              </div>
            )}
          </div>
          {live && <AimChecklist checks={aim?.checks ?? []} ready={!!aim?.ready} error={liveError} />}
          {shots[0] && <StackLight shot={shots[0]} />}
          {lineProfile && <PlcBadge line={lineProfile} kind={newestForPallet?.kind ?? null} signal={plcSignal} />}
          {/* Left: camera controls. Right, within thumb reach: which pallet this is, and the shutter. */}
          <div className="flex items-end justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {live ? (
              <button type="button" onClick={stopCamera} className="border border-zinc-300 px-4 py-2 dark:border-zinc-700">
                Stop camera
              </button>
            ) : (
              <button
                type="button"
                onClick={startCamera}
                disabled={camera.status === "starting"}
                className="bg-foreground px-4 py-2 font-medium text-background disabled:opacity-50"
              >
                Start camera
              </button>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <PalletCounter
              name={group?.name ?? null}
              number={palletNo}
              step={verifyStep && pallet ? `Step ${verify!.at + 1} of ${verify!.steps.length}: ${stepLabel(verifyStep, pallet.flow)}` : null}
              saved={savedForPallet}
              busy={palletsApi.busy}
              onNext={pallet ? () => void nextPallet() : null}
            />
            {live && (
              <button
                type="button"
                onClick={() => takePhoto()}
                aria-label="Take photo"
                className="flex items-center gap-2 bg-foreground px-6 py-3 text-base font-semibold text-background shadow-lg active:scale-95"
              >
                <span aria-hidden className="inline-block size-4 border-2 border-background" />
                Take photo
              </button>
            )}
          </div>
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-zinc-500">Camera settings</summary>
            <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="cursor-pointer border border-zinc-300 px-3 py-1 has-[:focus-visible]:outline-2 dark:border-zinc-700">
              Use the camera app instead
              <input type="file" accept="image/*" capture="environment" onChange={fromFile} className="sr-only" />
            </label>
            <label className="flex items-center gap-2">
              Take the photo
              <select
                value={captureMode}
                onChange={(e) => {
                  fixedRef.current = FIXED_CAMERA_START;
                  stillRef.current = STILL_CAMERA_START;
                  autoRef.current = { readySince: null, lastShotAt: -Infinity };
                  setStillStatus(null);
                  setCaptureMode(e.target.value as CaptureMode);
                }}
                className="border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
              >
                {CAPTURE_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              {unattended && session?.signedIn && <span className="text-zinc-500">saved straight away</span>}
            </label>
            {captureMode === "still" && camera.status === "on" && stillStatus && (
              <span role="status" className="text-zinc-600 dark:text-zinc-400">
                {stillStatus}
              </span>
            )}
            {unattended && session?.signedIn && (
              <Link href={signalScreen} target="_blank" className="underline">
                Show the signal on another screen
              </Link>
            )}
            <label className="flex items-center gap-2">
              Printed marker size
              <input
                type="number"
                min={10}
                max={300}
                step={0.5}
                value={markerMm}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0) setMarkerMm(v);
                }}
                className="w-20 border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
              />
              mm
            </label>
            </div>
          </details>
        </section>

      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Checked photos</h2>
          <ModelStatus state={model} damage={damageModel} />
        </div>
        {shots.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">None yet.</p>
        ) : (
          <ul className="flex flex-col gap-6">
            {inProcessOrder(shots, verifyRun?.run ?? null).map((s) => (
              <li key={s.id} className="flex flex-col gap-2 text-sm">
                <ShotView
                  shot={s}
                  label={`${MODES.find((m) => m.kind === s.kind)!.label} photo ${s.id}`}
                  onDrawn={(c) => {
                    overlaysRef.current.set(s.id, c);
                    if (s.autoSave && !autoSavedRef.current.has(s.id)) {
                      autoSavedRef.current.add(s.id);
                      void saveShot(s);
                    }
                  }}
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <ShotSummary shot={s} />
                  <div className="flex items-center gap-4">
                    <SaveControl shot={s} session={session} onSave={() => void saveShot(s)} />
                    <button type="button" onClick={() => removeShot(s.id)} className="text-zinc-500 underline">
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-zinc-500">
          Checked here on this device: alignment (how each case sits against its neighbours) and damage. Signed in, each step&apos;s
          photo is saved to its pallet, where only you can see it.
        </p>
      </section>
    </div>
  );
}

const LIGHT = {
  PASS: { text: "PASS", note: "Carry on", ring: "bg-good text-black" },
  HOLD: { text: "HOLD", note: "A person should look first", ring: "bg-amber-400 text-black" },
  REJECT: { text: "REJECT", note: "Take it off the line", ring: "bg-critical text-white" },
} as const;

/** The newest photo's verdict as a line signal, big enough to read from a few metres away. */
function StackLight({ shot }: { shot: Shot }) {
  if (shot.check.status === "error") return null;
  const light = shot.check.status === "done" ? LIGHT[signalOf(overallVerdict(shot.check.check))] : null;
  return (
    <div role="status" aria-live="polite" className={`flex items-center justify-between gap-3 px-4 py-3 ${light ? light.ring : "bg-zinc-800 text-zinc-300"}`}>
      <span className="text-2xl font-bold tracking-wide">{light ? light.text : "Checking…"}</span>
      <span className="text-sm">
        {light ? light.note : ""}
        {shot.save.status === "saved" ? " · saved" : shot.save.status === "saving" ? " · saving…" : shot.save.status === "error" ? " · not saved" : ""}
      </span>
    </div>
  );
}

function ModelStatus({ state, damage }: { state: ModelState; damage: DamageModelState }) {
  const text = {
    loading: "Loading the carton model…",
    ready: "Carton model ready",
    missing: "Carton model not available on this server",
    error: "Carton model failed to load",
  }[state];
  const damageText = { unknown: "", ready: "damage model ready", missing: "damage model not on this server", error: "damage model failed to load" }[
    damage
  ];
  const tone =
    state === "ready" && (damage === "ready" || damage === "unknown")
      ? "text-emerald-700 dark:text-emerald-400"
      : state === "loading"
        ? "text-zinc-500"
        : "text-amber-700 dark:text-amber-400";
  return <span className={`text-sm ${tone}`}>{damageText && state === "ready" ? `${text}, ${damageText}` : text}</span>;
}

/** The photo as taken, next to what the checks found on it (stacked on narrow screens). */
/**
 * The photos as listed: those of the running guided sequence first, in its step order (so a photo is
 * found where it sits in the process, a retake in its step's place), then the rest, newest first.
 */
function inProcessOrder(shots: Shot[], run: number | null): Shot[] {
  if (run === null) return shots;
  const ofRun = shots.filter((s) => s.step?.run === run).toSorted((a, b) => a.step!.index - b.step!.index || b.id - a.id);
  return [...ofRun, ...shots.filter((s) => s.step?.run !== run)];
}

function ShotView({ shot, label, onDrawn }: { shot: Shot; label: string; onDrawn: (c: HTMLCanvasElement) => void }) {
  const caption = "text-xs font-medium uppercase tracking-wide text-zinc-500";
  const [heat, setHeat] = useState(true);
  const flagged = shot.check.status === "done" && !!shot.check.check.damage?.findings.length;
  // Both pictures are shown framed on the cases and what was marked on them; the saved ones stay whole.
  const done = shot.check.status === "done" ? shot.check.check : null;
  const focus = useMemo(
    () => (done ? focusOfCheck({ layout: layoutOf(done) }, [...(done.orientation?.findings ?? []), ...(done.damage?.findings ?? [])]) : null),
    [done],
  );
  const found =
    done ? (
      <>
        <FocusFrame focus={focus} className="bg-zinc-100 dark:bg-zinc-900">
          {(cls) => (
            <CartonOverlay url={shot.url} check={done} label={`${label}, what the checks found`} onDrawn={onDrawn} showHeat={heat} className={cls} />
          )}
        </FocusFrame>
        {flagged && (
          <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} />
            Show where the damage model sees damage
          </label>
        )}
      </>
    ) : (
      <div className="flex aspect-[4/3] w-full items-center justify-center bg-zinc-100 text-zinc-500 dark:bg-zinc-900">
        {shot.check.status === "checking" ? "Checking…" : "Check failed"}
      </div>
    );
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <figure className="flex flex-col gap-1">
        <figcaption className={caption}>Photo</figcaption>
        <FocusFrame focus={focus} className="bg-zinc-100 dark:bg-zinc-900">
          {(cls) => (
            // A local photo just taken (blob URL): next/image can't optimise it, so a plain img is right.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shot.url} alt={label} className={cls} />
          )}
        </FocusFrame>
      </figure>
      <figure className="flex flex-col gap-1">
        <figcaption className={caption}>What it found</figcaption>
        {found}
      </figure>
    </div>
  );
}

function ShotSummary({ shot }: { shot: Shot }) {
  const { check } = shot;
  if (check.status === "checking") return <span className="text-zinc-600 dark:text-zinc-400">Checking…</span>;
  if (check.status === "error") return <span className="text-amber-700 dark:text-amber-400">{check.message}</span>;
  const { result, measurement, measured, markers, note, orientation, orientationNote, damage, damageNote } = check.check;
  const n = result.cartons.length;
  return (
    <div className="flex flex-col gap-1 text-zinc-700 dark:text-zinc-300">
      <span>
        <strong>{n === 0 ? "No cases found" : `${n} case${n === 1 ? "" : "s"} found`}</strong>
        {n > 0 && ` · confidence ${result.cartons.map((c, i) => `${caseName(check.check, i)}: ${Math.round(c.score * 100)}%`).join(", ")}`}
        {` · ${(result.ms / 1000).toFixed(1)} s`}
        {shot.auto && " · taken automatically"}
      </span>
      {shot.kind !== "pallet" && (
        <span>
          {markers.length === 0 ? "No markers found" : `Marker${markers.length === 1 ? "" : "s"} found: ${markers.map((m) => `#${m.id}`).join(", ")}`}
        </span>
      )}
      {measurement && (
        <span>
          <strong>
            Case {measured + 1}: {Math.round(measurement.lengthMm)} × {Math.round(measurement.widthMm)} mm
          </strong>{" "}
          (±{Math.max(1, Math.round(measurement.resolutionMm))} mm from the outline&apos;s resolution · {check.check.markerMm} mm marker
          · tilt {measurement.skew.toFixed(2)})
        </span>
      )}
      {note && <span className="text-amber-700 dark:text-amber-400">{note}</span>}
      {n > 0 && (
        <span className="flex flex-wrap items-center gap-2" aria-label="Checks">
          <CheckBadge name="Alignment" verdict={orientation?.verdict ?? null} title={orientation ? undefined : orientationNote ?? "Needs two or more cases in view"} />
          <CheckBadge name="Damage" verdict={damage?.verdict ?? null} title={damage ? undefined : damageNote ?? undefined} />
        </span>
      )}
      {orientation && <span>{orientation.summary}</span>}
      {orientation && <FindingList findings={orientation.findings} />}
      {orientationNote && <span className="text-amber-700 dark:text-amber-400">{orientationNote}</span>}
      {damage && <span>{damage.summary}</span>}
      {damage && <FindingList findings={damage.findings} />}
      {damageNote && <span className="text-amber-700 dark:text-amber-400">{damageNote}</span>}
      {check.check.codes !== undefined && (
        <CodeList
          codes={check.check.codes}
          note={check.check.codesNote}
          unread={(check.check.codesUnread ?? []).map((u) => u.case ?? "a spot not on any case")}
          missing={casesWithoutCode(result.cartons.map((_, i) => caseName(check.check, i)), check.check.codes ?? [], check.check.codesUnread ?? [])}
          compact
        />
      )}
    </div>
  );
}

function FindingList({ findings }: { findings: Finding[] }) {
  if (!findings.length) return null;
  return (
    <ul className="ml-5 list-disc">
      {findings.map((f, i) => (
        <li key={i} className={f.verdict === "fail" ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}>
          {f.detail}
        </li>
      ))}
    </ul>
  );
}

/** "Save check" once the check is done; a sign-in link when signed out; nothing without a backend. */
function SaveControl({ shot, session, onSave }: { shot: Shot; session: SessionState; onSave: () => void }) {
  if (!session?.backend || shot.check.status !== "done") return null;
  if (!session.signedIn) {
    return (
      <Link href="/login?next=/capture" className="text-zinc-600 underline dark:text-zinc-400">
        Sign in to save
      </Link>
    );
  }
  const { save } = shot;
  if (save.status === "saved") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Link href={`/checks/${save.id}`} className="text-emerald-700 underline dark:text-emerald-400">
          Saved ✓ View
        </Link>
        {save.kept && <span className="text-amber-600 dark:text-amber-400">The photo it retakes couldn&apos;t be removed, so both are saved.</span>}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2">
      {save.status === "error" && <span className="text-red-700 dark:text-red-400">{save.message}</span>}
      <button
        type="button"
        onClick={onSave}
        disabled={save.status === "saving"}
        className="bg-foreground px-3 py-1.5 font-medium text-background hover:opacity-90 disabled:opacity-50"
      >
        {save.status === "saving" ? "Saving…" : save.status === "error" ? "Try again" : "Save check"}
      </button>
    </span>
  );
}

/**
 * Which pallet of its session the photos are going to, shown above the shutter so a person working a
 * line by hand can keep count: "Pallet 4 · Line A", the guided step if one is running, photos saved.
 */
function PalletCounter({
  name,
  number,
  step,
  saved,
  busy,
  onNext,
}: {
  name: string | null;
  number: number | null;
  step: string | null;
  saved: number;
  busy: boolean;
  onNext: (() => void) | null;
}) {
  return (
    <div role="status" aria-live="polite" className="panel flex min-w-40 flex-col items-end gap-0.5 px-3 py-2 text-right text-sm">
      {number !== null ? (
        <>
          <span className="text-lg font-semibold tabular-nums leading-tight">Pallet {number}</span>
          {name && <span className="max-w-48 truncate text-zinc-400">{name}</span>}
          {step && <span className="max-w-56 text-xs text-zinc-300">{step}</span>}
          <span className="text-xs text-zinc-500">
            {saved} photo{saved === 1 ? "" : "s"} saved
          </span>
          {onNext && (
            <button type="button" onClick={onNext} disabled={busy} className="mt-1 text-xs underline disabled:opacity-50">
              Next pallet ›
            </button>
          )}
        </>
      ) : (
        <span className="text-zinc-400">No pallet picked</span>
      )}
    </div>
  );
}
