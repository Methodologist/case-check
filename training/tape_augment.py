"""Paint packing tape onto the cartons of a YOLO segmentation dataset, keeping every carton's outline whole.

The outline model learned cartons from SCD, where few tops carry tape. A strip of tape with two bright,
parallel edges near a carton's side looks to it like the gap between two cartons, so it ended the outline at
the tape. Painted tape, drawn anywhere on a carton (centred, near an edge, across, doubled) while its label
stays the whole carton, teaches it that a tape edge is not a carton edge. Nothing is labelled by hand.

    .venv-train\\Scripts\\python -I training/tape_augment.py                  # data/scd/yolo -> data/scd-tape/yolo
    .venv-train\\Scripts\\python -I training/tape_augment.py --preview 12     # 12 examples to data/scd-tape/preview/

Train and val: each photo gets tape with probability --share (its other photos are copied as they are).
Test: SCD's own test photos unchanged (images/test, the score comparable with v1's), and a taped copy of
them (images/test_tape), to measure how well each model copes with tape.
"""
import argparse
import random
import shutil
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def read_polygons(label: Path, w: int, h: int) -> list[np.ndarray]:
    """Each carton's outline from a YOLO segmentation label, in pixels."""
    out = []
    for line in label.read_text().split("\n"):
        v = line.split()
        if len(v) < 7:
            continue
        xy = np.array(v[1:], dtype=np.float32).reshape(-1, 2) * (w, h)
        out.append(xy.astype(np.int32))
    return out


def strip_mask(shape, centre, angle_deg, length, width) -> np.ndarray:
    """A filled rotated rectangle: the tape, as long as `length`, `width` across."""
    m = np.zeros(shape, np.uint8)
    box = cv2.boxPoints(((float(centre[0]), float(centre[1])), (float(length), float(width)), float(angle_deg)))
    cv2.fillPoly(m, [box.astype(np.int32)], 255)
    return m


def edge_lines(shape, centre, angle_deg, length, width, thick) -> list[np.ndarray]:
    """The tape's two long edges, as thin masks."""
    a = np.deg2rad(angle_deg)
    along = np.array([np.cos(a), np.sin(a)])
    across = np.array([-np.sin(a), np.cos(a)])
    out = []
    for s in (-1, 1):
        m = np.zeros(shape, np.uint8)
        mid = np.array(centre) + s * across * width / 2
        p0, p1 = mid - along * length / 2, mid + along * length / 2
        cv2.line(m, tuple(int(round(c)) for c in p0), tuple(int(round(c)) for c in p1), 255, thick, cv2.LINE_AA)
        out.append(m)
    return out


def blend(img: np.ndarray, mask: np.ndarray, colour, alpha: float) -> np.ndarray:
    """img with `colour` laid over it where mask is set, `alpha` opaque (mask's own 0..255 scales it)."""
    a = (mask.astype(np.float32) / 255.0 * alpha)[..., None]
    c = np.broadcast_to(np.array(colour, np.float32), img.shape) if np.ndim(colour) == 1 else colour.astype(np.float32)
    return (img.astype(np.float32) * (1 - a) + c * a).clip(0, 255).astype(np.uint8)


def tape_carton(img: np.ndarray, poly: np.ndarray, rng: random.Random) -> np.ndarray:
    """One or two strips of tape across one carton, clipped to its outline."""
    h, w = img.shape[:2]
    (cx, cy), (rw, rh), ang = cv2.minAreaRect(poly)
    if min(rw, rh) < 24:  # too small to carry visible tape
        return img
    inside = np.zeros((h, w), np.uint8)
    cv2.fillPoly(inside, [poly], 255)
    thick = max(1, round(min(h, w) / 480))
    strips = 1 if rng.random() < 0.75 else 2
    # Along the rectangle's first side (angle `ang`) or its second (ang + 90).
    along_first = rng.random() < 0.5
    for k in range(strips):
        first = along_first if k == 0 or rng.random() < 0.5 else not along_first
        length, span = (rw, rh) if first else (rh, rw)
        a = ang if first else ang + 90
        width = max(4.0, span * rng.uniform(0.06, 0.2))
        # Centred (a sealed flap seam) half the time; otherwise towards an edge, where it looks most like a gap.
        off = rng.uniform(-0.08, 0.08) if rng.random() < 0.5 else rng.choice((-1, 1)) * rng.uniform(0.15, 0.42)
        if strips == 2 and k == 1 and first == along_first:
            off = -off if abs(off) > 0.1 else off + rng.choice((-1, 1)) * rng.uniform(0.15, 0.3)  # H-taped
        rad = np.deg2rad(a)
        across = np.array([-np.sin(rad), np.cos(rad)])
        centre = np.array([cx, cy]) + across * off * span
        body = cv2.bitwise_and(strip_mask((h, w), centre, a, length * 1.2, width), inside)
        body = cv2.GaussianBlur(body, (3, 3), 0)
        style = rng.random()
        if style < 0.45:  # clear tape: a little lighter and greyer, glossy
            lighter = (img.astype(np.float32) * rng.uniform(0.75, 0.9) + rng.uniform(40, 80)).clip(0, 255)
            img = blend(img, body, lighter, rng.uniform(0.3, 0.65))
        elif style < 0.85:  # brown packing tape: tan, its channels moving together, a little see-through
            r = rng.uniform(165, 205)
            colour = (r * rng.uniform(0.45, 0.58), r * rng.uniform(0.72, 0.8), r)  # BGR
            img = blend(img, body, colour, rng.uniform(0.6, 0.85))
        else:  # white or printed tape
            v = rng.uniform(200, 235)
            img = blend(img, body, (v, v, v), rng.uniform(0.55, 0.8))
        # The edges: bright where the tape catches the light, sometimes a dark line of shadow.
        if rng.random() < 0.85:
            for e in edge_lines((h, w), centre, a, length * 1.2, width, thick):
                e = cv2.bitwise_and(e, inside)
                bright = rng.random() < 0.75
                v = rng.uniform(215, 255) if bright else rng.uniform(20, 70)
                img = blend(img, e, (v, v, v), rng.uniform(0.5, 0.95))
        # A gloss streak along clear tape.
        if style < 0.45 and rng.random() < 0.5:
            streak = cv2.bitwise_and(strip_mask((h, w), centre + across * rng.uniform(-0.3, 0.3) * width, a, length * 1.2, max(2.0, width * 0.15)), inside)
            img = blend(img, cv2.GaussianBlur(streak, (5, 5), 0), (250, 250, 250), rng.uniform(0.2, 0.5))
    return img


def tape_photo(img: np.ndarray, polys: list[np.ndarray], rng: random.Random, per_carton: float) -> np.ndarray:
    for p in polys:
        if rng.random() < per_carton:
            img = tape_carton(img, p, rng)
    return img


def write_split(src: Path, dst: Path, split_in: str, split_out: str, share: float, per_carton: float, seed: int) -> int:
    rng = random.Random(seed)
    (dst / "images" / split_out).mkdir(parents=True, exist_ok=True)
    (dst / "labels" / split_out).mkdir(parents=True, exist_ok=True)
    taped = 0
    for f in sorted((src / "images" / split_in).glob("*.jpg")):
        label = src / "labels" / split_in / (f.stem + ".txt")
        out_img = dst / "images" / split_out / f.name
        if label.exists():
            shutil.copyfile(label, dst / "labels" / split_out / label.name)
        if share > 0 and label.exists() and rng.random() < share:
            img = cv2.imread(str(f))
            polys = read_polygons(label, img.shape[1], img.shape[0])
            cv2.imwrite(str(out_img), tape_photo(img, polys, rng, per_carton), [cv2.IMWRITE_JPEG_QUALITY, 95])
            taped += 1
        else:
            shutil.copyfile(f, out_img)
    return taped


def preview(src: Path, out: Path, n: int, seed: int) -> None:
    rng = random.Random(seed)
    out.mkdir(parents=True, exist_ok=True)
    files = sorted((src / "images" / "train").glob("*.jpg"))
    for f in rng.sample(files, n):
        img = cv2.imread(str(f))
        polys = read_polygons(src / "labels" / "train" / (f.stem + ".txt"), img.shape[1], img.shape[0])
        taped = tape_photo(img.copy(), polys, rng, 0.8)
        cv2.imwrite(str(out / f.name), np.hstack([img, taped]))
    print(f"{n} before/after pairs in {out}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=DATA / "scd" / "yolo")
    ap.add_argument("--dst", type=Path, default=DATA / "scd-tape" / "yolo")
    ap.add_argument("--share", type=float, default=0.6, help="share of train and val photos given tape")
    ap.add_argument("--per-carton", type=float, default=0.7, help="chance each carton on a taped photo gets tape")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--preview", type=int, default=0, help="only write this many before/after examples")
    args = ap.parse_args()
    if args.preview:
        preview(args.src, args.dst.parent / "preview", args.preview, args.seed)
        return
    for split, out, share, seed in (("train", "train", args.share, args.seed), ("val", "val", args.share, args.seed + 1),
                                    ("test", "test", 0.0, 0), ("test", "test_tape", 1.0, args.seed + 2)):
        n = write_split(args.src, args.dst, split, out, share, args.per_carton, seed)
        print(f"{out}: {n} photos taped")
    common = "# Made by training/tape_augment.py from SCD (CC BY-NC-SA 4.0, non-commercial).\n"
    names = "names:\n  0: carton\n"
    (args.dst / "scd-tape.yaml").write_text(
        f"{common}path: {args.dst.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\n{names}", encoding="utf-8")
    # The same, scored on the taped test photos.
    (args.dst / "scd-tape-test.yaml").write_text(
        f"{common}path: {args.dst.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test_tape\n{names}", encoding="utf-8")
    print(f"Wrote {args.dst / 'scd-tape.yaml'}")


if __name__ == "__main__":
    main()
