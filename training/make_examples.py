"""Pick a few training photos to show on the How it works page, with the outlines the model learns from.

Works on the converted set (run prepare_scd.py first). Two steps, so a person looks at every photo
before it is published: SCD photos are real warehouse scenes and can show people or brand names.

1. Contact sheets of random candidates, for a person to review (written outside the repo):
       .venv-train\\Scripts\\python -I training/make_examples.py sheets <folder> [--count 24]
2. Export the chosen ones (names as printed on the sheets):
       .venv-train\\Scripts\\python -I training/make_examples.py export name1 name2 ...

Export writes public/training-examples/: one small JPEG per photo plus manifest.json holding each
photo's carton outlines, which the page draws over the photo. SCD is CC BY-NC-SA 4.0: the page
credits the authors and says the photos keep that licence.
"""
import argparse
import json
import random
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
YOLO = ROOT / "data" / "scd" / "yolo"
OUT = ROOT / "public" / "training-examples"
SPLIT = "train"  # the page shows what the model was trained on


def load(stem: str) -> tuple[np.ndarray, list[np.ndarray]]:
    img = cv2.imread(str(YOLO / "images" / SPLIT / f"{stem}.jpg"), cv2.IMREAD_COLOR)
    if img is None:
        sys.exit(f"No training image named {stem}")
    polys = []
    for line in (YOLO / "labels" / SPLIT / f"{stem}.txt").read_text(encoding="utf-8").splitlines():
        v = line.split()[1:]
        if len(v) >= 6:
            polys.append(np.asarray(v, dtype=np.float64).reshape(-1, 2))
    return img, polys


def sheets(folder: Path, count: int, seed: int) -> None:
    labels = sorted((YOLO / "labels" / SPLIT).glob("*.txt"))
    if not labels:
        sys.exit(f"No converted training set in {YOLO}. Run prepare_scd.py first.")
    # Photos with a readable number of cartons: enough to be interesting, few enough to see each one.
    good = [p.stem for p in labels if 4 <= sum(1 for _ in p.open(encoding="utf-8")) <= 40]
    picks = random.Random(seed).sample(good, min(count, len(good)))
    folder.mkdir(parents=True, exist_ok=True)
    thumb_w, cols = 400, 3
    for s in range(0, len(picks), 6):
        tiles = []
        for stem in picks[s : s + 6]:
            img, polys = load(stem)
            h, w = img.shape[:2]
            t = cv2.resize(img, (thumb_w, round(h * thumb_w / w)), interpolation=cv2.INTER_AREA)
            cv2.rectangle(t, (0, 0), (thumb_w, 26), (0, 0, 0), -1)
            cv2.putText(t, f"{stem}  ({len(polys)})", (6, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1)
            tiles.append(t)
        th = max(t.shape[0] for t in tiles)
        tiles = [cv2.copyMakeBorder(t, 0, th - t.shape[0], 0, 0, cv2.BORDER_CONSTANT, value=(255, 255, 255)) for t in tiles]
        while len(tiles) % cols:
            tiles.append(np.full_like(tiles[0], 255))
        rows = [np.hstack(tiles[i : i + cols]) for i in range(0, len(tiles), cols)]
        path = folder / f"sheet-{s // 6 + 1}.jpg"
        cv2.imwrite(str(path), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])
        print(path)


def export(stems: list[str], width: int) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.jpg"):
        old.unlink()
    items = []
    for stem in stems:
        img, polys = load(stem)
        h, w = img.shape[:2]
        if w > width:
            img = cv2.resize(img, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)
            h, w = img.shape[:2]
        file = f"{len(items) + 1:02d}.jpg"  # neutral names: nothing from the source file names
        cv2.imwrite(str(OUT / file), img, [cv2.IMWRITE_JPEG_QUALITY, 80, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
        items.append({
            "file": file,
            "width": w,
            "height": h,
            # Outlines in 0..1 of the photo's size, rounded: plenty for drawing.
            "outlines": [[round(float(x), 4) for x in p.reshape(-1)] for p in polys],
        })
    manifest = {
        "source": "SCD, Live Stacked Carton Dataset (Yang, Wang et al., Sensors 2022)",
        "licence": "CC BY-NC-SA 4.0",
        "url": "https://github.com/yancie-yjr/scd.github.io",
        "items": items,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")
    kb = sum(p.stat().st_size for p in OUT.iterdir()) / 1024
    print(f"{len(items)} examples, {kb:.0f} KB in {OUT}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sheets", help="write contact sheets of candidates for review")
    s.add_argument("folder", type=Path)
    s.add_argument("--count", type=int, default=24)
    s.add_argument("--seed", type=int, default=0)
    e = sub.add_parser("export", help="export the chosen photos for the page")
    e.add_argument("stems", nargs="+")
    e.add_argument("--width", type=int, default=560)
    args = ap.parse_args()
    if args.cmd == "sheets":
        sheets(args.folder, args.count, args.seed)
    else:
        export(args.stems, args.width)


if __name__ == "__main__":
    main()
