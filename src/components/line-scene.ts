/**
 * A typical robot palletizing line, in metres, with the two cameras this prototype would need on it: one above each
 * pallet station for the layers, and the rotating boom for the sides before the wrapper. Drawn for the scrolling
 * walk-through (line-story.tsx), which moves the parts it hands back. A concept drawing, not a plan of any plant.
 */
type Three = typeof import("three");
type Obj = InstanceType<Three["Object3D"]>;
type Mat = InstanceType<Three["Material"]>;
type StdMat = InstanceType<Three["MeshStandardMaterial"]>;

/** Ours, in the blue the site uses for what the prototype adds. */
export const OURS = 0x3a7bc8;
/** Grey-green epoxy, as many plant floors are. */
const FLOOR = 0x7d8c84;

export const CASE = { l: 0.4, w: 0.33, h: 0.28 } as const;
export const PALLET = { l: 1.2, w: 1.0, h: 0.15 } as const;
/** The two pallet stations; the robot stands at the origin. */
export const ST = [{ x: -2.0, z: 1.2 }, { x: 2.0, z: 1.2 }] as const;
/** Pallet conveyor height, and the line the conveyor runs along. */
export const H = 0.45;
export const LINE_Z = 4.45;
/** The side check (camera 3) and the wrapper, along the pallet conveyor. */
export const SC = { x: 7.0, z: LINE_Z, pivotY: 3.6, r: 1.9 } as const;
export const WR = { x: 11.5, z: LINE_Z } as const;
/** Camera 2's height above the floor. */
export const CAM_H = 4.1;
/** Which way the robot faces: the infeed's pick point, or over a station. */
export const FACING = { pick: Math.PI, a: Math.atan2(ST[0].x, ST[0].z), b: Math.atan2(ST[1].x, ST[1].z) };
/** Camera 3 at its first stop, facing the front of the pallet; each stop turns it another 90 degrees. */
export const BOOM_HOME = -Math.PI / 2;
/** Three.js layer for the cameras' view lines: drawn in the main view, not in what the cameras see. */
export const VIEW_LINES = 1;

export type LabelKey =
  | "cam2" | "cam3" | "robot" | "infeed" | "fence" | "curtain" | "stationA" | "stationB" | "plc" | "panel" | "wrapper" | "conveyor";

export interface LineHandles {
  geometries: { dispose(): void }[];
  materials: { dispose(): void }[];
  labels: Map<LabelKey, Obj>;
  /** The robot's turning part (rotation.y), the boom (rotation.y) and the wrapper's arm (rotation.y). */
  turret: Obj;
  boom: Obj;
  wrapArm: Obj;
  /** Cases on the infeed, front first, to move along it. */
  infeed: Obj[];
  /** The pallet followed through the line: built at station A, its top layer's nine cases (shown one by one), its film. */
  mover: Obj;
  topLayer: Obj[];
  film: Obj;
  /** Camera 2's lights over station A, to flash when it takes the photo. */
  flash: StdMat;
}

export function buildLine(
  THREE: Three,
  scene: InstanceType<Three["Scene"]>,
  tag: (text: string, x: number, y: number, z: number, ours?: boolean) => Obj,
): LineHandles {
  const geometries: { dispose(): void }[] = [];
  const materials: { dispose(): void }[] = [];
  const keepG = <G extends { dispose(): void }>(g: G) => (geometries.push(g), g);
  const M = (color: number, extra: Record<string, unknown> = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05, ...extra });
    materials.push(m);
    return m;
  };

  scene.add(new THREE.HemisphereLight(0xffffff, 0x6d756f, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-8, 16, 10);
  sun.castShadow = true;
  const small = typeof window !== "undefined" && window.innerWidth < 768;
  sun.shadow.mapSize.set(small ? 2048 : 4096, small ? 2048 : 4096);
  Object.assign(sun.shadow.camera, { left: -16, right: 20, top: 14, bottom: -14, near: 1, far: 50 });
  scene.add(sun);

  const mat = {
    floor: M(FLOOR, { roughness: 0.6 }),
    line: M(0xf2c94c),
    steel: M(0x8f9aa6, { metalness: 0.4, roughness: 0.5 }),
    frame: M(0x4b5560, { metalness: 0.3 }),
    roller: M(0xb7c0c9, { metalness: 0.5, roughness: 0.4 }),
    conv: M(0x5d6874, { metalness: 0.3 }),
    robot: M(0xf0b429, { roughness: 0.55 }),
    robotDark: M(0x34383d),
    pallet: M(0xb8935a),
    caseM: M(0xd8b98a),
    tape: M(0xc4a170),
    ours: M(OURS, { roughness: 0.45 }),
    light: M(0xfff4c2, { emissive: 0xfff1b0, emissiveIntensity: 0.6 }),
    flash: M(0xfff4c2, { emissive: 0xfff1b0, emissiveIntensity: 0.6 }),
    fence: M(0x2a323b, { metalness: 0.3 }),
    mesh: M(0x2a323b, { transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
    curtain: M(0xf2c94c),
    film: M(0xdfe9f2, { transparent: true, opacity: 0.45, roughness: 0.2, depthWrite: false }),
    cabinet: M(0xc9ced4),
    screen: M(0x1d2733, { emissive: 0x2a5a8a, emissiveIntensity: 0.5 }),
    roll: M(0xe6eef5),
  };
  const shadowed = <O extends Obj>(o: O) => ((o.castShadow = o.receiveShadow = true), o);

  function box(w: number, h: number, d: number, m: Mat, x: number, y: number, z: number, parent: Obj = scene) {
    const o = shadowed(new THREE.Mesh(keepG(new THREE.BoxGeometry(w, h, d)), m));
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  }
  function cyl(r: number, h: number, m: Mat, x: number, y: number, z: number, parent: Obj = scene, axis: "x" | "y" | "z" = "y") {
    const o = shadowed(new THREE.Mesh(keepG(new THREE.CylinderGeometry(r, r, h, 20)), m));
    o.position.set(x, y, z);
    if (axis === "x") o.rotation.z = Math.PI / 2;
    if (axis === "z") o.rotation.x = Math.PI / 2;
    parent.add(o);
    return o;
  }
  function beam(a: [number, number, number], b: [number, number, number], s: number, m: Mat, parent: Obj = scene) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const o = shadowed(new THREE.Mesh(keepG(new THREE.BoxGeometry(s, A.distanceTo(B), s)), m));
    o.position.copy(A).add(B).multiplyScalar(0.5);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    parent.add(o);
    return o;
  }
  const lineMat = (color: number) => {
    const m = new THREE.LineBasicMaterial({ color });
    materials.push(m);
    return m;
  };
  /** A camera's view lines: in the main view only. */
  const viewLines = (pts: InstanceType<Three["Vector3"]>[], m: Mat, parent: Obj = scene) => {
    const o = new THREE.LineSegments(keepG(new THREE.BufferGeometry().setFromPoints(pts)), m);
    o.layers.set(VIEW_LINES);
    parent.add(o);
  };

  // ---- floor, walkway lines ----
  const floor = new THREE.Mesh(keepG(new THREE.PlaneGeometry(44, 30)), mat.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(5, 0, 1);
  floor.receiveShadow = true;
  scene.add(floor);
  box(20, 0.005, 0.08, mat.line, 6, 0.004, 5.9);
  box(20, 0.005, 0.08, mat.line, 6, 0.004, 2.9);

  // ---- conveyors ----
  function conveyor(x0: number, x1: number, z0: number, z1: number, h: number, rollersAlong: "x" | "z") {
    const w = Math.abs(x1 - x0), d = Math.abs(z1 - z0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (rollersAlong === "x") {
      box(w, 0.12, 0.06, mat.conv, cx, h - 0.06, z0);
      box(w, 0.12, 0.06, mat.conv, cx, h - 0.06, z1);
      for (let x = Math.min(x0, x1) + 0.08; x < Math.max(x0, x1); x += 0.16) cyl(0.03, d, mat.roller, x, h - 0.03, cz, scene, "z");
      for (let x = Math.min(x0, x1) + 0.3; x < Math.max(x0, x1); x += 1.5) for (const z of [z0, z1]) box(0.05, h - 0.1, 0.05, mat.frame, x, (h - 0.1) / 2, z);
    } else {
      box(0.06, 0.12, d, mat.conv, x0, h - 0.06, cz);
      box(0.06, 0.12, d, mat.conv, x1, h - 0.06, cz);
      for (let z = Math.min(z0, z1) + 0.08; z < Math.max(z0, z1); z += 0.16) cyl(0.03, w, mat.roller, cx, h - 0.03, z, scene, "x");
      for (let z = Math.min(z0, z1) + 0.3; z < Math.max(z0, z1); z += 1.5) for (const x of [x0, x1]) box(0.05, h - 0.1, 0.05, mat.frame, x, (h - 0.1) / 2, z);
    }
  }

  // ---- cases and pallets ----
  const caseGeo = keepG(new THREE.BoxGeometry(CASE.l, CASE.h, CASE.w));
  const caseEdges = keepG(new THREE.EdgesGeometry(caseGeo));
  const tapeGeo = keepG(new THREE.BoxGeometry(CASE.l * 1.002, 0.004, 0.05));
  const edgeMat = lineMat(0x9c7a4c);
  function aCase(x: number, y: number, z: number, parent: Obj = scene, turned = false) {
    const o = shadowed(new THREE.Mesh(caseGeo, mat.caseM));
    o.position.set(x, y + CASE.h / 2, z);
    if (turned) o.rotation.y = Math.PI / 2;
    o.add(new THREE.LineSegments(caseEdges, edgeMat));
    const tape = new THREE.Mesh(tapeGeo, mat.tape);
    tape.position.y = CASE.h / 2 + 0.002;
    o.add(tape);
    parent.add(o);
    return o;
  }
  /** A pallet of 3 x 3 layers: `layers` full ones, then `extra` cases of the next. Returns its top layer's cases. */
  function loadedPallet(x: number, y: number, z: number, layers: number, extra = 0, wrapped = false) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    scene.add(g);
    box(PALLET.l, PALLET.h, PALLET.w, mat.pallet, 0, PALLET.h / 2, 0, g);
    const top: Obj[] = [];
    let n = 0;
    for (let k = 0; k < layers + (extra ? 1 : 0); k++)
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          if (k === layers && n++ >= extra) continue;
          const c = aCase(-0.4 + i * 0.4, PALLET.h + k * CASE.h, -0.33 + j * 0.33, g);
          if (k === layers) top.push(c);
        }
    const film = wrapped ? box(1.24, (layers + (extra ? 1 : 0)) * CASE.h + 0.02, 1.04, mat.film, 0, 0, 0, g) : null;
    if (film) film.position.y = PALLET.h + ((layers + (extra ? 1 : 0)) * CASE.h) / 2 + 0.01;
    return { g, top, film };
  }

  // ---- the robot cell ----
  conveyor(-0.3, 0.3, -8, -1.3, 0.8, "z"); // case infeed
  const infeed: Obj[] = [];
  for (let z = -1.6; z > -7.6; z -= 0.9) infeed.push(aCase(0, 0.8, z, scene, true));
  for (const s of ST) conveyor(s.x - 0.65, s.x + 0.65, 0.3, 3.4, H, "z");
  conveyor(-2.7, 15, 3.9, 5.0, H, "x"); // pallet conveyor to the side check and the wrapper

  // The pallet the walk-through follows: four layers down, the fifth placed case by case, then out to the wrapper.
  const followed = loadedPallet(ST[0].x, H, ST[0].z, 4, 9, true);
  loadedPallet(ST[1].x, H, ST[1].z, 0); // station B: an empty pallet waiting
  loadedPallet(14.2, H, LINE_Z, 5, 0, true); // wrapped, leaving

  // a 4-axis palletizer
  cyl(0.55, 0.25, mat.robotDark, 0, 0.125, 0);
  const turret = new THREE.Group();
  turret.position.y = 0.25;
  turret.rotation.y = FACING.pick;
  scene.add(turret);
  cyl(0.45, 0.7, mat.robot, 0, 0.35, 0, turret);
  box(0.5, 0.35, 0.7, mat.robot, 0, 0.85, 0, turret);
  beam([0, 1.0, 0], [0, 2.55, -0.35], 0.3, mat.robot, turret);
  beam([0, 2.55, -0.35], [0, 2.6, -0.9], 0.34, mat.robot, turret);
  beam([0, 2.55, -0.35], [0, 2.75, 2.15], 0.26, mat.robot, turret);
  box(0.36, 0.36, 0.5, mat.robot, 0, 2.55, -1.05, turret);
  cyl(0.12, 0.5, mat.robotDark, 0, 2.5, 2.15, turret);
  box(0.5, 0.08, 0.4, mat.robotDark, 0, 2.21, 2.15, turret);
  aCase(0, 2.17 - CASE.h, 2.15, turret);

  // safety fence, open at the infeed, the two pallet exits and an access gate
  const F = { x0: -4.0, x1: 4.0, z0: -2.4, z1: 3.0, h: 2.2 };
  function fenceRun(a: [number, number], b: [number, number], gaps: [number, number][] = []) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = (t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const step = 1.4 / len;
    for (let t = 0; t < 1 - 1e-6; ) {
      const t1 = Math.min(1, t + step);
      const [x, z] = at(t);
      box(0.06, F.h, 0.06, mat.fence, x, F.h / 2, z);
      if (!gaps.some(([g0, g1]) => t < g1 && t1 > g0)) {
        const [x1, z1] = at(t1);
        const p = new THREE.Mesh(keepG(new THREE.PlaneGeometry(Math.hypot(x1 - x, z1 - z), F.h - 0.25)), mat.mesh);
        p.position.set((x + x1) / 2, (F.h - 0.25) / 2 + 0.2, (z + z1) / 2);
        p.rotation.y = -Math.atan2(z1 - z, x1 - x);
        scene.add(p);
        beam([x, F.h, z], [x1, F.h, z1], 0.04, mat.fence);
        beam([x, 0.2, z], [x1, 0.2, z1], 0.04, mat.fence);
      }
      t = t1;
    }
    const [xe, ze] = at(1);
    box(0.06, F.h, 0.06, mat.fence, xe, F.h / 2, ze);
  }
  const along = (x: number) => (x - F.x0) / (F.x1 - F.x0);
  fenceRun([F.x0, F.z1], [F.x1, F.z1], ST.map((s) => [along(s.x - 0.8), along(s.x + 0.8)] as [number, number]));
  fenceRun([F.x0, F.z0], [F.x1, F.z0], [[along(-0.5), along(0.5)]]);
  fenceRun([F.x0, F.z0], [F.x0, F.z1]);
  fenceRun([F.x1, F.z0], [F.x1, F.z1], [[0.35, 0.6]]);
  for (const s of ST) for (const dx of [-0.8, 0.8]) box(0.07, 1.9, 0.07, mat.curtain, s.x + dx, 0.95, F.z1);
  box(1.2, 2.0, 0.5, mat.cabinet, -5.4, 1.0, 1.2);
  box(0.5, 0.35, 0.06, mat.screen, 4.6, 1.45, 1.6).rotation.y = -Math.PI / 2;
  box(0.08, 1.3, 0.08, mat.frame, 4.6, 0.65, 1.6);

  // ---- ours: a camera about 4 m above each station, on a beam across the cell, clear of the robot ----
  const blue = lineMat(OURS);
  for (const x of [F.x0, F.x1]) beam([x, 0, ST[0].z], [x, CAM_H + 0.25, ST[0].z], 0.14, mat.ours);
  beam([F.x0, CAM_H + 0.25, ST[0].z], [F.x1, CAM_H + 0.25, ST[0].z], 0.14, mat.ours);
  for (const s of ST) {
    box(0.08, 0.1, 0.08, mat.ours, s.x, CAM_H + 0.12, s.z);
    box(0.16, 0.2, 0.16, mat.ours, s.x, CAM_H, s.z);
    cyl(0.05, 0.08, mat.robotDark, s.x, CAM_H - 0.14, s.z);
    for (const dx of [-0.45, 0.45]) box(0.5, 0.05, 0.12, s === ST[0] ? mat.flash : mat.light, s.x + dx, CAM_H + 0.05, s.z);
    const apex = new THREE.Vector3(s.x, CAM_H - 0.18, s.z);
    const deck = H + PALLET.h;
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new THREE.Vector3(s.x + a * 0.8, deck, s.z + b * 0.68));
    viewLines([...c.flatMap((p) => [apex, p]), ...c.flatMap((p, i) => [p, c[(i + 1) % 4]])], blue);
  }

  // ---- ours: the side check, a rotating boom at a stop before the wrapper ----
  const { pivotY, r: R } = SC;
  beam([SC.x, 0, SC.z - 2.55], [SC.x, pivotY + 0.35, SC.z - 2.55], 0.18, mat.ours);
  beam([SC.x, pivotY + 0.35, SC.z - 2.55], [SC.x, pivotY + 0.35, SC.z], 0.18, mat.ours);
  box(0.32, 0.3, 0.32, mat.ours, SC.x, pivotY + 0.2, SC.z); // stepper and gearbox
  const boom = new THREE.Group();
  boom.position.set(SC.x, pivotY, SC.z);
  boom.rotation.y = BOOM_HOME;
  scene.add(boom);
  beam([0, 0, 0], [R, 0, 0], 0.09, mat.ours, boom);
  beam([R, 0, 0], [R, -2.35, 0], 0.09, mat.ours, boom);
  box(0.2, 0.16, 0.16, mat.ours, R - 0.12, -2.0, 0, boom);
  box(0.06, 0.4, 0.3, mat.light, R - 0.05, -1.55, 0, boom);
  {
    const apex = new THREE.Vector3(R - 0.24, -2.0, 0);
    const fx = PALLET.w / 2, top = H + PALLET.h + 5 * CASE.h + 0.1 - pivotY, bot = H - pivotY;
    const c = [[fx, top, -0.7], [fx, top, 0.7], [fx, bot, 0.7], [fx, bot, -0.7]].map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    viewLines([...c.flatMap((p) => [apex, p]), ...c.flatMap((p, i) => [p, c[(i + 1) % 4]])], blue, boom);
  }
  const ringMat = new THREE.MeshBasicMaterial({ color: OURS });
  materials.push(ringMat);
  const ring = new THREE.Mesh(keepG(new THREE.RingGeometry(R - 0.03, R + 0.03, 96)), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(SC.x, 0.01, SC.z);
  scene.add(ring);
  box(0.06, 0.25, 1.1, mat.curtain, SC.x + 0.75, H + 0.12, SC.z); // pallet stop

  // ---- stretch wrapper: a rotary arm over the conveyor ----
  for (const dz of [-1.9, 1.9]) beam([WR.x, 0, WR.z + dz], [WR.x, 3.4, WR.z + dz], 0.22, mat.steel);
  beam([WR.x, 3.4, WR.z - 1.9], [WR.x, 3.4, WR.z + 1.9], 0.26, mat.steel);
  const wrapArm = new THREE.Group();
  wrapArm.position.set(WR.x, 3.25, WR.z);
  wrapArm.rotation.y = 0.9;
  scene.add(wrapArm);
  beam([0, 0, 0], [1.45, 0, 0], 0.14, mat.steel, wrapArm);
  beam([1.45, 0, 0], [1.45, -3.0, 0], 0.12, mat.steel, wrapArm);
  cyl(0.09, 0.5, mat.roll, 1.32, -1.6, 0, wrapArm);

  // ---- flow arrows ----
  for (const [x0, z0, x1, z1] of [[1.0, -6.5, 1.0, -3.2], [-0.9, 2.4, -0.9, 3.6], [3.5, 5.5, 6.0, 5.5], [8.6, 5.5, 10.4, 5.5], [12.8, 5.5, 15.2, 5.5]]) {
    const dir = new THREE.Vector3(x1 - x0, 0, z1 - z0);
    const len = dir.length();
    const a = new THREE.ArrowHelper(dir.normalize(), new THREE.Vector3(x0, 0.03, z0), len, 0x2a323b, 0.35, 0.25);
    geometries.push(a.line.geometry, a.cone.geometry);
    scene.add(a);
  }

  // ---- labels ----
  const labels = new Map<LabelKey, Obj>([
    ["cam2", tag("Camera 2: one per pallet station, about 4 m up", ST[0].x, CAM_H + 0.7, ST[0].z, true)],
    ["cam3", tag("Camera 3: rotating boom, the four sides", SC.x, pivotY + 0.8, SC.z, true)],
    ["robot", tag("Robot palletizer", 0, 3.5, 0.6)],
    ["infeed", tag("Case infeed", 0, 1.5, -6.2)],
    ["fence", tag("Safety fence", F.x0, F.h + 0.4, -0.6)],
    ["curtain", tag("Light curtain", ST[1].x + 0.8, 2.2, F.z1)],
    ["stationA", tag("Station A: building", ST[0].x - 0.2, 2.4, ST[0].z + 0.2)],
    ["stationB", tag("Station B: empty pallet", ST[1].x, 1.1, ST[1].z)],
    ["plc", tag("PLC cabinet", -5.4, 2.4, 1.2)],
    ["panel", tag("Operator panel", 4.6, 2.0, 1.6)],
    ["wrapper", tag("Stretch wrapper", WR.x, 3.9, WR.z)],
    ["conveyor", tag("Pallet conveyor", 3.0, 1.0, LINE_Z)],
  ]);

  return { geometries, materials, labels, turret, boom, wrapArm, infeed, mover: followed.g, topLayer: followed.top, film: followed.film!, flash: mat.flash };
}
