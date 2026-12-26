"use client";

/**
 * The 3D pallet: boxes from stack-scene.ts drawn with three.js, which is loaded only when this view
 * is on the page, and runs only while it is on or near the screen: a page can hold several of these,
 * and browsers keep only a few 3D drawings alive at once. Drag to turn it, pinch or scroll to zoom, tap a
 * box to see what was found there. Tapping a case also pulls its layer out: the layers above lift away and
 * fade, the one tapped rises a little off those below, so its top can be seen. A tap off the pallet puts it back.
 * The details under the view are plain text, so nothing depends on the colour alone.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { withFrom } from "@/lib/back-link";
import { linkFor, isDemoPath } from "@/lib/demo-paths";
import { HEAT } from "@/lib/records/marks";
import { PALLET, type Pick, type Scene, type ScenePatch, type SceneBox, type Tone } from "@/lib/records/stack-scene";

/** The app's status colours (globals.css), the pallet's wood, and a calm blue for "not captured". */
const COLOR: Record<Tone, number> = {
  pass: 0x0aac23,
  review: 0xfbb315,
  fail: 0xdc3c3d,
  none: 0x4f7fae,
  pallet: 0x4a3f2e,
  empty: 0x6f9fd0,
};

const DOT: Record<Tone, string> = {
  pass: "bg-good",
  review: "bg-warning",
  fail: "bg-critical",
  none: "bg-[#4f7fae]",
  pallet: "bg-pallet",
  empty: "border border-[#6f9fd0] bg-transparent",
};

const SIGN: Record<NonNullable<SceneBox["signs"]>[number]["kind"], string> = { turned: "↻", shifted: "↔" };
/** A case's code sits just off its box, on a line from a dot on it: at least this long, at most the other (screen pixels). */
const LEAD_PX = 18;
const LEAD_MAX_PX = 160;

/** What each mark on a case means; the same on every pallet. */
const MARKS =
  "Splat: damage, where on the case it was seen (a soft wash over the face when the spot wasn't saved). Glowing edge: a gap between the two cases there. " +
  "On an average, stronger and wider means on more pallets. A case coloured all over is turned (↻), off its planned slot (↔) or has another problem of the whole case. Outline: missing.";

/** How far a pulled-out layer rises off the ones below, and how much further the ones above it lift away. */
const LIFT = { below: 0.1, above: 0.32 };
/** How solid the other layers stay while one is pulled out: those above are nearly see-through. */
const FADE = { above: 0.14, below: 0.45 };
const MOVE_MS = 320;

/** A small, repeatable random number source, so a splat looks the same every time it is drawn. */
function seeded(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Damage as a splat, in white for the material to colour: soft blobs over the squares where it was seen,
 * strongest where most pallets had it, with a few droplets round the strongest; or, when the spot wasn't
 * saved, a soft wash over most of the face.
 */
function splatImage(heat: ScenePatch["heat"]): HTMLCanvasElement {
  const S = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d")!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255, 255, 255, ${a})`);
    g.addColorStop(0.5, `rgba(255, 255, 255, ${a * 0.8})`);
    g.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (!heat) {
    blob(S / 2, S / 2, S * 0.5, 0.42);
    return canvas;
  }
  const cell = S / HEAT;
  const rand = seeded(heat.reduce((h, v, k) => (h * 31 + Math.round(v * 97) + k) | 0, 7));
  heat.forEach((v, k) => {
    if (v <= 0) return;
    const x = ((k % HEAT) + 0.5) * cell + (rand() - 0.5) * cell * 0.5;
    const y = (Math.floor(k / HEAT) + 0.5) * cell + (rand() - 0.5) * cell * 0.5;
    blob(x, y, cell * (1.05 + rand() * 0.55), 0.35 + 0.5 * v);
    if (v < 0.6) return;
    for (let d = 0; d < 2; d++) {
      const turn = rand() * Math.PI * 2;
      const far = cell * (1.3 + rand() * 0.9);
      blob(x + Math.cos(turn) * far, y + Math.sin(turn) * far, cell * (0.28 + rand() * 0.22), 0.8 * v);
    }
  });
  return canvas;
}

/** A gap's glow, in white: brightest along the middle line, fading out to both sides, softly ended. */
function seamImage(across: "u" | "v"): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = across === "u" ? 128 : 8;
  canvas.height = across === "u" ? 8 : 128;
  const ctx = canvas.getContext("2d")!;
  const g = across === "u" ? ctx.createLinearGradient(0, 0, 128, 0) : ctx.createLinearGradient(0, 0, 0, 128);
  const stops = [[0, 0], [0.12, 0.2], [0.3, 0.62], [0.42, 0.92], [0.5, 1], [0.58, 0.92], [0.7, 0.62], [0.88, 0.2], [1, 0]] as const;
  for (const [at, a] of stops) g.addColorStop(at, `rgba(255, 255, 255, ${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

export interface LegendItem {
  tone: Tone;
  label: string;
}

type View = "turned" | "top" | "front";

/** Which way a box's top and four sides face: where its label can go. */
const NORMALS: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]];

export function Stack3D({ scene, label, legend, hint }: { scene: Scene; label: string; legend: LegendItem[]; hint: string }) {
  const host = useRef<HTMLDivElement>(null);
  /** Where this view is, so a photo opened from it leads back here. */
  const here = usePathname();
  const [picked, setPicked] = useState<{ id: string; pick: Pick } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const viewRef = useRef<((v: View) => void) | null>(null);
  const selectRef = useRef<((id: string | null) => void) | null>(null);
  /** Where the camera was and what was picked, to come back to after scrolling away. */
  const cameraRef = useRef<[number, number, number] | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const io = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), { rootMargin: "200px" });
    if (host.current) io.observe(host.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el || !near) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { CSS2DObject, CSS2DRenderer } = await import("three/examples/jsm/renderers/CSS2DRenderer.js");
      if (disposed) return;
      type Mesh = InstanceType<typeof THREE.Mesh>;
      type Material = InstanceType<typeof THREE.Material>;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.style.display = "block";
      el.appendChild(renderer.domElement);
      // Numbers on the boxes: plain HTML over the drawing, so they stay sharp; taps go through them.
      const labelRenderer = new CSS2DRenderer();
      Object.assign(labelRenderer.domElement.style, { position: "absolute", top: "0", left: "0", pointerEvents: "none" });
      labelRenderer.domElement.setAttribute("aria-hidden", "true");
      el.appendChild(labelRenderer.domElement);

      const world = new THREE.Scene();
      world.add(new THREE.HemisphereLight(0xffffff, 0x303034, 1.6));
      const sun = new THREE.DirectionalLight(0xffffff, 1.8);
      sun.position.set(2, 4, 3);
      world.add(sun);

      const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
      const target = new THREE.Vector3(0, scene.height / 2, 0);
      // Framed to the pallet's size: a pallet drawn at its real size (cases' size set) may be smaller than the usual one.
      const wood = scene.boxes.find((b) => b.id === "pallet");
      const wide = wood ? Math.max(wood.sx, wood.sz) : PALLET.length;
      const span = Math.max((1.6 * wide) / PALLET.length, scene.height * 1.4);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(target);
      controls.enablePan = false;
      controls.minDistance = Math.min(1.2, span * 0.75);
      controls.maxDistance = 8;
      controls.maxPolarAngle = Math.PI / 2 - 0.05; // never below the floor

      // Each layer in a group of its own, so it can be pulled out with everything drawn on it.
      const layerCount = Math.max(0, ...scene.boxes.map((b) => (b.layer ?? -1) + 1));
      const groups = Array.from({ length: layerCount }, () => {
        const g = new THREE.Group();
        world.add(g);
        return g;
      });
      const holder = (layer: number | undefined) => (layer !== undefined && groups[layer]) || world;
      /** Each layer's materials as they normally look, to fade them and bring them back. */
      const layerLooks: { mat: Material; opacity: number; transparent: boolean; depthWrite: boolean }[][] = groups.map(() => []);
      const remember = (layer: number | undefined, mat: Material) => {
        if (layer !== undefined && layerLooks[layer]) layerLooks[layer].push({ mat, opacity: mat.opacity, transparent: mat.transparent, depthWrite: mat.depthWrite });
      };
      /** Which layer each tappable thing and each box is in, by its id. */
      const layerOfId = new Map<string, number>();

      const edgeMat = new THREE.LineBasicMaterial({ color: 0x0b0b0d, transparent: true, opacity: 0.55 });
      const emptyEdge = new THREE.LineBasicMaterial({ color: 0x6f9fd0, transparent: true, opacity: 0.6 });
      const geometries: { dispose(): void }[] = [];
      const materials: { dispose(): void }[] = [edgeMat, emptyEdge];
      // Edges fade with their layer, so each layer has its own.
      const layerEdges = groups.map((_, i) => {
        const m = edgeMat.clone();
        materials.push(m);
        remember(i, m);
        return m;
      });
      /** What lights up when a box is picked. */
      const surfaces = new Map<string, InstanceType<typeof THREE.MeshStandardMaterial>>();
      const picks = new Map<object, { id: string; pick: Pick; layer?: number }>();
      const labels: {
        obj: InstanceType<typeof CSS2DObject>;
        mesh: Mesh;
        layer?: number;
        /** The code's pill, set off the box, and the line from it back to the dot on the box. */
        pill: HTMLElement;
        lead: HTMLElement;
        /** The centres of its top and four sides, relative to the box, with which way each faces. */
        faces: { at: InstanceType<typeof THREE.Vector3>; normal: InstanceType<typeof THREE.Vector3> }[];
      }[] = [];
      /** What can hide a label: every solid box (the see-through "no photo" layers don't). */
      const solid: Mesh[] = [];
      const meshLayer = new Map<Mesh, number>();
      let solidNow = solid;

      // The camera angles' names: "Front · Pass" on the floor beside each side, "Top" above.
      const tags: {
        obj: InstanceType<typeof CSS2DObject>;
        facing: InstanceType<typeof THREE.Vector3>;
      }[] = [];
      for (const t of scene.tags) {
        const tag = document.createElement("span");
        const name = document.createElement("b");
        name.textContent = t.text;
        Object.assign(name.style, { fontWeight: "700", letterSpacing: "0.06em", textTransform: "uppercase" });
        tag.append(name, ` · ${t.note}`);
        Object.assign(tag.style, {
          color: "#e4e4e7",
          background: "rgba(24, 24, 27, 0.82)",
          border: "1px solid rgba(255, 255, 255, 0.22)",
          borderRadius: "0",
          padding: "1px 6px",
          font: "500 11px/16px var(--font-geist-mono), ui-monospace, monospace",
          whiteSpace: "nowrap",
        });
        const obj = new CSS2DObject(tag);
        obj.position.set(t.x, t.y, t.z);
        holder(t.layer).add(obj);
        tags.push({ obj, facing: new THREE.Vector3(...t.facing) });
      }

      const pass = new THREE.Color(COLOR.pass);
      for (const b of scene.boxes) {
        const geo = new THREE.BoxGeometry(b.sx, b.sy, b.sz);
        // Seen through: a layer with no photo, or a case that isn't there.
        const empty = b.tone === "empty" || !!b.outline;
        const color = new THREE.Color(COLOR[b.tone]);
        // A problem on few pallets keeps the case nearly green.
        if (b.strength !== undefined && (b.tone === "review" || b.tone === "fail")) color.lerpColors(pass, color, 0.3 + 0.7 * Math.min(1, b.strength));
        const mat = new THREE.MeshStandardMaterial({
          color,
          roughness: 0.85,
          metalness: 0,
          transparent: empty,
          opacity: b.outline ? 0.18 : empty ? 0.1 : 1,
          depthWrite: !empty,
        });
        materials.push(mat);
        remember(b.layer, mat);
        surfaces.set(b.id, mat);
        if (b.layer !== undefined) layerOfId.set(b.id, b.layer);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(b.x, b.y, b.z);
        const outline = b.outline ? new THREE.LineBasicMaterial({ color: COLOR[b.tone], transparent: true }) : null;
        if (outline) {
          materials.push(outline);
          remember(b.layer, outline);
        }
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), outline ?? (empty ? emptyEdge : b.layer !== undefined ? layerEdges[b.layer] : edgeMat));
        mesh.add(edges);
        holder(b.layer).add(mesh);
        geometries.push(geo, edges.geometry);
        if (!empty) solid.push(mesh);
        if (b.layer !== undefined) meshLayer.set(mesh, b.layer);
        if (b.pick) picks.set(mesh, { id: b.id, pick: b.pick, layer: b.layer });
        if (!b.label) continue;
        // The code sits off the box with a thin line to a dot on it, so it never covers a splat. The holder
        // is the point on the box (no size of its own); render() turns the line and moves the pill.
        const tag = document.createElement("span");
        tag.textContent = b.label;
        for (const sign of b.signs ?? []) {
          const mark = document.createElement("b");
          mark.textContent = ` ${SIGN[sign.kind]}`;
          mark.style.color = `#${COLOR[sign.tone].toString(16).padStart(6, "0")}`;
          tag.append(mark);
        }
        Object.assign(tag.style, {
          color: "#fff",
          background: "rgba(11, 11, 13, 0.62)",
          borderRadius: "0",
          padding: "0 5px",
          font: "600 11px/16px var(--font-geist-mono), ui-monospace, monospace",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          position: "absolute",
          left: "0",
          top: "0",
        });
        const lead = document.createElement("span");
        Object.assign(lead.style, {
          position: "absolute",
          left: "0",
          top: "-0.75px",
          height: "1.5px",
          width: `${LEAD_PX}px`,
          background: "rgba(255, 255, 255, 0.9)",
          boxShadow: "0 0 0 0.5px rgba(11, 11, 13, 0.6)",
          transformOrigin: "0 50%",
        });
        const dot = document.createElement("span");
        Object.assign(dot.style, {
          position: "absolute",
          left: "-2.5px",
          top: "-2.5px",
          width: "5px",
          height: "5px",
          borderRadius: "0",
          background: "#fff",
          boxShadow: "0 0 0 1px rgba(11, 11, 13, 0.7)",
        });
        const anchor = document.createElement("span");
        Object.assign(anchor.style, { width: "0", height: "0" });
        anchor.append(lead, dot, tag);
        const obj = new CSS2DObject(anchor);
        mesh.add(obj);
        const faces = NORMALS.map((n) => ({
          at: new THREE.Vector3((n[0] * b.sx) / 2, (n[1] * b.sy) / 2, (n[2] * b.sz) / 2),
          normal: new THREE.Vector3(...n),
        }));
        labels.push({ obj, mesh, faces, layer: b.layer, pill: tag, lead });
      }

      // Splats and glows: flat pictures just off the face, turned to look out of it. A tap on a splat goes
      // through to its case; a tap on a gap's glow shows the gap.
      const TURN: Record<ScenePatch["face"], [number, number]> = { front: [0, 0], right: [0, Math.PI / 2], back: [0, Math.PI], left: [0, -Math.PI / 2], top: [-Math.PI / 2, 0] };
      const seamMaps = new Map<"u" | "v", InstanceType<typeof THREE.CanvasTexture>>();
      const boxPick = new Map(scene.boxes.flatMap((b) => (b.pick ? [[b.id, b.pick] as const] : [])));
      for (const p of scene.patches) {
        const geo = new THREE.PlaneGeometry(p.w, p.h);
        let map: InstanceType<typeof THREE.CanvasTexture>;
        if (p.kind === "seam") {
          const across = p.across ?? "u";
          map = seamMaps.get(across) ?? new THREE.CanvasTexture(seamImage(across));
          if (!seamMaps.has(across)) {
            seamMaps.set(across, map);
            materials.push(map);
          }
        } else {
          map = new THREE.CanvasTexture(splatImage(p.heat));
          materials.push(map);
        }
        map.colorSpace = THREE.SRGBColorSpace;
        const strength = Math.min(1, Math.max(0, p.strength));
        const mat = new THREE.MeshBasicMaterial({ color: COLOR[p.tone], map, transparent: true, depthWrite: false, opacity: (p.kind === "seam" ? 0.55 : 0.45) + (p.kind === "seam" ? 0.45 : 0.55) * strength });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(p.x, p.y, p.z);
        mesh.rotation.set(...TURN[p.face], 0);
        holder(p.layer).add(mesh);
        geometries.push(geo);
        materials.push(mat);
        remember(p.layer, mat);
        const of = p.of && boxPick.get(p.of);
        if (p.of && of) picks.set(mesh, { id: p.of, pick: of, layer: p.layer });
      }

      // Pulling a layer out: where each layer is now, where it is going, and how far the view has followed.
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const offsets = groups.map(() => 0);
      let pan = 0;
      let frame = 0;
      let opened: number | null = null;
      const openLayer = (k: number | null) => {
        if (k === opened) return;
        opened = k;
        setOpen(k);
        layerLooks.forEach((looks, i) => {
          const f = k === null || i === k ? 1 : i > k ? FADE.above : FADE.below;
          for (const l of looks) {
            l.mat.opacity = l.opacity * f;
            l.mat.transparent = l.transparent || f < 1;
            l.mat.depthWrite = l.depthWrite && f === 1;
            l.mat.needsUpdate = true;
          }
        });
        // Only the layer out and what isn't in a layer can hide a number.
        solidNow = k === null ? solid : solid.filter((m) => !meshLayer.has(m) || meshLayer.get(m) === k);
        const from = offsets.slice();
        const to = groups.map((_, i) => (k === null || i < k ? 0 : i === k ? LIFT.below : LIFT.below + LIFT.above));
        // The view follows the layer, so it stays in the middle.
        const panFrom = pan;
        const panTo = k === null ? 0 : PALLET.base + (k + 0.5) * scene.layerH + to[k] - scene.height / 2;
        const start = performance.now();
        cancelAnimationFrame(frame);
        const step = (now: number) => {
          const u = reduce ? 1 : Math.min(1, (now - start) / MOVE_MS);
          const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
          groups.forEach((g, i) => {
            offsets[i] = from[i] + (to[i] - from[i]) * e;
            g.position.y = offsets[i];
          });
          const next = panFrom + (panTo - panFrom) * e;
          camera.position.y += next - pan;
          controls.target.y += next - pan;
          pan = next;
          controls.update();
          render();
          if (u < 1) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      };

      const setView = (v: View) => {
        const d = span * 2;
        const y = target.y + pan;
        if (v === "top") camera.position.set(0, y + d, 0.001);
        else if (v === "front") camera.position.set(0, y + d * 0.15, d);
        else camera.position.set(d * 0.62, y + d * 0.55, d * 0.78);
        controls.target.set(0, y, 0);
        camera.lookAt(controls.target);
        controls.update();
        render();
      };
      viewRef.current = (v) => {
        if (v === "turned") {
          select(null);
          setPicked(null);
        }
        setView(v);
      };

      let selected: string | null = null;
      const light = (id: string | null, hex: number) => surfaces.get(id ?? "")?.emissive.setHex(hex);
      /** Picks a box (null: nothing) and pulls its layer out, or puts the layer back. */
      const select = (id: string | null) => {
        light(selected, 0x000000);
        selected = id;
        selectedRef.current = id;
        light(id, 0x3a3a3a);
        openLayer(id === null ? null : (layerOfId.get(id) ?? null));
        render();
      };
      selectRef.current = select;

      // Each number goes on the face of its box that is most turned towards the camera and not hidden
      // by another box (the top of the upper layer, the outer sides below); a box with no such face
      // keeps its number out of the way. While a layer is out, only its numbers show.
      const sight = new THREE.Raycaster();
      const point = new THREE.Vector3();
      const centre = new THREE.Vector3();
      const toCamera = new THREE.Vector3();
      function render() {
        world.updateMatrixWorld();
        for (const { obj, mesh, faces, layer } of labels) {
          let best: (typeof faces)[number] | null = null;
          let bestFacing = 0;
          if (opened === null || layer === opened) {
            mesh.getWorldPosition(centre);
            for (const f of faces) {
              point.copy(f.at).add(centre);
              toCamera.copy(camera.position).sub(point).normalize();
              const facing = f.normal.dot(toCamera);
              if (facing <= 0.15 || facing <= bestFacing) continue;
              // Aim just inside the face, so the box's own surface is the hit when nothing is in front.
              sight.set(camera.position, point.clone().addScaledVector(f.normal, -0.002).sub(camera.position).normalize());
              if (sight.intersectObjects(solidNow, false)[0]?.object !== mesh) continue;
              best = f;
              bestFacing = facing;
            }
          }
          obj.visible = best !== null;
          if (best) obj.position.copy(best.at).addScaledVector(best.normal, 0.003);
        }
        // An angle's name shows only while its side can be seen: from above just "Top", from the
        // front the front and whichever sides are turned towards the camera.
        for (const { obj, facing } of tags) {
          obj.getWorldPosition(point);
          obj.visible = facing.dot(toCamera.copy(camera.position).sub(point).normalize()) > 0.25;
        }
        renderer.render(world, camera);
        labelRenderer.render(world, camera);
        // Each code goes outwards from the middle of the codes on screen, so they fan out round the stack
        // instead of sitting on the cases; one on its own (or right in the middle) goes up.
        const w = el!.clientWidth, h = el!.clientHeight;
        const shown = labels.flatMap((l) => {
          if (!l.obj.visible) return [];
          point.copy(l.obj.position).applyMatrix4(l.mesh.matrixWorld).project(camera);
          return [{ l, x: ((point.x + 1) / 2) * w, y: ((1 - point.y) / 2) * h }];
        });
        const mx = shown.reduce((a, s) => a + s.x, 0) / (shown.length || 1);
        const my = shown.reduce((a, s) => a + s.y, 0) / (shown.length || 1);
        for (const { l, x, y } of shown) {
          let dx = x - mx, dy = y - my;
          const n = Math.hypot(dx, dy);
          [dx, dy] = n < 8 ? [0, -1] : [dx / n, dy / n];
          // The line reaches just past its own box's edge on screen, so the code sits off the case.
          const geo = l.mesh.geometry;
          if (!geo.boundingBox) geo.computeBoundingBox();
          const { min, max } = geo.boundingBox!;
          let reach = 0;
          for (const cx of [min.x, max.x]) for (const cy of [min.y, max.y]) for (const cz of [min.z, max.z]) {
            point.set(cx, cy, cz).applyMatrix4(l.mesh.matrixWorld).project(camera);
            reach = Math.max(reach, (((point.x + 1) / 2) * w - x) * dx + (((1 - point.y) / 2) * h - y) * dy);
          }
          const length = Math.min(LEAD_MAX_PX, Math.max(LEAD_PX, reach + LEAD_PX / 3));
          l.lead.style.width = `${length}px`;
          l.lead.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
          // The pill's centre goes past the line's end by as much as its edge is from its centre that way.
          const pw = l.pill.offsetWidth, ph = l.pill.offsetHeight;
          const edge = Math.min(Math.abs(dx) > 1e-6 ? pw / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? ph / 2 / Math.abs(dy) : Infinity);
          l.pill.style.transform = `translate(${dx * (length + edge) - pw / 2}px, ${dy * (length + edge) - ph / 2}px)`;
        }
        // Keep each angle's name and code inside the view: on a narrow screen a corner can sit past the edge.
        const box = el!.getBoundingClientRect();
        const inView = (r: { left: number; right: number; top: number; bottom: number }): [number, number] => [
          Math.max(0, box.left + 4 - r.left) + Math.min(0, box.right - 4 - r.right),
          Math.max(0, box.top + 4 - r.top) + Math.min(0, box.bottom - 4 - r.bottom),
        ];
        const angleTags = tags.filter((t) => t.obj.visible).map((t) => t.obj.element);
        for (const tag of angleTags) {
          tag.style.translate = "";
          const [dx, dy] = inView(tag.getBoundingClientRect());
          if (dx || dy) tag.style.translate = `${dx}px ${dy}px`;
        }
        // A code that lands on an angle's name or a button slides up or down clear of it, staying in view.
        const blockers = [...angleTags, ...(el!.parentElement?.querySelectorAll("button") ?? [])].map((b) => b.getBoundingClientRect());
        for (const { l } of shown) {
          l.pill.style.translate = "";
          const r = l.pill.getBoundingClientRect();
          const [dx, clampDy] = inView(r);
          let dy = clampDy;
          for (const b of blockers) {
            const top = r.top + dy, bottom = r.bottom + dy;
            if (!(r.left + dx < b.right && b.left < r.right + dx && top < b.bottom && b.top < bottom)) continue;
            const down = b.bottom + 2 - top, up = b.top - 2 - bottom;
            const fitsDown = bottom + down <= box.bottom - 4, fitsUp = top + up >= box.top + 4;
            dy += fitsDown && (!fitsUp || down < -up) ? down : fitsUp ? up : 0;
          }
          if (dx || dy) l.pill.style.translate = `${dx}px ${dy}px`;
        }
      }
      controls.addEventListener("change", render);

      const resize = () => {
        const w = el.clientWidth;
        const h = Math.round(Math.min(440, Math.max(300, w * 0.62)));
        el.style.height = `${h}px`; // stays when the drawing is put away, so the page doesn't jump
        renderer.setSize(w, h);
        labelRenderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        render();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      resize();
      if (cameraRef.current) {
        camera.position.set(...cameraRef.current);
        controls.update();
        render();
      } else setView("turned");
      if (selectedRef.current && surfaces.has(selectedRef.current)) select(selectedRef.current);

      // A tap (not a drag) picks what is under the finger, and pulls its layer out; a tap on nothing puts it back.
      const ray = new THREE.Raycaster();
      let down: { x: number; y: number } | null = null;
      const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
      const onUp = (e: PointerEvent) => {
        if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        world.updateMatrixWorld();
        const hits = ray.intersectObjects([...picks.keys()] as Mesh[], false).map((h) => picks.get(h.object)!);
        // A layer with no photo is see-through, and so are the layers above one pulled out: what is behind
        // them is what the finger meant.
        const solidHits = hits.filter((h) => h.pick.tone !== "empty");
        const p = (opened !== null ? solidHits.find((h) => h.layer === opened) : undefined) ?? solidHits[0] ?? hits[0] ?? null;
        select(p?.id ?? null);
        setPicked(p && { id: p.id, pick: p.pick });
      };
      renderer.domElement.addEventListener("pointerdown", onDown);
      renderer.domElement.addEventListener("pointerup", onUp);
      setStatus("ready");

      cleanup = () => {
        cancelAnimationFrame(frame);
        // Kept as if no layer were out: it is pulled out again, with the view following, on coming back.
        cameraRef.current = [camera.position.x, camera.position.y - pan, camera.position.z];
        ro.disconnect();
        renderer.domElement.removeEventListener("pointerdown", onDown);
        renderer.domElement.removeEventListener("pointerup", onUp);
        controls.dispose();
        geometries.forEach((g) => g.dispose());
        materials.forEach((m) => m.dispose());
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
        labelRenderer.domElement.remove();
        viewRef.current = null;
        selectRef.current = null;
      };
    })().catch(() => !disposed && setStatus("error"));

    return () => {
      disposed = true;
      cleanup();
    };
  }, [scene, near]);

  // Keyboard and screen-reader route to the same details: every pickable box, in a list.
  const pickable = scene.boxes.flatMap((b) => (b.pick && b.tone !== "pallet" ? [{ id: b.id, pick: b.pick }] : []));
  const putBack = () => {
    selectRef.current?.(null);
    setPicked(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="panel relative overflow-hidden">
        <div ref={host} role="img" aria-label={label} className="min-h-[300px] w-full cursor-grab active:cursor-grabbing" />
        {status !== "ready" && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-zinc-400">
            {status === "loading" ? "Loading the 3D view…" : "The 3D view couldn't start in this browser. The details are listed below."}
          </p>
        )}
        <div className="absolute right-2 top-2 flex gap-1 text-xs">
          {(["turned", "top", "front"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => viewRef.current?.(v)}
              className="border border-hairline bg-surface-raised/80 px-2 py-1 text-zinc-300 hover:bg-surface-raised"
            >
              {v === "turned" ? "Reset" : v === "top" ? "From above" : "Front"}
            </button>
          ))}
        </div>
        {open !== null && (
          <button
            type="button"
            onClick={putBack}
            className="absolute left-2 top-2 border border-hairline bg-surface-raised/90 px-2 py-1 text-xs text-zinc-200 hover:bg-surface-raised"
          >
            Put layer {open + 1} back
          </button>
        )}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-400">
        {legend.map((l) => (
          <li key={l.tone} className="flex items-center gap-1.5">
            <span aria-hidden className={`inline-block size-3 ${DOT[l.tone]}`} />
            {l.label}
          </li>
        ))}
      </ul>
      {(scene.patches.length > 0 || scene.boxes.some((b) => b.outline || b.signs?.length)) && <p className="text-sm text-zinc-500">{MARKS}</p>}
      {scene.heightNote && <p className="text-sm text-zinc-500">{scene.heightNote}</p>}

      <div aria-live="polite" className="min-h-16 text-sm">
        {picked ? (
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              <span aria-hidden className={`inline-block size-3 ${DOT[picked.pick.tone]}`} />
              {picked.pick.title}: {picked.pick.status}
            </p>
            <ul className="text-zinc-300">
              {picked.pick.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
            {picked.pick.href && (
              <Link href={withFrom(linkFor(isDemoPath(here))(picked.pick.href), here)} className="underline">
                Open this photo
              </Link>
            )}
            {open !== null && <p className="text-zinc-500">Layer {open + 1} is pulled out. Tap off the pallet to put it back.</p>}
          </div>
        ) : (
          <p className="text-zinc-500">{hint} Tapping a case also pulls its layer out for a closer look.</p>
        )}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-zinc-400">Everything in the view, as a list</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {pickable.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                className="text-left underline-offset-2 hover:underline"
                onClick={() => {
                  selectRef.current?.(b.id);
                  setPicked({ id: b.id, pick: b.pick });
                }}
              >
                {b.pick.title}: {b.pick.status}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
