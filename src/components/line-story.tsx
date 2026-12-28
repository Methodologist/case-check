"use client";

/**
 * The line, walked through by scrolling: the 3D view stays on screen while the steps scroll past it, the camera
 * moves to each part, and the scene follows the scroll (the robot building a layer, the pallet leaving, the boom
 * turning, the wrap). It never scrolls for the reader, and the view takes no touches, so a swipe always scrolls the page.
 * With reduced motion asked for, the camera cuts from step to step and nothing moves on its own. The last step zooms out
 * to the whole line, which the reader can then take over ("Explore in 3D") to turn and zoom; until then the view never
 * takes a drag or a swipe.
 */
import { useEffect, useRef, useState } from "react";
import { BOOM_HOME, buildLine, CASE, CAM_H, FACING, H, LINE_Z, type LabelKey, PALLET, SC, ST, VIEW_LINES, WR } from "./line-scene";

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
    title: "The robot builds a layer",
    text: "Case by case, to the pallet's pattern. There are two stations, so the robot keeps working while a full pallet leaves.",
    pose: { pos: [-6.8, 5.2, 6.2], at: [-1.2, 1.6, 0.6] },
    labels: ["robot", "stationA"],
    inset: null,
  },
  {
    title: "Camera 2 photographs the layer",
    text: "About 4 m up, clear of the robot's reach. The PLC's \"layer done\" signal takes the photo, so the arm is never in it. Each case is checked against its planned place and for damage before the next layer covers it.",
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
    text: "A pallet that passed goes on to the stretch wrapper and out. Every photo and result is kept with the pallet's record.",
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

const SIDES = ["front", "right side", "back", "left side"];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (t: number) => t * t * (3 - 2 * t);
/** 0 at both ends, 1 in the middle. */
const there = (t: number) => 1 - Math.abs(2 * t - 1);

export function LineStory() {
  const section = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const insetBox = useRef<HTMLDivElement>(null);
  const insetText = useRef<HTMLParagraphElement>(null);
  const stepEls = useRef<(HTMLDivElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  /** The reader has taken the view over, at the last step. */
  const [exploring, setExploring] = useState(false);
  const exploringRef = useRef(false);
  const goRef = useRef<(p: Pose) => void>(() => {});
  const explore = (on: boolean) => {
    exploringRef.current = on;
    setExploring(on);
  };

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
      if (disposed) return;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, window.innerWidth < 768 ? 1.5 : 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = "block";
      el.appendChild(renderer.domElement);
      const labels = new CSS2DRenderer();
      Object.assign(labels.domElement.style, { position: "absolute", top: "0", left: "0" });
      el.appendChild(labels.domElement);

      const scene = new THREE.Scene();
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
      const cam3 = new THREE.PerspectiveCamera(72, 4 / 3, 0.05, 30);
      const cam3At = new THREE.Vector3();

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
      const pose = (k: number, p: number, t: number) => {
        // the infeed keeps coming
        line.infeed.forEach((c, i) => {
          c.position.z = -7.9 + ((6.3 - i * 0.9 + (still ? 0 : t * 0.35)) % 6.3);
        });
        // the top layer, case by case
        const placed = k < 2 ? 4 : k === 2 ? 4 + Math.floor(p * 5.999) : 9; // the layer, case by case
        line.topLayer.forEach((c, i) => (c.visible = i < placed));
        // the robot: at the pick point, swinging to station A while it builds, then over to station B
        const toA = FACING.a + 2 * Math.PI; // the short way round from the infeed
        line.turret.rotation.y =
          k === 2 ? FACING.pick + (toA - FACING.pick) * ease(there((p * 5) % 1)) : k === 4 ? FACING.pick + (FACING.b - FACING.pick) * ease(p) : k > 4 ? FACING.b : FACING.pick;
        // camera 2's lights flash for the photo
        line.flash.emissiveIntensity = k === 3 ? 0.6 + 3 * Math.max(0, 1 - Math.abs(p - 0.45) * 8) : 0.6;
        // the pallet: out of station A and along the conveyor to the side check, then into the wrapper
        const m = line.mover;
        if (k <= 3) m.position.set(ST[0].x, H, ST[0].z);
        else if (k === 4) {
          const out = LINE_Z - ST[0].z, across = SC.x - ST[0].x;
          const d = ease(p) * (out + across);
          m.position.set(d < out ? ST[0].x : ST[0].x + d - out, H, d < out ? ST[0].z + d : LINE_Z);
        } else if (k === 5) m.position.set(SC.x, H, SC.z);
        else m.position.set(SC.x + (WR.x - SC.x) * (k === 6 ? ease(clamp01(p / 0.3)) : 1), H, LINE_Z);
        // the wrap: the arm turns and the film climbs
        const q = k === 6 ? clamp01((p - 0.3) / 0.6) : k > 6 ? 1 : 0;
        line.wrapArm.rotation.y = 0.9 + q * 6 * Math.PI;
        const film = line.film;
        film.visible = q > 0;
        film.scale.y = Math.max(q, 0.001);
        film.position.y = PALLET.h + (filmH * q) / 2;
        // the boom: four stops, a photo at each, turning 90 degrees between them
        let side = 0;
        if (k === 5) {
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

      const clock = new THREE.Clock();
      renderer.setAnimationLoop(() => {
        if (!onScreen) return;
        const dt = Math.min(clock.getDelta(), 0.1);
        const { k, p } = where();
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
          setActive(k);
          const keep = new Set(STEPS[k].labels);
          line.labels.forEach((o, key) => (o.visible = keep.has(key)));
        }
        const side = pose(k, p, clock.elapsedTime);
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

        const inset = STEPS[k].inset;
        const box = insetBox.current;
        if (box) box.style.display = inset ? "" : "none";
        if (inset && box) {
          const iw = Math.round(Math.min(w * (w < 768 ? 0.5 : 0.34), 440)), ih = Math.round((iw * 3) / 4);
          // Narrow screens: at the top, below the site's header; wide ones: bottom right, clear of the steps.
          const below = (document.querySelector("header")?.getBoundingClientRect().bottom ?? 0) - el.getBoundingClientRect().top;
          const left = w - iw - 16, top = w < 768 ? Math.max(16, below) + 36 : h - ih - 16;
          Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${iw}px`, height: `${ih}px` });
          let eye = cam2;
          if (inset === "cam3") {
            line.boom.updateMatrixWorld();
            cam3.position.copy(line.boom.localToWorld(cam3At.set(SC.r - 0.3, -2.0, 0)));
            cam3.lookAt(SC.x, H + 0.95, SC.z);
            eye = cam3;
          }
          renderer.setScissorTest(true);
          renderer.setScissor(left, h - top - ih, iw, ih);
          renderer.setViewport(left, h - top - ih, iw, ih);
          renderer.render(scene, eye);
          renderer.setScissorTest(false);
          if (insetText.current)
            insetText.current.textContent =
              inset === "cam2" ? (p > 0.3 ? "What camera 2 sees: layer 5, all 9 cases" : "What camera 2 sees") : side < 0 ? "Camera 3: turning to the next side" : `What camera 3 sees: the ${SIDES[side]}`;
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
      <div className="pointer-events-none sticky top-0 -mb-[100svh] h-[100svh] w-full">
        <div ref={host} aria-hidden className={`absolute inset-0 overflow-hidden ${exploring ? "pointer-events-auto cursor-grab" : ""}`} />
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
          <p ref={insetText} className="absolute -top-7 right-0 whitespace-nowrap bg-[#3a7bc8] px-2 py-0.5 text-xs font-semibold text-white" />
        </div>
        {status !== "ready" && (
          <p className="absolute inset-0 grid place-items-center text-sm text-zinc-500">
            {status === "error" ? "The 3D view couldn't be shown on this device." : "Loading the 3D view…"}
          </p>
        )}
        <ol aria-hidden className={`absolute top-1/2 right-3 flex -translate-y-1/2 flex-col gap-2 ${exploring ? "hidden" : ""}`}>
          {STEPS.map((s, i) => (
            <li key={s.title} className={`h-2 w-2 rounded-full ${i === active ? (s.ours ? "bg-[#3a7bc8]" : "bg-zinc-200") : "bg-zinc-600"}`} />
          ))}
        </ol>
      </div>

      {/* The steps, scrolling over the view. */}
      <div className="pointer-events-none relative z-10">
        {STEPS.map((s, i) => (
          <div
            key={s.title}
            ref={(d) => {
              stepEls.current[i] = d;
            }}
            className={`flex px-4 md:px-10 ${s.explore ? "min-h-[100svh]" : "min-h-[115svh]"} ${i === 0 ? "items-start pt-24" : "items-end pb-[12svh] md:items-center md:pb-0"}`}
          >
            <article
              className={`pointer-events-auto max-w-sm border bg-zinc-950/85 p-5 backdrop-blur ${s.ours ? "border-[#3a7bc8]" : "border-zinc-700"} ${s.explore && exploring ? "invisible" : ""}`}
            >
              <p className="mb-1 font-mono text-xs tracking-wider text-zinc-500 uppercase">
                {i === 0 ? "Concept, not built" : s.explore ? "Explore" : `${i} of ${LAST - 1}`}
                {s.ours && <span className="ml-2 text-[#6aa2e0]">Ours</span>}
              </p>
              {i === 0 ? (
                <h1 className="text-2xl font-semibold tracking-tight">{s.title}</h1>
              ) : (
                <h2 className="text-lg font-semibold tracking-tight">{s.title}</h2>
              )}
              <p className="mt-2 text-sm leading-6 text-zinc-300">{s.text}</p>
              {i === 0 && <p className="mt-3 text-xs text-zinc-500">Scroll ↓</p>}
              {s.explore && (
                <button
                  type="button"
                  onClick={() => explore(true)}
                  disabled={status !== "ready"}
                  className="mt-4 bg-[#3a7bc8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Explore in 3D
                </button>
              )}
            </article>
          </div>
        ))}
      </div>
    </div>
  );
}
