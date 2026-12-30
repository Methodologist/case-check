"use client";

/**
 * The line, walked through by scrolling: the 3D view stays on screen while the steps scroll past it, the camera
 * moves to each part, and the scene follows the scroll (the pallet leaving, the boom turning, the wrap). A layer's
 * step is the exception: reaching it plays the layer through, the robot setting its nine cases one by one at a steady
 * pace and camera 2 then taking the photo, so one scroll builds one layer. Play scrolls the page through the steps
 * for the reader, at each step's pace with a pause at the end of each to finish reading, until the end or until they
 * scroll, swipe, tap or press a key themselves. The step's words sit in one panel that stays put (over the line at the
 * middle left on a computer, above the line on a phone) and fade from one step to the next; the steps themselves are only scroll distance, with
 * their words kept in the page, unseen, for screen readers. The photos are drawn from the cameras' own places in
 * the scene, once, and fill a strip as the reader reaches them: the pallet's record, five layers and four sides. It never scrolls for the reader, and the view takes no touches, so a swipe always scrolls the page.
 * With reduced motion asked for, the camera cuts from step to step and nothing moves on its own. The last step zooms out
 * to the whole line, which the reader can then take over ("Explore in 3D") to turn and zoom; until then the view never
 * takes a drag or a swipe.
 */
import { useEffect, useRef, useState } from "react";
import { BOOM_HOME, buildLine, CASE, CAM_H, FACING, H, INFEED, LINE_Z, type LabelKey, MID, PALLET, SC, ST, VIEW_LINES, WR } from "./line-scene";

type Pose = { pos: [number, number, number]; at: [number, number, number] };
type Inset = "cam2" | "cam3" | null;
type Step = { title: string; text: string; pose: Pose; labels: LabelKey[]; inset: Inset; ours?: boolean; explore?: boolean };

const WHOLE: Pose = { pos: [-8, 11, 17.5], at: [5.2, 0.6, 0.8] };
const VIEWS: { label: string; pose: Pose }[] = [
  { label: "Whole line", pose: WHOLE },
  { label: "Robot cell", pose: { pos: [-6.5, 6.5, 9.5], at: [0, 1.4, 0.4] } },
  { label: "Side check", pose: { pos: [3.2, 4.2, 11], at: [8.8, 1.4, 4.4] } },
  { label: "From above", pose: { pos: [5, 26, 4.01], at: [5, 0, 4] } },
];

const STEPS: Step[] = [
  {
    title: "On a real line",
    text: "The prototype uses a phone. On a line, two fixed cameras take its place. Scroll to follow one pallet through a typical robot palletizing line, with them added in blue.",
    pose: WHOLE,
    labels: ["cam2", "cam3"],
    inset: null,
  },
  {
    title: "Cases arrive",
    text: "The infeed conveyor brings taped cases to the robot's pick point, inside a safety fence. None of this changes.",
    pose: { pos: [4.5, 3.6, -7.5], at: [0, 0.9, -3.4] },
    labels: ["infeed", "fence"],
    inset: null,
  },
  {
    title: "Layer 1, then a photo",
    text: "The robot sets nine cases on the empty pallet, case by case, to its pattern. When the layer is complete, the PLC's \"layer done\" signal triggers camera 2, about 4 m up and clear of the robot's reach, so the arm is never in the photo.",
    pose: { pos: [-6.8, 5.2, 6.2], at: [-1.2, 1.6, 0.6] },
    labels: ["robot", "stationA", "cam2"],
    inset: "cam2",
    ours: true,
  },
  {
    title: "Layer 2: layer 1 is checked",
    text: "While the robot builds on it, layer 1's photo is checked: each case against its planned place, and for damage. It has to be now, because once this layer covers it, nobody can see it.",
    pose: { pos: [-7.2, 5.6, 6.5], at: [-1.6, 2.0, 0.9] },
    labels: ["cam2"],
    inset: "cam2",
    ours: true,
  },
  {
    title: "Layer 3",
    text: "Same signal, same photo, every layer. There are two stations, so the robot never waits on a check: it builds here while the other station is ready for the next pallet.",
    pose: { pos: [-7.4, 5.8, 6.6], at: [-1.8, 2.3, 1.0] },
    labels: ["cam2", "stationB"],
    inset: "cam2",
    ours: true,
  },
  {
    title: "Layer 4",
    text: "Each photo is kept with the pallet's record, so any layer can be looked at later, even after the pallet is wrapped and shipped.",
    pose: { pos: [-7.6, 6.0, 6.8], at: [-2, 2.6, 1.2] },
    labels: ["cam2"],
    inset: "cam2",
    ours: true,
  },
  {
    title: "Layer 5, the last photo",
    text: "The top layer. Five layers, five photos, all passed: the pallet is complete.",
    pose: { pos: [-7.6, 6.0, 6.8], at: [-2, 2.9, 1.2] },
    labels: ["cam2"],
    inset: "cam2",
    ours: true,
  },
  {
    title: "The finished pallet leaves",
    text: "Out through the light curtain onto the pallet conveyor. The robot has already turned to start the next pallet on the other station.",
    pose: { pos: [-5.5, 6.5, 11], at: [1.5, 0.8, 3.6] },
    labels: ["curtain", "conveyor", "stationB"],
    inset: null,
  },
  {
    title: "Camera 3 checks every side",
    text: "At a stop before the wrapper, a boom turns round the pallet: four stops, one photo of each side, then back to park. A failed pallet is held here, while it's still easy to fix.",
    pose: { pos: [2.6, 4.4, 11.2], at: [7.6, 1.5, 4.4] },
    labels: ["cam3"],
    inset: "cam3",
    ours: true,
  },
  {
    title: "Wrapped",
    text: "A pallet that passed goes on to the stretch wrapper and out. Every photo and result is kept with the pallet's record: five layers and four sides.",
    pose: { pos: [7.4, 4.6, 11.5], at: [11.6, 1.4, 4.4] },
    labels: ["wrapper"],
    inset: null,
  },
  {
    title: "The whole line",
    text: "Every part, with both cameras in blue. Take it over to turn it, zoom in, and look at any part from any side.",
    pose: WHOLE,
    labels: ["cam2", "cam3", "robot", "infeed", "fence", "curtain", "stationA", "stationB", "plc", "panel", "wrapper", "conveyor"],
    inset: null,
    explore: true,
  },
];
const LAST = STEPS.length - 1;
/** The steps that move things: the first layer, the pallet leaving, camera 3, the wrap. */
const L0 = STEPS.findIndex((s) => s.title.startsWith("Layer 1"));
const LAYERS = 5;
const LEAVE = L0 + LAYERS;
const SIDE = LEAVE + 1;
const WRAP = SIDE + 1;
/**
 * A layer's step plays through on its own once reached, over LAYER_SECONDS: in that time (0 to 1) the nine cases are
 * all down by BUILD_END, a swing of the robot each, and the photo is taken at PHOTO_AT.
 */
const LAYER_SECONDS = 5.5;
const BUILD_END = 0.72;
const PHOTO_AT = 0.82;

/** How long Play spends going through a step: to see a layer built and photographed, the boom's four stops, or the rest. */
const stepSeconds = (i: number) => (i >= L0 && i < LEAVE ? LAYER_SECONDS + 1 : i === SIDE ? 10 : i === LAST ? 3 : 6);
/** Play then holds near the end of each step this long, for the reader to finish its words, before going on. */
const READ_PAUSE = 5;
/** Play starts by itself this long after the view is ready, so the reader sees the line still first. */
const AUTO_START_MS = 1200;
const HOLD_AT = 0.97;
/** The panel's words fade out, change, and fade back in, over this long each way. */
const FADE_MS = 250;
/** Where Play stops in the last step: its card, with "Explore in 3D", in view. */
const PLAY_END = 0.4;
/** With reduced motion asked for, Play moves from step to step instead of gliding, this long on each. */
const STILL_SECONDS = 8;

const SIDES = ["front", "right side", "back", "left side"];

/** The layouts, as globals.css's `wide:` and `short:` styles: a computer or tablet, and a phone held sideways. */
const WIDE = "(min-width: 768px) and (min-height: 501px)";
const SHORT = "(orientation: landscape) and (max-height: 500px)";

/** Hides the site's top bar while the walk-through fills the screen: playing, or the reader in it and not scrolling up. */
function hideTopbar(b: { playing: boolean; filling: boolean; up: boolean }) {
  document.documentElement.toggleAttribute("data-walkthrough-full", b.playing || (b.filling && !b.up));
}
/** The strip of the pallet's photos: its five layers, then its four sides. */
const RECORD = [
  { row: "Layers", names: ["1", "2", "3", "4", "5"], from: 0 },
  { row: "Sides", names: ["Front", "Right", "Back", "Left"], from: LAYERS },
] as const;
/** How many of the pallet's photos have been taken by step k, p of the way through it. */
function taken(k: number, p: number) {
  return {
    layers: k < L0 ? 0 : k >= LEAVE ? LAYERS : k - L0 + (p >= PHOTO_AT ? 1 : 0),
    // one photo a quarter of the way into each of the boom's four stops
    sides: k < SIDE ? 0 : k > SIDE ? 4 : Math.min(4, Math.floor(p * 4 + 0.75)),
  };
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Where the robot's gripper goes: which way the turret faces, how far out, the height of a held case's top, and which
 * way the case faces (its long side; a case is the same turned half round, so a place's is the half turn nearest
 * what the robot's own turn would give it, and the wrist turns as little as it can).
 */
type Reach = { yaw: number; r: number; top: number; turn: number };
/** The robot moves a case at this height (its top), clear of a full pallet; and waits at it. */
const TRAVEL = 2.45;
/** The front case on the infeed, turned across it. */
const PICK: Reach = { yaw: FACING.pick, r: -INFEED.pickZ, top: 0.8 + CASE.h, turn: Math.PI / 2 };
const squareTo = (yaw: number) => Math.round((PICK.turn + yaw - PICK.yaw) / Math.PI) * Math.PI;
/** Case s (0 to 8, as the pallet's cases are made) of layer n at station A. */
function slot(n: number, s: number): Reach {
  const x = ST[0].x - 0.4 + 0.4 * Math.floor(s / 3), z = ST[0].z - 0.33 + 0.33 * (s % 3);
  let yaw = Math.atan2(x, z);
  if (yaw < 0) yaw += 2 * Math.PI; // the short way round from the infeed
  return { yaw, r: Math.hypot(x, z), top: H + PALLET.h + (n + 1) * CASE.h, turn: squareTo(yaw) };
}
/** Over station B with the next pallet's first case. */
const OVER_B: Reach = { yaw: FACING.b, r: Math.hypot(ST[1].x, ST[1].z), top: TRAVEL, turn: squareTo(FACING.b) };

export function LineStory() {
  const section = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const insetBox = useRef<HTMLDivElement>(null);
  const insetText = useRef<HTMLParagraphElement>(null);
  const stripBox = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const insetPhoto = useRef<HTMLImageElement>(null);
  /** The photos, for the drawing loop, which shows each one in the inset once it is taken. */
  const shotsRef = useRef<string[]>([]);
  const stepEls = useRef<(HTMLDivElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  /** The pallet's nine photos, as drawn from the cameras (layers 1 to 5, then the sides), and how many are taken yet. */
  const [shots, setShots] = useState<string[]>([]);
  const [got, setGot] = useState({ layers: 0, sides: 0 });
  /** The reader has taken the view over, at the last step. */
  const [exploring, setExploring] = useState(false);
  const exploringRef = useRef(false);
  const goRef = useRef<(p: Pose) => void>(() => {});
  const explore = (on: boolean) => {
    exploringRef.current = on;
    setExploring(on);
  };

  /** Play: the page scrolls itself through the steps. */
  const [playing, setPlaying] = useState(false);
  // It starts by itself once the view is ready, once a visit, unless the reader asked for reduced motion or has already
  // taken over. Anything they do stops it (below), and Play starts it again.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (status !== "ready" || autoStarted.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let touched = false;
    const mark = () => (touched = true);
    const kinds = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    kinds.forEach((t) => window.addEventListener(t, mark, { passive: true }));
    const t = setTimeout(() => {
      autoStarted.current = true;
      if (!touched) setPlaying(true);
    }, AUTO_START_MS);
    return () => {
      clearTimeout(t);
      kinds.forEach((k) => window.removeEventListener(k, mark));
    };
  }, [status]);
  // The site's top bar fades out (globals.css) while the walk-through fills the screen, so it doesn't cover the view:
  // while it plays, and while the reader is in it, until they scroll back up (as a phone's address bar comes back).
  const bar = useRef({ playing: false, filling: false, up: false });
  useEffect(() => {
    bar.current.playing = playing;
    if (playing) bar.current.up = false;
    hideTopbar(bar.current);
  }, [playing]);
  useEffect(() => () => document.documentElement.removeAttribute("data-walkthrough-full"), []);
  useEffect(() => {
    if (!playing) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reading = () => window.innerHeight * 0.6;
    /** Scrolls so the reading line is f of the way through step i, the same measure the view follows. */
    const show = (i: number, f: number) => {
      const r = stepEls.current[i]?.getBoundingClientRect();
      // never above the walk-through's top, where the view would not fill the screen
      const from = (section.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      if (r) window.scrollTo({ top: Math.max(from, r.top + window.scrollY + r.height * f - reading()), behavior: "instant" });
    };
    // From where the reader is; from the top if they are at the end already.
    let k = 0;
    stepEls.current.forEach((s, i) => {
      if (s && s.getBoundingClientRect().top <= reading()) k = i;
    });
    const at = stepEls.current[k]?.getBoundingClientRect();
    let f = at ? clamp01((reading() - at.top) / at.height) : 0;
    if (k === LAST) [k, f] = [0, 0];
    let wait = STILL_SECONDS;
    if (still) show(k, 0.5);
    let last = performance.now(), raf = 0, hold = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (still) {
        wait -= dt;
        if (wait <= 0) {
          if (k === LAST) return setPlaying(false);
          k++;
          wait = STILL_SECONDS;
          show(k, k === LAST ? PLAY_END : 0.5);
        }
      } else {
        if (hold > 0) {
          // the pause at the end of a step, then on to the next
          hold -= dt;
          if (hold <= 0) [k, f] = [k + 1, 0];
        } else {
          f += dt / stepSeconds(k);
          if (f >= HOLD_AT && k < LAST) [f, hold] = [HOLD_AT, READ_PAUSE];
        }
        if (k === LAST && f >= PLAY_END) {
          show(k, PLAY_END);
          return setPlaying(false);
        }
        show(k, f);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // The reader taking over stops it: anything but the Play button itself.
    const takeOver = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest("[data-play]"))) setPlaying(false);
    };
    const kinds = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    kinds.forEach((t) => window.addEventListener(t, takeOver, { passive: true }));
    return () => {
      cancelAnimationFrame(raf);
      kinds.forEach((t) => window.removeEventListener(t, takeOver));
    };
  }, [playing]);

  // Which step the reader is at: the last whose top has passed the reading line, as the view works it out too. Kept
  // here, apart from the 3D view, so the panel follows the steps even where the view can't be shown.
  useEffect(() => {
    const read = () => {
      const line = window.innerHeight * 0.6;
      let k = 0;
      stepEls.current.forEach((s, i) => {
        if (s && s.getBoundingClientRect().top <= line) k = i;
      });
      setActive(k);
      // The top bar: hidden while the walk-through fills the screen, back when the reader scrolls up.
      const y = window.scrollY;
      if (Math.abs(y - lastY) > 8) [bar.current.up, lastY] = [y < lastY, y];
      const sec = section.current?.getBoundingClientRect();
      bar.current.filling = !!sec && sec.top <= 1 && sec.bottom > window.innerHeight * 0.5;
      hideTopbar(bar.current);
    };
    // Opening the page brings the walk-through to fill the screen (not when the reader is already further down).
    const sec = section.current;
    if (sec && !window.location.hash) {
      const top = sec.getBoundingClientRect().top + window.scrollY;
      if (window.scrollY < top - 1) window.scrollTo({ top, behavior: "instant" });
    }
    let lastY = window.scrollY;
    const first = requestAnimationFrame(read);
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener("scroll", read);
      window.removeEventListener("resize", read);
    };
  }, []);

  // The panel: when the step changes, its words fade out, change, and fade in.
  const panel = useRef<HTMLDivElement>(null);
  const [panelStep, setPanelStep] = useState(0);
  useEffect(() => {
    if (active === panelStep) return;
    if (panel.current) panel.current.style.opacity = "0";
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setPanelStep(active), still ? 0 : FADE_MS);
    return () => clearTimeout(t);
  }, [active, panelStep]);
  useEffect(() => {
    if (panel.current) panel.current.style.opacity = "1";
  }, [panelStep]);
  const step = STEPS[panelStep];

  useEffect(() => {
    if (!exploring) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && explore(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [exploring]);

  useEffect(() => {
    const el = host.current;
    const sec = section.current;
    if (!el || !sec) return;
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { CSS2DObject, CSS2DRenderer } = await import("three/examples/jsm/renderers/CSS2DRenderer.js");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      if (disposed) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, window.innerWidth < 768 ? 1.5 : 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // filmic tone mapping, as a product render has
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.85;
      renderer.domElement.style.display = "block";
      el.appendChild(renderer.domElement);
      const labels = new CSS2DRenderer();
      Object.assign(labels.domElement.style, { position: "absolute", top: "0", left: "0" });
      el.appendChild(labels.domElement);

      const scene = new THREE.Scene();
      // Studio reflections, worked out once: what glossy paint and steel catch.
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      const studio = pmrem.fromScene(room, 0.04).texture;
      room.dispose();
      scene.environment = studio;
      scene.environmentIntensity = 0.35;
      const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
      camera.layers.enable(VIEW_LINES);
      // The reader's controls, off until they take the view over; till then a swipe over the view scrolls the page.
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enabled = false;
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI * 0.495;
      controls.minDistance = 3;
      controls.maxDistance = 40;
      renderer.domElement.style.touchAction = "auto";
      let wasExploring = false;
      const line = buildLine(
        THREE,
        scene,
        (text, x, y, z, ours) => {
          const div = document.createElement("div");
          div.textContent = text;
          div.className = ours
            ? "whitespace-nowrap bg-[#3a7bc8] px-2 py-0.5 text-xs font-semibold text-white"
            : "whitespace-nowrap border border-zinc-600 bg-zinc-900/90 px-2 py-0.5 text-xs text-zinc-200";
          const obj = new CSS2DObject(div);
          obj.position.set(x, y, z);
          scene.add(obj);
          return obj;
        },
      );

      // What each of our cameras sees, from where it is: drawn in a corner during its step.
      const cam2 = new THREE.PerspectiveCamera(42, 4 / 3, 0.1, 20);
      cam2.position.set(ST[0].x, CAM_H - 0.2, ST[0].z);
      cam2.up.set(0, 0, -1);
      cam2.lookAt(ST[0].x, 0, ST[0].z);
      const cam3 = new THREE.PerspectiveCamera(60, 4 / 3, 0.05, 30);
      const cam3At = new THREE.Vector3();
      /** Camera 3 where the boom has it now, looking at the middle of the pallet at the stop. */
      const aimCam3 = () => {
        line.boom.updateMatrixWorld();
        cam3.position.copy(line.boom.localToWorld(cam3At.set(SC.r - 0.3, -SC.drop, 0)));
        cam3.lookAt(SC.x, MID, SC.z);
      };

      /**
       * The pallet's photos, drawn once from where the cameras are: each layer just finished, with its cases outlined
       * in green as the check marks a case in place, and each side at its boom stop, the cases on that side outlined.
       * Drawn into a corner of the view and copied straight out in the same frame; the frame's own drawing then covers
       * it. Up to 480 x 360, sharp enough to show in the inset as well as the strip.
       */
      const MAX_SHOT_W = 480;
      /** The photo's size in the view's own pixels, or null while the view is too small to draw one. */
      const shotSize = () => {
        const pr = renderer.getPixelRatio();
        const w = Math.min(MAX_SHOT_W / pr, el.clientWidth, (el.clientHeight * 4) / 3);
        return w >= 160 ? { w: Math.floor(w), h: Math.floor((w * 3) / 4), pr } : null;
      };
      const shotCanvas = document.createElement("canvas");
      const g2 = shotCanvas.getContext("2d");
      const bounds = new THREE.Box3();
      const corner = new THREE.Vector3();
      const at3 = new THREE.Vector3();
      type Cases = typeof line.layers[number];
      /** Draws what `eye` sees and outlines the face of each case in `cases` that looks up, or toward `toward`. */
      const grab = (eye: InstanceType<typeof THREE.PerspectiveCamera>, cases: Cases, toward?: InstanceType<typeof THREE.Vector3>) => {
        const size = shotSize();
        if (!g2 || !size) return "";
        const { w, h, pr } = size;
        renderer.setScissorTest(true);
        renderer.setViewport(0, 0, w, h);
        renderer.setScissor(0, 0, w, h);
        renderer.render(scene, eye);
        renderer.setScissorTest(false);
        const c = renderer.domElement;
        const W = Math.round(w * pr), Ht = Math.round(h * pr);
        shotCanvas.width = W;
        shotCanvas.height = Ht;
        g2.fillStyle = "#27272a";
        g2.fillRect(0, 0, W, Ht);
        g2.drawImage(c, 0, c.height - Ht, W, Ht, 0, 0, W, Ht);
        g2.strokeStyle = "#34d399";
        g2.lineWidth = Math.max(2, W / 120);
        const pad = W / 80;
        for (const o of cases) {
          bounds.setFromObject(o);
          const { min, max } = bounds;
          // the face's four corners: the top, or the side facing the camera
          const face: [number, number, number][] = !toward
            ? [[min.x, max.y, min.z], [max.x, max.y, min.z], [max.x, max.y, max.z], [min.x, max.y, max.z]]
            : Math.abs(toward.x) > Math.abs(toward.z)
              ? [[toward.x > 0 ? max.x : min.x, min.y, min.z], [toward.x > 0 ? max.x : min.x, max.y, max.z]]
              : [[min.x, min.y, toward.z > 0 ? max.z : min.z], [max.x, max.y, toward.z > 0 ? max.z : min.z]];
          const xs: number[] = [], ys: number[] = [];
          for (const [x, y, z] of face) {
            corner.set(x, y, z).project(eye);
            xs.push(((corner.x + 1) / 2) * W);
            ys.push(((1 - corner.y) / 2) * Ht);
          }
          const x0 = Math.min(...xs) + pad, y0 = Math.min(...ys) + pad;
          g2.strokeRect(x0, y0, Math.max(...xs) - pad - x0, Math.max(...ys) - pad - y0);
        }
        return shotCanvas.toDataURL("image/jpeg", 0.85);
      };
      /** The cases on the pallet's side that faces the way `toward` points: its outer column or row. */
      const onSide = (toward: InstanceType<typeof THREE.Vector3>): Cases => {
        const all = line.layers.flat();
        const reach = (o: Cases[number]) => o.getWorldPosition(at3).sub(line.mover.position).dot(toward);
        const far = Math.max(...all.map(reach));
        return all.filter((o) => reach(o) > far - 0.05);
      };
      const takeShots = () => {
        const out: string[] = [];
        line.turret.rotation.y = PICK.yaw;
        line.armTo(PICK.r, TRAVEL, PICK.turn);
        line.held.visible = false;
        line.film.visible = false;
        line.mover.position.set(ST[0].x, H, ST[0].z);
        for (let n = 0; n < LAYERS; n++) {
          line.layers.forEach((row, i) => row.forEach((c) => (c.visible = i <= n)));
          out.push(grab(cam2, line.layers[n]));
        }
        line.layers.forEach((row) => row.forEach((c) => (c.visible = true)));
        line.mover.position.set(SC.x, H, SC.z);
        line.mover.updateMatrixWorld(true);
        const toward = new THREE.Vector3();
        for (let s = 0; s < 4; s++) {
          line.boom.rotation.y = BOOM_HOME - s * (Math.PI / 2);
          aimCam3();
          toward.set(cam3.position.x - SC.x, 0, cam3.position.z - SC.z).normalize();
          out.push(grab(cam3, onSide(toward), toward));
        }
        shotsRef.current = out;
        setShots(out);
      };
      let shotsTaken = false;
      /** The layer step being played, and how many seconds of it have played. */
      let playing = -1, played = 0;
      let had = { layers: 0, sides: 0 };

      const pos = new THREE.Vector3(...STEPS[0].pose.pos);
      const at = new THREE.Vector3(...STEPS[0].pose.at);
      const wantPos = new THREE.Vector3();
      const wantAt = new THREE.Vector3();
      const filmH = 5 * CASE.h + 0.02;
      let shown = -1;
      let onScreen = true;
      const io = new IntersectionObserver((e) => (onScreen = e.at(-1)!.isIntersecting));
      io.observe(sec);

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        labels.setSize(w, h);
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      /** Which step is at the reading line, and how far through it the reader is (0 to 1). */
      const where = () => {
        const line = window.innerHeight * 0.6;
        let k = 0;
        stepEls.current.forEach((s, i) => {
          if (s && s.getBoundingClientRect().top <= line) k = i;
        });
        const r = stepEls.current[k]?.getBoundingClientRect();
        return { k, p: r ? clamp01((line - r.top) / r.height) : 0 };
      };

      /** Puts every moving part where step k, p of the way through, has it. */
      const pose = (k: number, p: number) => {
        // the pallet, layer by layer: in a layer's step (p here is how far it has played), its nine cases one by one,
        // each a swing of the robot (f, from the pick point to the station and back; the case is set down half way)
        const building = k >= L0 && k < LEAVE;
        let full = k < L0 ? 0 : LAYERS, cases = 0, f = -1;
        if (building) {
          full = k - L0;
          const u = clamp01(p / BUILD_END) * 9;
          if (u < 9) f = u % 1;
          cases = Math.min(9, Math.floor(u + 0.5));
        }
        line.layers.forEach((row, i) => row.forEach((c, j) => (c.visible = i < full || (i === full && j < cases))));
        // One case's cycle (f, 0 to 1): over the infeed, down to the front case and grip it (by 0.05), up (0.1), swing to
        // its place (0.42), down and let go (0.5), up (0.58), swing back (0.9), wait. It carries the case from the grip
        // to the let-go; after the pallet, it has the next pallet's first case.
        const carrying = building ? f >= 0.05 && f < 0.5 : k >= LEAVE;
        line.held.visible = carrying;
        // The infeed indexes with the robot: the queue moves up one place while each case is carried away, so the next
        // is at the pick point when the robot is back. `picks` counts them, part way through a move.
        const picks = building
          ? 9 * (k - L0) + (f >= 0 ? cases - (f < 0.5 ? 0 : 1) + ease(clamp01((f - 0.1) / 0.4)) : cases)
          : k < L0 ? 0 : 9 * LAYERS + 1;
        line.infeed.forEach((c, i) => {
          const d = (((i - picks) % INFEED.n) + INFEED.n) % INFEED.n;
          // past the back of the queue, or still at the front while lifted, it is the case in the gripper
          c.visible = d <= INFEED.n - 1 && !(building && carrying && d < 1e-6);
          c.position.z = INFEED.pickZ - d * INFEED.pitch;
        });
        // the robot, joint by joint
        let to: Reach = { ...PICK, top: TRAVEL };
        if (f >= 0) {
          const place = slot(k - L0, Math.floor(clamp01(p / BUILD_END) * 9));
          const out = f < 0.1 ? 0 : f < 0.42 ? ease((f - 0.1) / 0.32) : f < 0.58 ? 1 : f < 0.9 ? 1 - ease((f - 0.58) / 0.32) : 0;
          const down = f < 0.05 ? ease(f / 0.05) : f < 0.1 ? 1 - ease((f - 0.05) / 0.05) : 0;
          const set = 1 - ease(clamp01(Math.abs(f - 0.5) / 0.08));
          to = {
            yaw: lerp(PICK.yaw, place.yaw, out),
            r: lerp(PICK.r, place.r, out),
            turn: lerp(PICK.turn, place.turn, out),
            top: set > 0 ? lerp(TRAVEL, place.top, set) : lerp(TRAVEL, PICK.top, down),
          };
        } else if (k === LEAVE) {
          const t = ease(p);
          to = { yaw: lerp(PICK.yaw, OVER_B.yaw, t), r: lerp(PICK.r, OVER_B.r, t), top: TRAVEL, turn: lerp(PICK.turn, OVER_B.turn, t) };
        } else if (k > LEAVE) to = OVER_B;
        line.turret.rotation.y = to.yaw;
        line.armTo(to.r, to.top, to.turn);
        // camera 2's lights flash for each layer's photo
        line.flash.emissiveIntensity = building ? 0.6 + 3 * Math.max(0, 1 - Math.abs(p - PHOTO_AT) * 10) : 0.6;
        // the pallet: out of station A and along the conveyor to the side check, then into the wrapper
        const m = line.mover;
        if (k < LEAVE) m.position.set(ST[0].x, H, ST[0].z);
        else if (k === LEAVE) {
          const out = LINE_Z - ST[0].z, across = SC.x - ST[0].x;
          const d = ease(p) * (out + across);
          m.position.set(d < out ? ST[0].x : ST[0].x + d - out, H, d < out ? ST[0].z + d : LINE_Z);
        } else if (k === SIDE) m.position.set(SC.x, H, SC.z);
        else m.position.set(SC.x + (WR.x - SC.x) * (k === WRAP ? ease(clamp01(p / 0.3)) : 1), H, LINE_Z);
        // the wrap: the arm turns and the film climbs
        const q = k === WRAP ? clamp01((p - 0.3) / 0.6) : k > WRAP ? 1 : 0;
        line.wrapArm.rotation.y = 0.9 + q * 6 * Math.PI;
        const film = line.film;
        film.visible = q > 0;
        film.scale.y = Math.max(q, 0.001);
        film.position.y = PALLET.h + (filmH * q) / 2;
        // the boom: four stops, a photo at each, turning 90 degrees between them
        let side = 0;
        if (k === SIDE) {
          const s = Math.min(p * 4, 3.999);
          side = Math.floor(s);
          const turn = side < 3 ? ease(clamp01((s - side - 0.55) / 0.45)) : 0;
          line.boom.rotation.y = BOOM_HOME - (side + turn) * (Math.PI / 2);
          if (turn > 0) side = -1;
        } else line.boom.rotation.y = BOOM_HOME;
        return side;
      };

      /** How much further back a tall screen needs the camera, to see as much across. */
      const back = () => Math.max(1, Math.min(2, 0.85 / camera.aspect));
      goRef.current = (v: Pose) => {
        controls.target.set(...v.at);
        camera.position.set(...v.pos).sub(controls.target).multiplyScalar(back()).add(controls.target);
        controls.update();
      };

      const wideMq = window.matchMedia(WIDE), shortMq = window.matchMedia(SHORT);
      const clock = new THREE.Clock();
      renderer.setAnimationLoop(() => {
        if (!onScreen) return;
        const dt = Math.min(clock.getDelta(), 0.1);
        const { k, p: scrolled } = where();
        // A layer's step plays from the start when reached going down; going back up, or with reduced motion, it is
        // shown done. Leaving it part way finishes it, since the next step starts from all the layers below it.
        if (k !== playing) {
          played = !still && (playing < 0 || k > playing) ? 0 : LAYER_SECONDS;
          playing = k;
        } else played = Math.min(LAYER_SECONDS, played + dt);
        const p = k >= L0 && k < LEAVE ? played / LAYER_SECONDS : scrolled;
        // Scrolling away from the last step hands the view back.
        if (exploringRef.current && k !== LAST) {
          exploringRef.current = false;
          setExploring(false);
        }
        if (exploringRef.current !== wasExploring) {
          wasExploring = exploringRef.current;
          controls.enabled = wasExploring;
          renderer.domElement.style.touchAction = wasExploring ? "none" : "auto";
          if (wasExploring) controls.target.copy(at);
          else {
            pos.copy(camera.position);
            at.copy(controls.target);
          }
        }
        if (k !== shown) {
          shown = k;
          const keep = new Set(STEPS[k].labels);
          line.labels.forEach((o, key) => (o.visible = keep.has(key)));
        }
        if (!shotsTaken && shotSize()) {
          shotsTaken = true;
          takeShots();
        }
        const side = pose(k, p);
        const now = taken(k, p);
        if (now.layers !== had.layers || now.sides !== had.sides) {
          had = now;
          setGot(now);
        }
        if (wasExploring) controls.update();
        else {
          // fly to the step's view (further back on a tall screen); cut, with reduced motion
          wantAt.set(...STEPS[k].pose.at);
          wantPos.set(...STEPS[k].pose.pos).sub(wantAt).multiplyScalar(back()).add(wantAt);
          const f = still ? 1 : 1 - Math.exp(-dt * 2.6);
          pos.lerp(wantPos, f);
          at.lerp(wantAt, f);
          camera.position.copy(pos);
          camera.lookAt(at);
        }

        const w = el.clientWidth, h = el.clientHeight;
        renderer.setViewport(0, 0, w, h);
        renderer.setScissorTest(false);
        renderer.render(scene, camera);
        labels.render(scene, camera);

        // The site's header, when it shows over the view: the words above the line make room for it.
        const v = stage.current;
        const barHidden = document.documentElement.hasAttribute("data-walkthrough-full");
        const below = barHidden || !v ? 0 : Math.max(0, Math.round((document.querySelector("header")?.getBoundingClientRect().bottom ?? 0) - v.getBoundingClientRect().top));
        if (v && v.dataset.below !== String(below)) {
          v.dataset.below = String(below);
          v.style.setProperty("--below", `${below}px`);
        }
        const wide = wideMq.matches, short = shortMq.matches;
        // The pallet's photos: from its first layer on.
        const strip = stripBox.current;
        if (strip) strip.style.display = k >= L0 && !wasExploring ? "" : "none";

        const inset = STEPS[k].inset;
        const box = insetBox.current;
        if (box) box.style.display = inset ? "" : "none";
        if (inset && box) {
          const iw = Math.round(wide ? Math.min(w * 0.26, 360) : short ? Math.min(w * 0.26, h * 0.52) : w * 0.44), ih = Math.round((iw * 3) / 4);
          // On a computer, bottom right, under the photos at the top right; on an upright phone, at the top right of the
          // line below the words (room above for a caption on two lines), clear of Play; held sideways, bottom right.
          // The box is placed in the view, the line drawn in its canvas.
          const left = w - iw - 16, top = wide || short ? h - ih - 16 : 44;
          Object.assign(box.style, { left: `${left}px`, top: `${top + el.offsetTop}px`, width: `${iw}px`, height: `${ih}px` });
          let eye = cam2;
          if (inset === "cam3") {
            aimCam3();
            eye = cam3;
          }
          renderer.setScissorTest(true);
          renderer.setScissor(left, h - top - ih, iw, ih);
          renderer.setViewport(left, h - top - ih, iw, ih);
          renderer.render(scene, eye);
          renderer.setScissorTest(false);
          // Once a photo is taken, the inset shows it, outlined as checked, till the next layer or the boom turns.
          const stop = Math.min(p * 4, 3.999);
          const photo =
            inset === "cam2" ? (k >= L0 && k < LEAVE && p >= PHOTO_AT ? k - L0 : -1) : side >= 0 && stop - side >= 0.25 ? LAYERS + side : -1;
          const img = insetPhoto.current;
          const src = photo >= 0 ? shotsRef.current[photo] : undefined;
          if (img) {
            if (src && img.getAttribute("src") !== src) img.src = src;
            img.style.display = src ? "" : "none";
          }
          if (insetText.current)
            insetText.current.textContent =
              inset === "cam2"
                ? photo >= 0
                  ? `Camera 2's photo: layer ${k - L0 + 1}, 9 of 9 in place`
                  : "Camera 2: waiting for \"layer done\""
                : side < 0
                  ? "Camera 3: turning to the next side"
                  : photo >= 0
                    ? `Camera 3's photo: the ${SIDES[side]}, 15 of 15 in place`
                    : `What camera 3 sees: the ${SIDES[side]}`;
        }
      });
      setStatus("ready");

      cleanup = () => {
        renderer.setAnimationLoop(null);
        io.disconnect();
        ro.disconnect();
        controls.dispose();
        line.geometries.forEach((g) => g.dispose());
        line.materials.forEach((m) => m.dispose());
        studio.dispose();
        pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
        labels.domElement.remove();
      };
    })().catch(() => !disposed && setStatus("error"));
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div ref={section} className="relative">
      {/* The view: stays on screen while the steps scroll over it, and takes no touches. */}
      <div ref={stage} className="pointer-events-none sticky top-0 -mb-[100dvh] flex h-dvh w-full flex-col">
        {/* The step's words, fading from step to step (the words for screen readers are in the steps), and from the first
            layer on the pallet's photos. On a phone, above the line, never over it, the words flowing round the photos at
            the top right; on a computer, over the line, which fills the window: the words at the middle left, the photos
            at the top right. */}
        {!exploring && (
          <div
            className={`relative z-10 flow-root shrink-0 border-b bg-zinc-950 px-4 pb-3 md:px-8 wide:absolute wide:inset-0 wide:border-b-0 wide:bg-transparent ${step.ours ? "border-[#3a7bc8]" : "border-zinc-800"}`}
            style={{ paddingTop: "calc(var(--below, 0px) + 12px)" }}
          >
            <div
              ref={stripBox}
              aria-hidden
              // on the last step of an upright phone, room beside the title for "Explore in 3D" instead (every photo has been seen)
              className={`float-right mb-1 ml-3 border border-zinc-800 bg-zinc-900/60 p-1.5 md:p-2 short:p-1.5 wide:absolute wide:top-[calc(var(--below,0px)+16px)] wide:right-4 wide:m-0 wide:bg-zinc-950/85 wide:backdrop-blur ${step.explore ? "[@media(orientation:portrait)_and_(max-width:767px)]:hidden" : ""}`}
              style={{ display: "none" }}
            >
              <p className="mb-1 font-mono text-[9px] tracking-wider text-zinc-500 uppercase md:text-[10px] short:text-[9px]">
                <span className="hidden md:inline short:hidden">This pallet&apos;s </span>photos
              </p>
              {RECORD.map((r, ri) => (
                <div key={r.row} className="mt-0.5 flex items-start gap-0.5 first:mt-0 md:mt-1 md:gap-1 short:mt-0.5 short:gap-0.5">
                  <span className="hidden w-12 pt-2.5 text-[10px] text-zinc-400 md:inline short:hidden">{r.row}</span>
                  {r.names.map((n, i) => {
                    const src = (ri === 0 ? got.layers : got.sides) > i ? shots[r.from + i] : undefined;
                    return (
                      <figure key={n} className="w-[22px] md:w-14 short:w-[22px]">
                        <div className={`aspect-[4/3] w-full overflow-hidden border ${src ? "border-emerald-400" : "border-dashed border-zinc-700"}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {src && <img src={src} alt="" className="h-full w-full object-cover" />}
                        </div>
                        <figcaption className={`mt-0.5 hidden text-center text-[9px] leading-none md:block short:hidden ${src ? "text-emerald-300" : "text-zinc-600"}`}>
                          {src ? `${n} ✓` : n}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              ))}
            </div>
            <div
              className={`wide:absolute wide:top-1/2 wide:left-8 wide:w-[26rem] wide:max-w-[38vw] wide:-translate-y-1/2 wide:border wide:bg-zinc-950/85 wide:p-5 wide:backdrop-blur ${step.ours ? "border-[#3a7bc8]" : "border-zinc-700"}`}
            >
            <div ref={panel} className="transition-opacity duration-[250ms] motion-reduce:transition-none md:max-w-3xl">
              <p aria-hidden className="mb-0.5 font-mono text-[10px] tracking-wider text-zinc-500 uppercase md:mb-1 md:text-xs short:mb-0.5 short:text-[10px]">
                {panelStep === 0 ? "Concept, not built" : step.explore ? "Explore" : `${panelStep} of ${LAST - 1}`}
                {step.ours && <span className="ml-2 text-[#6aa2e0]">Ours</span>}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p aria-hidden className={`font-semibold tracking-tight ${panelStep === 0 ? "text-xl md:text-2xl short:text-lg" : "text-base md:text-lg short:text-base"}`}>
                  {step.title}
                </p>
                {step.explore && (
                  <button
                    type="button"
                    onClick={() => explore(true)}
                    disabled={status !== "ready"}
                    className="pointer-events-auto bg-[#3a7bc8] px-3 py-1 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Explore in 3D
                  </button>
                )}
              </div>
              <p aria-hidden className="mt-1 text-[13px] leading-5 text-zinc-300 md:mt-1.5 md:text-sm md:leading-6 short:mt-0.5 short:text-xs short:leading-5">
                {step.text}
              </p>
              {panelStep === 0 && (
                <p aria-hidden className="mt-1.5 text-xs text-zinc-500">
                  {playing ? "Playing. Scroll, or press Pause, to take over." : "Scroll ↓, or press Play."}
                </p>
              )}
            </div>
            </div>
          </div>
        )}
        {/* The line, in the room left below the words. */}
        <div ref={host} aria-hidden className={`relative isolate min-h-0 flex-1 overflow-hidden ${exploring ? "pointer-events-auto cursor-grab" : ""}`} />
        {exploring && (
          <div className="pointer-events-auto absolute bottom-4 left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap justify-center gap-2 border border-zinc-700 bg-zinc-950/90 p-2 backdrop-blur">
            {VIEWS.map((v) => (
              <button key={v.label} type="button" onClick={() => goRef.current(v.pose)} className="border border-zinc-700 px-3 py-1 text-sm">
                {v.label}
              </button>
            ))}
            <button type="button" onClick={() => explore(false)} className="bg-foreground px-3 py-1 text-sm font-medium text-background">
              Done
            </button>
            <p className="basis-full text-center text-xs text-zinc-500">Drag to turn, scroll or pinch to zoom, right-drag or two fingers to move.</p>
          </div>
        )}
        <div ref={insetBox} className="absolute border-2 border-[#3a7bc8]" style={{ display: "none" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={insetPhoto} alt="" className="absolute inset-0 h-full w-full" style={{ display: "none" }} />
          <p
            ref={insetText}
            className="absolute right-0 bottom-full mb-1 max-w-full bg-[#3a7bc8] px-2 py-0.5 text-xs font-semibold text-white md:max-w-none md:whitespace-nowrap"
          />
        </div>
        {status !== "ready" && (
          <p className="absolute inset-0 grid place-items-center text-sm text-zinc-500">
            {status === "error" ? "The 3D view couldn't be shown on this device." : "Loading the 3D view…"}
          </p>
        )}
        <ol aria-hidden className={`absolute top-1/2 right-3 flex -translate-y-1/2 flex-col gap-2 short:hidden ${exploring ? "hidden" : ""}`}>
          {STEPS.map((s, i) => (
            <li key={s.title} className={`h-2 w-2 rounded-full ${i === active ? (s.ours ? "bg-[#3a7bc8]" : "bg-zinc-200") : "bg-zinc-600"}`} />
          ))}
        </ol>
      </div>

      {/* The steps: scroll distance, the view following it; their words, unseen, for screen readers. */}
      <div className="pointer-events-none relative z-10">
        {STEPS.map((s, i) => (
          <div
            key={s.title}
            ref={(d) => {
              stepEls.current[i] = d;
            }}
            className={s.explore ? "min-h-[100svh]" : "min-h-[115svh]"}
          >
            <article className="sr-only">
              {i === 0 ? <h1>{s.title}</h1> : <h2>{s.title}</h2>}
              <p>{s.text}</p>
            </article>
          </div>
        ))}
      </div>

      {/* Play: pinned to the bottom of the screen above the steps, till the walk-through ends; no height of its own. */}
      {!exploring && status === "ready" && (
        <div className="pointer-events-none sticky bottom-4 z-20 h-0">
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
            <button
              type="button"
              data-play
              onClick={() => setPlaying((on) => !on)}
              aria-label={playing ? "Pause the walk-through" : "Play the walk-through"}
              className={`pointer-events-auto flex items-center gap-2 border px-4 py-2 text-sm font-semibold whitespace-nowrap shadow-lg backdrop-blur ${
                playing ? "border-zinc-600 bg-zinc-950/90 text-zinc-100" : "border-[#3a7bc8] bg-[#3a7bc8] text-white"
              }`}
            >
              <span aria-hidden className="w-3 text-center">
                {playing ? "❚❚" : "▶"}
              </span>
              {playing ? "Pause" : active === LAST ? "Play again" : active === 0 ? "Play the walk-through" : "Play from here"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
