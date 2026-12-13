"""Turn the Stacked Carton Dataset (SCD) into a YOLO segmentation dataset of one class, "carton".

SCD: https://github.com/yancie-yjr/scd.github.io (Yang et al., Sensors 2022). Licence CC BY-NC-SA 4.0:
non-commercial use, credit the authors, share alike. It is never committed to this repo.

What it does:
1. Reads a zip in place: each photo is decoded in memory and only the small copy is written, so the
   full-size photos never land on disk (about 15 GB saved for SCD). A tar archive is extracted into
   data/scd/extracted/ first, refusing any entry that would land outside that folder.
2. Finds every COCO annotation file, whatever the folder layout, and matches each image by name.
3. Merges every category (SCD's warehouse set has four carton labels) into class 0, "carton".
4. Shrinks each image so its long side is --size pixels (the training size) and writes the masks as
   YOLO polygons. Annotation files whose name contains "test" or "val" (SCD's official test set)
   become the test split, kept untouched until the final score.
5. Moves about --val training images into a validation split, used during training to keep the best
   weights and stop early. They move in runs of neighbouring file names, because SCD names photos in
   series and neighbours are often the same stack: splitting them apart would flatter the score.
6. Writes data/scd/yolo/scd.yaml for training. With --delete-extracted, removes an extracted tar copy.

    .venv-train\\Scripts\\python -I training/prepare_scd.py data/scd/raw/<archive>.zip     # read in place
    .venv-train\\Scripts\\python -I training/prepare_scd.py data/scd/extracted      # already extracted
"""
import argparse
import json
import random
import re
import shutil
import sys
import tarfile
import zipfile
from pathlib import Path

import cv2
import numpy as np
from pycocotools import mask as mask_utils

ROOT = Path(__file__).resolve().parent.parent
SCD = ROOT / "data" / "scd"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp"}


def safe_extract(archive: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    root = dest.resolve()

    def check(name: str) -> None:
        target = (dest / name).resolve()
        if root != target and root not in target.parents:
            sys.exit(f"Refusing archive entry outside the target folder: {name}")

    if tarfile.is_tarfile(archive):
        with tarfile.open(archive) as t:
            for m in t.getmembers():
                check(m.name)
                if m.issym() or m.islnk():
                    sys.exit(f"Refusing link in archive: {m.name}")
            t.extractall(dest, filter="data")
    else:
        sys.exit(f"{archive.name} is not a zip or tar archive. Extract it by hand into {dest} and pass that folder.")


class Source:
    """A folder or a zip, read the same way: a list of file names and their bytes.

    A zip is never extracted, so an entry with a path like ../x cannot write anywhere.
    """

    def __init__(self, path: Path):
        self.path = path
        self.zip = None if path.is_dir() else zipfile.ZipFile(path)
        if self.zip:
            self.names = [i.filename for i in self.zip.infolist() if not i.is_dir()]
        else:
            self.names = [p.relative_to(path).as_posix() for p in path.rglob("*") if p.is_file()]

    def read(self, name: str) -> bytes:
        return self.zip.read(name) if self.zip else (self.path / name).read_bytes()

    def close(self) -> None:
        if self.zip:
            self.zip.close()


def coco_files(src: Source) -> list[tuple[str, dict]]:
    found = []
    for name in sorted(n for n in src.names if n.lower().endswith(".json")):
        try:
            data = json.loads(src.read(name).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError, OSError):
            continue
        if isinstance(data, dict) and "images" in data and "annotations" in data:
            found.append((name, data))
    return found


def polygons_for(ann: dict, h: int, w: int) -> list[np.ndarray]:
    """Each annotation as one or more polygons in pixel coordinates."""
    seg = ann.get("segmentation")
    if isinstance(seg, list) and seg:
        return [np.asarray(p, dtype=np.float64).reshape(-1, 2) for p in seg if len(p) >= 6]
    if isinstance(seg, dict):  # RLE mask
        rle = mask_utils.frPyObjects(seg, h, w) if isinstance(seg.get("counts"), list) else seg
        m = mask_utils.decode(rle)
        contours, _ = cv2.findContours(m.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        return [c.reshape(-1, 2).astype(np.float64) for c in contours if len(c) >= 3]
    return []


def convert(src: Source, out: Path, size: int) -> dict[str, int]:
    files = coco_files(src)
    if not files:
        sys.exit(f"No COCO annotation files found in {src.path}")
    images_by_name: dict[str, str] = {}
    for n in src.names:
        if Path(n).suffix.lower() in IMAGE_EXT:
            images_by_name.setdefault(Path(n).name, n)

    counts = {"train": 0, "test": 0, "missing": 0, "instances": 0}
    seen: set[str] = set()
    for jname, data in files:
        split = "test" if any(k in Path(jname).stem.lower() for k in ("test", "val")) else "train"
        cats = {c["id"]: c.get("name", "") for c in data.get("categories", [])}
        print(f"{jname}: {len(data['images'])} images -> {split}; "
              f"categories {sorted(set(cats.values()))} -> carton", flush=True)
        anns: dict[int, list[dict]] = {}
        for a in data["annotations"]:
            anns.setdefault(a["image_id"], []).append(a)

        (out / "images" / split).mkdir(parents=True, exist_ok=True)
        (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        for img in data["images"]:
            name = Path(img["file_name"]).name
            member = images_by_name.get(name)
            key = f"{split}/{name}"
            if member is None:
                counts["missing"] += 1
                continue
            if key in seen:
                continue
            seen.add(key)
            im = cv2.imdecode(np.frombuffer(src.read(member), np.uint8), cv2.IMREAD_COLOR)
            if im is None:
                counts["missing"] += 1
                continue
            h, w = im.shape[:2]
            scale = min(1.0, size / max(h, w))
            if scale < 1.0:
                im = cv2.resize(im, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
            stem = Path(name).stem
            cv2.imwrite(str(out / "images" / split / f"{stem}.jpg"), im, [cv2.IMWRITE_JPEG_QUALITY, 90])

            lines = []
            for a in anns.get(img["id"], []):
                for poly in polygons_for(a, img.get("height", h), img.get("width", w)):
                    poly = poly / np.array([w, h])  # normalise against the original size
                    poly = np.clip(poly, 0.0, 1.0)
                    lines.append("0 " + " ".join(f"{v:.5f}" for v in poly.reshape(-1)))
                    counts["instances"] += 1
            (out / "labels" / split / f"{stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
            counts[split] += 1
            if (counts["train"] + counts["test"]) % 500 == 0:
                print(f"  {counts['train'] + counts['test']} images converted", flush=True)
    return counts


def natural_key(name: str) -> list:
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]


def carve_val(out: Path, target: int, run: int = 25, seed: int = 0) -> int:
    """Move about `target` training images (and labels) to val, in runs of `run` neighbouring names."""
    names = sorted((p.name for p in (out / "images" / "train").glob("*.jpg")), key=natural_key)
    blocks = [names[i : i + run] for i in range(0, len(names), run)]
    random.Random(seed).shuffle(blocks)
    for d in ("images", "labels"):
        (out / d / "val").mkdir(parents=True, exist_ok=True)
    moved = 0
    for block in blocks:
        if moved >= target:
            break
        for n in block:
            stem = Path(n).stem
            (out / "images" / "train" / n).rename(out / "images" / "val" / n)
            (out / "labels" / "train" / f"{stem}.txt").rename(out / "labels" / "val" / f"{stem}.txt")
            moved += 1
    return moved


def write_yaml(out: Path) -> Path:
    yaml = out / "scd.yaml"
    yaml.write_text(
        "# Generated by training/prepare_scd.py. SCD, CC BY-NC-SA 4.0 (non-commercial).\n"
        f"path: {out.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n  0: carton\n",
        encoding="utf-8",
    )
    return yaml


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path, help="the downloaded archive, or a folder it was extracted to")
    ap.add_argument("--size", type=int, default=640, help="long side of the saved images, in pixels")
    ap.add_argument("--val", type=int, default=700, help="training images to set aside for validation")
    ap.add_argument("--delete-extracted", action="store_true", help="remove an extracted tar copy afterwards")
    args = ap.parse_args()

    source = args.source.resolve()
    extracted = None
    if source.is_dir() or zipfile.is_zipfile(source):
        src = Source(source)
    else:
        extracted = SCD / "extracted"
        if not extracted.exists() or not any(extracted.iterdir()):
            print(f"Extracting {source.name} ...")
            safe_extract(source, extracted)
        src = Source(extracted)

    out = SCD / "yolo"
    if out.exists():
        shutil.rmtree(out)
    try:
        counts = convert(src, out, args.size)
    finally:
        src.close()
    if counts["test"] == 0:
        sys.exit("No test/val annotation file was found, so there is no test split. Check the archive layout.")
    val = carve_val(out, args.val)
    write_yaml(out)
    size_mb = sum(p.stat().st_size for p in out.rglob("*") if p.is_file()) / 1e6
    print(f"train {counts['train'] - val} images, val {val}, test {counts['test']}; {counts['instances']} carton "
          f"outlines, {counts['missing']} images not found; {size_mb:.0f} MB in {out}")
    if args.delete_extracted and extracted is not None:
        shutil.rmtree(extracted)
        print(f"Removed {extracted}")


if __name__ == "__main__":
    main()
