"""Build the damage model's training crops: one case per image, labelled damaged or intact.

The damage model never sees a whole photo. On the phone the carton model outlines each case and the
damage model judges one crop at a time, so training uses crops made the same way:

1. Packages set (Roboflow "Damaged vs good packages", CC BY 4.0, folder format, already on disk):
   the carton model finds the case in each photo and it is cropped with a margin. If no case is
   found, the whole photo is used (these photos are mostly one package filling the frame).
2. Roboflow detection sets, optional (--roboflow workspace/project/version, repeatable): downloaded
   with the private API key from training/.env, each labelled box cropped. A set is refused unless
   the Roboflow API reports its licence as CC BY 4.0.
3. SCD (already converted by prepare_scd.py): intact cases cropped from their outlines, which look
   like our stacked-carton photos.

Crops smaller than --min-px across are skipped, the same rule as on the phone. Near-duplicate images
(perceptual hash) are grouped across every source before splitting, so the same picture can't land in
both training and test. Output, never committed:
  data/damage/crops/{train,val,test}/{damaged,intact}/*.jpg
  data/damage/manifest.csv    one row per crop: split, label, source, original image, group

    .venv-train\\Scripts\\python -I training/prepare_damage.py
    .venv-train\\Scripts\\python -I training/prepare_damage.py --roboflow damages-shoeg/damaged_boxes-3oeks/1
"""
import argparse
import csv
import json
import os
import random
import shutil
import sys
import zipfile
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "damage"
SCD_YOLO = DATA / "scd" / "yolo"
CARTON_MODEL = DATA / "models" / "carton-seg-v1.pt"
DEFAULT_PACKAGES = Path("Z:/projects/vision-inspection/data/packages")
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
STORE_PX = 256  # crops are stored a little larger than the 224 px model input, for augmentation
PAD = (114, 114, 114)  # letterbox grey, the same value the phone uses

DAMAGED_WORDS = ("damag", "dent", "crush", "torn", "tear", "broken", "hole", "wet", "defect")
# Checked first, so "undamaged", "non-damaged" and "no damage" are intact. No short words like "ok":
# "broken" contains it. Anything unusual (a set calling intact cases "well") is mapped with --label.
INTACT_WORDS = ("intact", "good", "normal", "undamag", "non-damag", "non damag", "nondamag", "not damag",
                "no damage", "no_damage", "perfect")


def rf_stem(name: str) -> str:
    """Roboflow names files '<original>_jpg.rf.<hash>.jpg'; augmented copies share the original part."""
    return Path(name).name.split(".rf.")[0]


def letterbox(img: np.ndarray, size: int = STORE_PX) -> np.ndarray:
    h, w = img.shape[:2]
    s = size / max(h, w)
    img = cv2.resize(img, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    h, w = img.shape[:2]
    top, left = (size - h) // 2, (size - w) // 2
    return cv2.copyMakeBorder(img, top, size - h - top, left, size - w - left, cv2.BORDER_CONSTANT, value=PAD)


def crop_box(img: np.ndarray, x0: float, y0: float, x1: float, y1: float, margin: float = 0.08) -> np.ndarray:
    h, w = img.shape[:2]
    mx, my = (x1 - x0) * margin, (y1 - y0) * margin
    xa, ya = max(0, int(x0 - mx)), max(0, int(y0 - my))
    xb, yb = min(w, int(round(x1 + mx))), min(h, int(round(y1 + my)))
    return img[ya:yb, xa:xb]


def dhash(img: np.ndarray) -> int:
    g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (9, 8), interpolation=cv2.INTER_AREA)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2)


def label_for(name: str, overrides: dict[str, str] | None = None) -> str | None:
    n = name.lower()
    if overrides and n in overrides:
        return None if overrides[n] == "skip" else overrides[n]
    if any(w in n for w in INTACT_WORDS):
        return "intact"
    if any(w in n for w in DAMAGED_WORDS):
        return "damaged"
    return None


class Crops:
    def __init__(self) -> None:
        self.rows: list[dict] = []
        self.images: list[np.ndarray] = []
        self.skipped_small = 0

    def add(self, crop: np.ndarray, label: str, source: str, origin: str, min_px: int, note: str = "",
            same_photo: str = "") -> None:
        """same_photo: crops sharing this key (one photo and its augmented copies) stay in one split."""
        if crop.size == 0 or min(crop.shape[:2]) < min_px:
            self.skipped_small += 1
            return
        self.images.append(letterbox(crop))
        self.rows.append({"label": label, "source": source, "origin": origin, "note": note, "hash": dhash(crop),
                          "photo": f"{source}|{same_photo or origin}"})


_carton = None


def largest_case(img: np.ndarray, device) -> tuple[np.ndarray, str]:
    """Crop the biggest case the carton model finds; the whole photo if none is big enough."""
    global _carton
    if _carton is None:
        from ultralytics import YOLO

        _carton = YOLO(str(CARTON_MODEL)) if CARTON_MODEL.exists() else False
        if not _carton:
            print(f"  {CARTON_MODEL.name} not found: using whole photos")
    if _carton:
        r = _carton.predict(img, imgsz=640, conf=0.25, device=device, verbose=False)[0]
        if r.boxes is not None and len(r.boxes):
            areas = (r.boxes.xyxy[:, 2] - r.boxes.xyxy[:, 0]) * (r.boxes.xyxy[:, 3] - r.boxes.xyxy[:, 1])
            x0, y0, x1, y1 = r.boxes.xyxy[int(areas.argmax())].tolist()
            # A tiny detection in a photo of one package is more likely a label than the case.
            if (x1 - x0) * (y1 - y0) > 0.15 * img.shape[0] * img.shape[1]:
                return crop_box(img, x0, y0, x1, y1), "carton model crop"
    return img, "whole photo"


def from_folder(folder: Path, source: str, crops: Crops, min_px: int, device, overrides: dict[str, str]) -> None:
    """A set labelled per photo, one folder per class (Roboflow "folder" export)."""
    files = sorted(p for p in folder.rglob("*") if p.suffix.lower() in IMAGE_EXT)
    mapping = {d: label_for(d, overrides) for d in sorted({p.parent.name for p in files})}
    print(f"  {source}: folders {mapping}")
    counts = {"damaged": 0, "intact": 0, "skipped": 0, "cropped": 0}
    for p in files:
        lab = mapping[p.parent.name]
        if lab is None:
            counts["skipped"] += 1
            continue
        img = cv2.imread(str(p), cv2.IMREAD_COLOR)
        if img is None:
            continue
        crop, note = largest_case(img, device)
        counts["cropped"] += note != "whole photo"
        before = len(crops.rows)
        crops.add(crop, lab, source, p.relative_to(folder).as_posix(), min_px, note, same_photo=rf_stem(p.name))
        counts[lab] += len(crops.rows) - before
    print(f"    {counts['damaged']} damaged, {counts['intact']} intact; carton model found the case in "
          f"{counts['cropped']} of {len(files) - counts['skipped']}; {counts['skipped']} in other folders skipped")


def read_key() -> str:
    env = ROOT / "training" / ".env"
    key = os.environ.get("ROBOFLOW_API_KEY", "")
    if not key and env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            if line.startswith("ROBOFLOW_API_KEY="):
                key = line.split("=", 1)[1].strip().strip("'\"")
    if not key:
        sys.exit("No ROBOFLOW_API_KEY in training/.env")
    if key.startswith("rf_"):
        sys.exit("training/.env holds a publishable key (rf_...). Downloads need the Private API Key: "
                 "Roboflow > Settings > API Keys.")
    return key


def from_roboflow(spec: str, crops: Crops, min_px: int, device, overrides: dict[str, str]) -> None:
    import requests

    try:
        ws, proj, ver = spec.split("/")
    except ValueError:
        sys.exit(f"--roboflow wants workspace/project/version, got {spec}")
    key = read_key()

    def get(url: str) -> dict:
        r = requests.get(url, params={"api_key": key}, timeout=120)
        if r.status_code != 200:  # never print the URL: it would carry the key
            msg = r.json().get("error", {}).get("message", "") if "json" in r.headers.get("content-type", "") else ""
            sys.exit(f"Roboflow said HTTP {r.status_code} for {spec}. {msg}")
        return r.json()

    info = get(f"https://api.roboflow.com/{ws}/{proj}").get("project", {})
    licence = (info.get("license") or "").strip()
    if licence.upper().replace("-", " ") != "CC BY 4.0":
        sys.exit(f"{ws}/{proj} is licensed '{licence or 'unknown'}', not CC BY 4.0: not used.")
    kind = info.get("type", "")
    fmt = "folder" if kind == "classification" else "coco"
    raw = OUT / "raw" / f"{ws}__{proj}__v{ver}"
    if not raw.exists():
        print(f"  downloading {ws}/{proj} v{ver} ({kind}, {fmt} format) ...", flush=True)
        link = get(f"https://api.roboflow.com/{ws}/{proj}/{ver}/{fmt}")["export"]["link"]
        part = raw.with_name(raw.name + ".partial")
        if part.exists():
            shutil.rmtree(part)
        part.mkdir(parents=True)
        zpath = part / "export.zip"
        with requests.get(link, stream=True, timeout=600) as r:
            r.raise_for_status()
            with open(zpath, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
        with zipfile.ZipFile(zpath) as z:
            for n in z.namelist():
                t = (part / n).resolve()
                if part.resolve() not in t.parents and t != part.resolve():
                    sys.exit(f"Refusing zip entry outside the folder: {n}")
            z.extractall(part)
        zpath.unlink()
        part.rename(raw)  # only a complete download gets the final name
    source = f"roboflow:{ws}/{proj}"
    if fmt == "folder":
        from_folder(raw, source, crops, min_px, device, overrides)
        return
    counts = {"damaged": 0, "intact": 0, "skipped": 0}
    mapping: dict[str, str | None] = {}
    for ann_file in sorted(raw.rglob("_annotations.coco.json")):
        coco = json.loads(ann_file.read_text(encoding="utf-8"))
        cats = {c["id"]: label_for(c["name"], overrides) for c in coco["categories"]}
        names = {c["id"]: c["name"] for c in coco["categories"]}
        mapping.update({names[i]: cats[i] for i in cats})
        imgs = {i["id"]: i for i in coco["images"]}
        cache: dict[int, np.ndarray | None] = {}
        for a in coco["annotations"]:
            lab = cats.get(a["category_id"])
            if lab is None:
                counts["skipped"] += 1
                continue
            iid = a["image_id"]
            if iid not in cache:
                cache = {iid: cv2.imread(str(ann_file.parent / imgs[iid]["file_name"]), cv2.IMREAD_COLOR)}
            img = cache[iid]
            if img is None:
                continue
            x, y, w, h = a["bbox"]
            before = len(crops.rows)
            crops.add(crop_box(img, x, y, x + w, y + h), lab, source, f"{imgs[iid]['file_name']}#{a['id']}", min_px,
                      names[a["category_id"]], same_photo=rf_stem(imgs[iid]["file_name"]))
            counts[lab] += len(crops.rows) - before
    print(f"  {source} v{ver} ({licence}): labels {mapping}")
    print(f"    {counts['damaged']} damaged, {counts['intact']} intact crops; {counts['skipped']} boxes skipped")


def jitter_box(x0: float, y0: float, x1: float, y1: float, amount: float, rng: random.Random) -> tuple[float, ...]:
    """Moves each side by up to `amount` of the box's size, in or out: the carton model's boxes in the
    app are looser and less exact than hand-drawn outlines, often with a strip of a neighbour."""
    w, h = x1 - x0, y1 - y0
    return (x0 + rng.uniform(-amount, amount) * w, y0 + rng.uniform(-amount, amount) * h,
            x1 + rng.uniform(-amount, amount) * w, y1 + rng.uniform(-amount, amount) * h)


def from_scd(n: int, crops: Crops, min_px: int, seed: int, per_photo: int = 2, jitter: float = 0.0) -> None:
    """Intact cases from SCD's warehouse photos: stacked, in ordinary light, some cut off by the photo's
    edge, which is what the app sees and what the parcel sets lack."""
    labels = sorted((SCD_YOLO / "labels" / "train").glob("*.txt"))
    if not labels:
        print("  SCD not converted: skipped")
        return
    rng = random.Random(seed)
    rng.shuffle(labels)
    taken = 0
    for lab in labels:
        if taken >= n:
            break
        img = cv2.imread(str(SCD_YOLO / "images" / "train" / f"{lab.stem}.jpg"), cv2.IMREAD_COLOR)
        if img is None:
            continue
        h, w = img.shape[:2]
        polys = [np.asarray(l.split()[1:], dtype=float).reshape(-1, 2) * [w, h] for l in lab.read_text().splitlines() if len(l.split()) > 6]
        rng.shuffle(polys)
        for p in polys[:per_photo]:  # a few cases per photo, for variety
            before = len(crops.rows)
            box = (*p.min(0), *p.max(0))
            if jitter:
                box = jitter_box(*box, jitter, rng)
            crops.add(crop_box(img, *box), "intact", "scd", f"{lab.stem}.jpg", min_px)
            taken += len(crops.rows) - before
    print(f"  SCD: {taken} intact case crops")


def group_duplicates(hashes: list[int], photos: list[str], max_bits: int) -> list[int]:
    """Union-find: crops from the same photo (or its augmented copies), or within max_bits of each
    other by perceptual hash, share a group, and a group is never split across train and test."""
    h = np.array(hashes, dtype=np.uint64)
    parent = list(range(len(h)))
    first: dict[str, int] = {}

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, ph in enumerate(photos):
        j = first.setdefault(ph, i)
        if j != i:
            ra, rb = find(j), find(i)
            if ra != rb:
                parent[rb] = ra
    for i in range(len(h)):
        x = np.bitwise_xor(h[i + 1 :], h[i])
        dist = np.unpackbits(x.view(np.uint8).reshape(-1, 8), axis=1).sum(1) if len(x) else np.array([])
        for j in np.nonzero(dist <= max_bits)[0]:
            a, b = find(i), find(i + 1 + int(j))
            if a != b:
                parent[b] = a
    return [find(i) for i in range(len(h))]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--packages", type=Path, default=DEFAULT_PACKAGES, help="Roboflow packages set, folder format")
    ap.add_argument("--roboflow", action="append", default=[], help="workspace/project/version of a CC BY 4.0 set")
    ap.add_argument("--scd", type=int, default=1000, help="intact SCD case crops to add")
    ap.add_argument("--scd-per-photo", type=int, default=2, help="most SCD cases taken from one photo")
    ap.add_argument("--scd-jitter", type=float, default=0.0, help="move each side of an SCD box by up to this share of its size")
    ap.add_argument("--min-px", type=int, default=64, help="skip crops smaller than this across")
    ap.add_argument("--dup-bits", type=int, default=4, help="perceptual-hash distance counted as a near-duplicate")
    ap.add_argument("--exclude", type=Path, help="text file of origins to leave out (one per line), e.g. mislabelled photos")
    ap.add_argument("--label", action="append", default=[], metavar="NAME=damaged|intact|skip",
                    help="map a dataset's label or folder name, e.g. well=intact (case-insensitive)")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    overrides = {}
    for item in args.label:
        name, _, lab = item.partition("=")
        if lab not in ("damaged", "intact", "skip"):
            sys.exit(f"--label {item}: use NAME=damaged, NAME=intact or NAME=skip")
        overrides[name.strip().lower()] = lab

    import torch

    device = 0 if torch.cuda.is_available() else "cpu"
    excluded = set()
    if args.exclude and args.exclude.exists():
        excluded = {l.strip() for l in args.exclude.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")}

    crops = Crops()
    print("Collecting crops:")
    if args.packages.exists():
        from_folder(args.packages, "packages", crops, args.min_px, device, overrides)
    else:
        print(f"  packages set not found at {args.packages}: skipped")
    for spec in args.roboflow:
        from_roboflow(spec, crops, args.min_px, device, overrides)
    from_scd(args.scd, crops, args.min_px, args.seed, args.scd_per_photo, args.scd_jitter)

    keep = [i for i, r in enumerate(crops.rows) if r["origin"] not in excluded]
    if len(keep) < len(crops.rows):
        print(f"  left out {len(crops.rows) - len(keep)} crops listed in {args.exclude}")
    rows = [crops.rows[i] for i in keep]
    images = [crops.images[i] for i in keep]

    groups = group_duplicates([r["hash"] for r in rows], [r["photo"] for r in rows], args.dup_bits)
    # Split whole groups, stratified by label and source, 70 / 15 / 15.
    by_key: dict[tuple, list[int]] = {}
    for i, r in enumerate(rows):
        by_key.setdefault((r["label"], r["source"]), []).append(groups[i])
    split_of_group: dict[int, str] = {}
    rng = random.Random(args.seed)
    for key in sorted(by_key):
        gs = sorted(set(by_key[key]) - set(split_of_group))
        rng.shuffle(gs)
        n = len(gs)
        for k, g in enumerate(gs):
            split_of_group[g] = "test" if k < round(0.15 * n) else "val" if k < round(0.30 * n) else "train"

    if (OUT / "crops").exists():
        shutil.rmtree(OUT / "crops")
    OUT.mkdir(parents=True, exist_ok=True)
    counts: dict[tuple, int] = {}
    with open(OUT / "manifest.csv", "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=["file", "split", "label", "source", "origin", "note", "group"])
        wr.writeheader()
        for i, (r, img) in enumerate(zip(rows, images)):
            split = split_of_group[groups[i]]
            d = OUT / "crops" / split / r["label"]
            d.mkdir(parents=True, exist_ok=True)
            name = f"{i:05d}.jpg"
            cv2.imwrite(str(d / name), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
            wr.writerow({"file": f"{split}/{r['label']}/{name}", "split": split, "label": r["label"], "source": r["source"],
                         "origin": r["origin"], "note": r["note"], "group": groups[i]})
            counts[(split, r["label"])] = counts.get((split, r["label"]), 0) + 1
    print(f"{len(rows)} crops ({crops.skipped_small} too small, skipped) in {len(set(groups))} groups: crops from one photo, "
          f"its augmented copies or near-duplicates stay together")
    for split in ("train", "val", "test"):
        print(f"  {split:5s}  damaged {counts.get((split, 'damaged'), 0):5d}   intact {counts.get((split, 'intact'), 0):5d}")
    print(f"Saved to {OUT / 'crops'} and {OUT / 'manifest.csv'}")


if __name__ == "__main__":
    main()
