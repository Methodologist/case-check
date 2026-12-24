"""Fine-tune the damage model to catch small holes and punctures, on whole cases and on close-up quarters.

Why: a puncture a few millimetres across is about 10 px in a photo of a whole layer, about 7 px once the
case is shrunk to the model's 224 px input. The first model missed it there (it caught the same hole in a
close photo of the pallet's side). Two changes:

1. The case is also judged in four overlapping quarters (each 60% of the case, as QUARTER), so a small
   hole is twice the size in the model's input. The first model was never trained on quarters and flagged
   many intact ones, so this trains on them: intact quarters, and quarters with a hole.
2. Holes to learn from. None of the earlier sets marks holes. Apizee_DamagedPackages (Roboflow, CC BY 4.0)
   outlines 2,700 holes, but on close-ups of badly torn parcels, many in greyscale. Its photos are not
   used whole (the model could learn "grey close-up means damaged"); instead each hole is cut out, shrunk
   to puncture size, tinted to the cardboard it lands on and blended into an intact case: our own photos
   and the public intact crops. Pieces of intact cases are pasted the same way, labelled intact: plain
   card, so the blending itself means nothing, and busy pieces (print, a seam, a tape edge) the size of a
   hole, so a dark mark that isn't a hole means nothing either. A first try without the busy pieces caught
   every hole but flagged print and seams on many intact cases. Every crop may also be turned grey.

Everything the first model learnt from stays in: its training crops are mixed in unchanged, so it
keeps seeing crushed, torn and wet cases (training on holes alone would make it forget them). It starts
from the first model's weights.

Scored on what it never trained on, beside the first model:
- the public test split (whole case, and whole case plus quarters);
- our held-out photos (data/damage/own/held, every case intact);
- holes from Apizee's *test* split pasted into our held-out photos;
- real photos of a case with a hole, if given (--real FOLDER, see below), never trained on.

    .venv-train\\Scripts\\python -I training/finetune_holes.py --real path\\to\\holes.json

--real names a JSON file: {"photo path": [x, y], ...}, the hole's position as fractions of the photo.
The case containing it should be flagged; every other case found in the photo is intact.

Download the hole set first (it is refused unless its licence is CC BY 4.0):

    .venv-train\\Scripts\\python -I training/prepare_damage.py --roboflow apizedamagedboxes/apizee_damagedpackages/10 ...

or let this script fetch it (--download). Writes data/damage/holes/ (generated crops, never committed) and
data/models/<--name>.{pt,onnx,json} (damage-mobilenet-v3-large-v4 by default).
"""
import argparse
import csv
import json
import math
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import finetune_damage as ft  # noqa: E402
import train_damage as base  # noqa: E402

ARCH = "mobilenet_v3_large"
START = base.MODELS / "damage-mobilenet-v3-large.pt"
HOLE_SET = "apizedamagedboxes/apizee_damagedpackages/10"
HOLE_RAW = base.DATA / "damage" / "raw" / "apizedamagedboxes__apizee_damagedpackages__v10"
GEN = base.DATA / "damage" / "holes"
APP_MARGIN = 0.03  # DAMAGE_MARGIN in src/lib/vision/damage.ts
STEADY = [(APP_MARGIN, 0, 0), (APP_MARGIN, -0.03, 0), (APP_MARGIN, 0.03, 0), (APP_MARGIN, 0, -0.03), (APP_MARGIN, 0, 0.03)]
QUARTER = 0.6  # each quarter covers this share of the case's width and height
HOLE_SIZE = (0.035, 0.12)  # pasted hole, as a share of the case's shorter side (log-uniform); smaller is a speck
R, F = 0.35, 0.7  # LIMITS.damageScore in src/lib/results/judge.ts


def quarters(b) -> list[tuple[float, float, float, float]]:
    x0, y0, x1, y1 = b
    w, h = x1 - x0, y1 - y0
    return [(x0 + ax * w * (1 - QUARTER), y0 + ay * h * (1 - QUARTER), x0 + ax * w * (1 - QUARTER) + w * QUARTER,
             y0 + ay * h * (1 - QUARTER) + h * QUARTER) for ay in (0, 1) for ax in (0, 1)]


def inside(inner, outer) -> bool:
    return inner[0] >= outer[0] and inner[1] >= outer[1] and inner[2] <= outer[2] and inner[3] <= outer[3]


def overlaps(a, b) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def fit(crop: np.ndarray) -> np.ndarray:
    return ft.letterbox(crop, base.SIZE)[0]


def hole_patches(split: str, max_n: int, rng: random.Random) -> list[np.ndarray]:
    """Each hole Apizee outlines in one of its splits, with a little of the card round it, as grey."""
    coco = json.loads((HOLE_RAW / split / "_annotations.coco.json").read_text(encoding="utf-8"))
    hole = {c["id"] for c in coco["categories"] if c["name"] == "hole"}
    imgs = {i["id"]: i for i in coco["images"]}
    anns = [a for a in coco["annotations"] if a["category_id"] in hole and min(a["bbox"][2:]) >= 12]
    rng.shuffle(anns)
    out, cache = [], {}
    for a in anns[:max_n]:
        f = imgs[a["image_id"]]["file_name"]
        if f not in cache:
            cache = {f: cv2.imread(str(HOLE_RAW / split / f), cv2.IMREAD_GRAYSCALE)}
        g = cache[f]
        x, y, w, h = a["bbox"]
        m = 0.12
        p = g[max(0, int(y - h * m)) : int(y + h * (1 + m)), max(0, int(x - w * m)) : int(x + w * (1 + m))]
        if p.size and min(p.shape) >= 12:
            out.append(p)
    return out


def blend(img: np.ndarray, patch_gray: np.ndarray, box, rng: random.Random) -> np.ndarray:
    """patch_gray laid into img over box (x0, y0, x1, y1), tinted to the card under it, edges feathered."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    p = patch_gray
    if rng.random() < 0.5:
        p = cv2.flip(p, 1)
    p = np.rot90(p, rng.randrange(4)).copy()
    p = cv2.resize(p, (w, h), interpolation=cv2.INTER_AREA if p.shape[1] > w else cv2.INTER_LINEAR).astype(np.float32)
    under = img[y0:y1, x0:x1].astype(np.float32)
    ring = np.concatenate([p[0], p[-1], p[:, 0], p[:, -1]])
    lum = p / max(8.0, float(np.median(ring)))  # card around the hole -> 1, the hole itself darker
    tint = under.reshape(-1, 3).mean(0)
    new = np.clip(lum[..., None] * tint[None, None, :] + rng.gauss(0, 2), 0, 255)
    alpha = np.zeros((h, w), np.float32)
    cv2.ellipse(alpha, (w // 2, h // 2), (max(1, int(w * 0.45)), max(1, int(h * 0.45))), 0, 0, 360, 1.0, -1)
    k = max(1, int(min(w, h) * 0.15)) * 2 + 1
    alpha = cv2.GaussianBlur(alpha, (k, k), 0)[..., None]
    out = img.copy()
    out[y0:y1, x0:x1] = np.clip(under * (1 - alpha) + new * alpha, 0, 255).astype(np.uint8)
    return out


def place(b, rng: random.Random, frac_range=HOLE_SIZE) -> tuple[int, int, int, int]:
    """A random hole-sized box well inside case b."""
    x0, y0, x1, y1 = b
    side = min(x1 - x0, y1 - y0)
    s = side * math.exp(rng.uniform(math.log(frac_range[0]), math.log(frac_range[1])))
    w = max(5, int(s * rng.uniform(0.7, 1.3)))
    h = max(5, int(s * rng.uniform(0.7, 1.3)))
    mx, my = (x1 - x0) * 0.1, (y1 - y0) * 0.1
    cx = rng.uniform(x0 + mx + w / 2, max(x0 + mx + w / 2 + 1, x1 - mx - w / 2))
    cy = rng.uniform(y0 + my + h / 2, max(y0 + my + h / 2 + 1, y1 - my - h / 2))
    return int(cx - w / 2), int(cy - h / 2), int(cx - w / 2) + w, int(cy - h / 2) + h


def card_patch(img: np.ndarray, b, rng: random.Random, busy: bool = False) -> np.ndarray:
    """A piece of case surface from inside b, as grey: the decoy pasted onto intact cases. busy: the most
    marked of several tries (print, a seam, a tape edge, a label), so marks that aren't holes count as intact."""
    x0, y0, x1, y1 = (int(v) for v in b)
    s = max(8, int(min(x1 - x0, y1 - y0) * rng.uniform(0.06, 0.2)))
    tries = []
    for _ in range(12 if busy else 1):
        px = rng.randrange(x0, max(x0 + 1, x1 - s))
        py = rng.randrange(y0, max(y0 + 1, y1 - s))
        g = cv2.cvtColor(img[py : py + s, px : px + s], cv2.COLOR_BGR2GRAY)
        if g.size:
            tries.append((float(g.std()), g))
    tries.sort(key=lambda t: t[0])
    return tries[-1][1] if tries else np.full((s, s), 128, np.uint8)


def case_in_crop(crop: np.ndarray) -> tuple[float, float, float, float]:
    """A public crop is the case with an 8% margin, letterboxed in grey: the case's own box in it."""
    rows = np.where((np.abs(crop.astype(int) - 114) > 3).any(axis=(1, 2)))[0]
    cols = np.where((np.abs(crop.astype(int) - 114) > 3).any(axis=(0, 2)))[0]
    if not len(rows) or not len(cols):
        return 0, 0, crop.shape[1], crop.shape[0]
    y0, y1, x0, x1 = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    mx, my = (x1 - x0) * 0.08 / 1.16, (y1 - y0) * 0.08 / 1.16
    return x0 + mx, y0 + my, x1 - mx, y1 - my


def examples(hosts, patches: list[np.ndarray], rng: random.Random, holes_each: int, views, intact_quarters: int = 4, busy: int = 1):
    marks: list[np.ndarray] = []  # busy pieces of earlier cases, pasted onto later ones
    """From intact cases (img, box): intact whole cases and quarters, the same with a hole (damaged) and
    with plain card pasted (intact). Quarters that only partly cover a hole are left out. Yields one
    (crop, label, kind) at a time, so thousands never sit in memory together."""
    for img, b in hosts:
        out = []
        for v in views:
            out.append((fit(ft.cut(img, b, *v)), 0, "whole"))
        for q in rng.sample(quarters(b), intact_quarters):
            out.append((fit(ft.cut(img, q, 0, 0, 0)), 0, "quarter"))
        for _ in range(holes_each):
            hb = place(b, rng)
            holed = blend(img, rng.choice(patches), hb, rng)
            out.append((fit(ft.cut(holed, b, *rng.choice(views))), 1, "whole-hole"))
            for q in quarters(b):
                if inside(hb, q):
                    out.append((fit(ft.cut(holed, q, 0, 0, 0)), 1, "quarter-hole"))
                elif not overlaps(hb, q) and rng.random() < 0.5:
                    out.append((fit(ft.cut(holed, q, 0, 0, 0)), 0, "quarter"))
            db = place(b, rng, (0.05, 0.2))
            decoy = blend(img, card_patch(img, b, rng), db, rng)
            out.append((fit(ft.cut(decoy, b, *rng.choice(views))), 0, "whole-decoy"))
            q = rng.choice(quarters(b))
            out.append((fit(ft.cut(decoy, q, 0, 0, 0)), 0, "quarter-decoy"))
            # Busy marks (print, seam, tape edge) from earlier cases, the size of a hole: intact.
            marks.append(card_patch(img, b, rng, busy=True))
            marks[:] = marks[-200:]
            for _ in range(busy):
                mb = place(b, rng)
                marked = blend(img, rng.choice(marks), mb, rng)
                out.append((fit(ft.cut(marked, b, *rng.choice(views))), 0, "whole-decoy"))
                for q in quarters(b):
                    if inside(mb, q):
                        out.append((fit(ft.cut(marked, q, 0, 0, 0)), 0, "quarter-decoy"))
                        break
        yield from out


def write(split: str, rows, origin: str) -> list[dict]:
    folder = GEN / split
    folder.mkdir(parents=True, exist_ok=True)
    out = []
    for i, (img, y, kind) in enumerate(rows):
        name = f"{origin}-{i:05d}.jpg"
        cv2.imwrite(str(folder / name), img, [cv2.IMWRITE_JPEG_QUALITY, 95])
        out.append({"path": str(folder / name), "label": "damaged" if y else "intact", "kind": kind, "origin": origin})
    return out


class Rows:
    """Crops from disk (public ones and generated ones), each with its label. Generated damaged crops get a
    gentler crop so augmentation can't cut the small hole out; any crop may be turned grey."""

    def __init__(self, rows: list[dict], train: bool) -> None:
        from torchvision.transforms import v2 as T

        self.rows = rows
        self.train = train
        common = [T.RandomHorizontalFlip(), T.RandomVerticalFlip(), T.RandomRotation(10, fill=114 / 255),
                  T.ColorJitter(0.3, 0.3, 0.25, 0.03), T.RandomGrayscale(0.15)]
        self.aug = T.Compose([T.RandomResizedCrop(base.SIZE, scale=(0.6, 1.0), ratio=(0.8, 1.25)), *common])
        self.gentle = T.Compose([T.RandomResizedCrop(base.SIZE, scale=(0.9, 1.0), ratio=(0.9, 1.1)), *common])
        self.plain = T.Resize((base.SIZE, base.SIZE), antialias=True)

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, i):
        import torch

        r = self.rows[i]
        img = cv2.cvtColor(cv2.imread(r["path"], cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(img).permute(2, 0, 1).float() / 255.0
        t = (self.gentle if r.get("kind", "").endswith("hole") else self.aug) if self.train else self.plain
        return t(x), torch.tensor(1.0 if r["label"] == "damaged" else 0.0)


def predict(net, rows: list[dict], device) -> np.ndarray:
    import torch
    from torch.utils.data import DataLoader

    net.eval()
    out = []
    with torch.no_grad():
        for x, _ in DataLoader(Rows(rows, False), batch_size=64, num_workers=0):
            out.append(torch.sigmoid(net(x.to(device))[0]).cpu().numpy())
    return np.concatenate(out) if out else np.array([])


def judge(net, img: np.ndarray, b, device) -> tuple[float, float]:
    """As the app would: the whole case at its margin, and the highest of that and the four quarters."""
    s = ft.score(net, [fit(ft.cut(img, b, APP_MARGIN, 0, 0))] + [fit(ft.cut(img, q, 0, 0, 0)) for q in quarters(b)], device)
    return float(s[0]), float(s.max())


def evaluate(net, tests: dict, device) -> dict:
    out = {}
    # Public test split: crops are letterboxed 256 px cases with an 8% margin.
    whole, withq, y = [], [], []
    for r in tests["public"]:
        crop = cv2.imread(r["path"])
        a, m = judge(net, crop, case_in_crop(crop), device)
        whole.append(a)
        withq.append(m)
        y.append(r["label"] == "damaged")
    y = np.array(y)
    for key, s in (("whole", np.array(whole)), ("withQuarters", np.array(withq))):
        out[f"publicTest_{key}"] = {"damaged": int(y.sum()), "missed": int((s[y] <= R).sum()), "intact": int((~y).sum()),
                                    "intactFlagged": int((s[~y] > R).sum()), "intactFailed": int((s[~y] > F).sum())}
    held = [judge(net, img, b, device) for img, b in tests["held"]]
    out["ownHeldIntact"] = {"cases": len(held), "flagged_whole": sum(a > R for a, _ in held),
                            "flagged_withQuarters": sum(m > R for _, m in held), "failed_withQuarters": sum(m > F for _, m in held)}
    pasted = [judge(net, img, b, device) for img, b in tests["pasted"]]
    out["pastedHolesInHeld"] = {"cases": len(pasted), "caught_whole": sum(a > R for a, _ in pasted),
                                "caught_withQuarters": sum(m > R for _, m in pasted)}
    if tests["real"]:
        hit = [judge(net, img, b, device) for img, b, holed in tests["real"] if holed]
        ok = [judge(net, img, b, device) for img, b, holed in tests["real"] if not holed]
        out["realHoles"] = {"holedCases": len(hit), "caught_whole": sum(a > R for a, _ in hit),
                            "caught_withQuarters": sum(m > R for _, m in hit),
                            "scores_withQuarters": [round(m, 3) for _, m in hit],
                            "otherCases": len(ok), "otherFlagged_whole": sum(a > R for a, _ in ok),
                            "otherFlagged_withQuarters": sum(m > R for _, m in ok)}
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--public-hosts", type=int, default=1500, help="public intact training crops to paste holes into")
    ap.add_argument("--holes-each", type=int, default=2, help="holes pasted into each host case")
    ap.add_argument("--real", type=Path, help="JSON {photo: [x, y]}: real photos of a holed case, for the test only")
    ap.add_argument("--download", action="store_true", help=f"fetch {HOLE_SET} first (CC BY 4.0 checked)")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--busy", type=int, default=1, help="busy marks pasted as intact decoys per pasted hole")
    ap.add_argument("--pos-weight", type=float, default=1.0, help="extra weight on damaged crops in the loss")
    ap.add_argument("--name", default="damage-mobilenet-v3-large-v4", help="output model name")
    args = ap.parse_args()
    NAME = args.name

    if args.download and not HOLE_RAW.exists():
        import prepare_damage as pd

        pd.from_roboflow(HOLE_SET, pd.Crops(), 64, None, {k: "skip" for k in ("hole", "package", "rip", "wet")})
    if not HOLE_RAW.exists():
        sys.exit(f"{HOLE_RAW} not found: run with --download.")

    import torch
    from torch.utils.data import DataLoader

    rng = random.Random(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    t_start = time.time()

    rows = base.load_rows()
    for r in rows:
        r["path"] = str(base.CROPS / r["file"])
    split = {s: [r for r in rows if r["split"] == s] for s in ("train", "val", "test")}

    patches = {s: hole_patches(s, n, random.Random(args.seed)) for s, n in (("train", 3000), ("valid", 400), ("test", 400))}
    photos = {s: sorted((ft.OWN / s).glob("*.jpg")) for s in ("train", "held")}
    ours = {s: [(img, b) for img, boxes in ft.find_cases(p) for b in boxes] for s, p in photos.items()}

    def public_hosts(rs: list[dict], n: int, r: random.Random):
        pool = [x for x in rs if x["label"] == "intact"]
        for x in r.sample(pool, min(n, len(pool))):
            crop = cv2.imread(x["path"])
            yield crop, case_in_crop(crop)

    if GEN.exists():
        import shutil

        shutil.rmtree(GEN)
    gen = {
        "train": write("train", examples(ours["train"], patches["train"], rng, args.holes_each, STEADY, busy=args.busy), "own")
        + write("train", examples(public_hosts(split["train"], args.public_hosts, rng), patches["train"], rng, 1, [(APP_MARGIN, 0, 0)], 2, args.busy), "public"),
        "val": write("val", examples(public_hosts(split["val"], 300, random.Random(1)), patches["valid"], random.Random(1), 1, [(APP_MARGIN, 0, 0)], 2, args.busy), "public"),
    }
    sheet_rows = [r for r in gen["train"] if r["label"] == "damaged"]
    sheet = [cv2.imread(r["path"]) for r in random.Random(2).sample(sheet_rows, 24)]
    cv2.imwrite(str(GEN / "examples.jpg"), np.vstack([np.hstack(sheet[i : i + 8]) for i in range(0, 24, 8)]))
    with open(GEN / "manifest.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["split", "path", "label", "kind", "origin"])
        w.writeheader()
        for s, rs in gen.items():
            for r in rs:
                w.writerow({"split": s, **r})

    # Tests, never trained on: our held-out photos with Apizee *test* holes pasted, and the real holes.
    trng = random.Random(7)
    pasted = []
    for img, b in ours["held"]:
        pasted.append((blend(img, trng.choice(patches["test"]), place(b, trng), trng), b))
    real = []
    if args.real:
        spots = json.loads(args.real.read_text(encoding="utf-8"))
        for path, (fx, fy) in spots.items():
            for img, boxes in ft.find_cases([Path(path)]):
                h, w = img.shape[:2]
                for b in boxes:
                    real.append((img, b, b[0] <= fx * w <= b[2] and b[1] <= fy * h <= b[3]))
    tests = {"public": split["test"], "held": ours["held"], "pasted": pasted, "real": real}

    def count(rs):
        return f"{sum(r['label'] == 'damaged' for r in rs)} damaged / {sum(r['label'] == 'intact' for r in rs)} intact"

    print(f"device {device}; hole patches {[len(p) for p in patches.values()]}; our cases train {len(ours['train'])}, held {len(ours['held'])}; "
          f"real photos' cases {len(real)} ({sum(h for *_, h in real)} holed)", flush=True)
    print(f"train: public {count(split['train'])}, generated {count(gen['train'])}; val: public {count(split['val'])}, generated {count(gen['val'])}", flush=True)

    net = base.build(ARCH, pretrained=False).to(device)
    net.load_state_dict(torch.load(START, map_location=device, weights_only=True))
    before = evaluate(net, tests, device)
    print("before:", json.dumps(before), flush=True)

    train_rows = split["train"] + gen["train"]
    val_rows = split["val"] + gen["val"]
    loss_fn = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(args.pos_weight, device=device))
    opt = torch.optim.AdamW([{"params": net.features.parameters(), "lr": args.lr}, {"params": net.head.parameters(), "lr": args.lr * 5}], weight_decay=1e-4)
    loader = DataLoader(Rows(train_rows, True), batch_size=args.batch, shuffle=True, num_workers=args.workers, persistent_workers=args.workers > 0)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[args.lr, args.lr * 5], epochs=args.epochs, steps_per_epoch=len(loader))
    y_pub = np.array([r["label"] == "damaged" for r in split["val"]], dtype=int)
    y_gen = np.array([r["label"] == "damaged" for r in gen["val"]], dtype=int)
    best, best_epoch, history = -1.0, 0, []
    for epoch in range(1, args.epochs + 1):
        net.train()
        t0, total = time.time(), 0.0
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            loss = loss_fn(net(x)[0], y)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            total += loss.item() * len(y)
        # Chosen on validation only (the public split and holes pasted into public validation crops): the
        # tests are looked at once, at the end. The weaker of the two decides, so neither is given up.
        a_pub = base.auc(y_pub, predict(net, split["val"], device)) or 0.0
        a_gen = base.auc(y_gen, predict(net, gen["val"], device)) or 0.0
        a = min(a_pub, a_gen)
        history.append({"epoch": epoch, "loss": round(total / len(train_rows), 4), "valAucPublic": round(a_pub, 4), "valAucHoles": round(a_gen, 4)})
        mark = ""
        if a > best:
            best, best_epoch, mark = a, epoch, "  best"
            torch.save(net.state_dict(), base.MODELS / f"{NAME}.pt")
        print(f"epoch {epoch}/{args.epochs} loss {total / len(train_rows):.4f} val AUC public {a_pub:.4f} holes {a_gen:.4f} {time.time() - t0:.0f}s{mark}", flush=True)

    net.load_state_dict(torch.load(base.MODELS / f"{NAME}.pt", map_location=device, weights_only=True))
    after = evaluate(net, tests, device)
    print("after:", json.dumps(after), flush=True)

    cpu = base.build(ARCH, pretrained=False)
    cpu.load_state_dict({k: v.cpu() for k, v in net.state_dict().items()})
    exported = base.Exported(cpu.eval()).eval()
    x = torch.rand(1, 3, base.SIZE, base.SIZE)
    path = base.MODELS / f"{NAME}.onnx"
    torch.onnx.export(exported, x, str(path), input_names=["image"], output_names=["score", "cam"],
                      dynamic_axes={"image": {0: "n"}, "score": {0: "n"}, "cam": {0: "n"}}, opset_version=17)
    import onnxruntime as ort

    o_score, o_cam = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"]).run(None, {"image": x.numpy()})
    with torch.no_grad():
        p_score, p_cam = exported(x)
    info = {
        "name": NAME,
        "arch": ARCH,
        "startedFrom": START.stem,
        "bestEpoch": best_epoch,
        "valAucWeaker": round(best, 4),
        "history": history,
        "limits": {"review": R, "fail": F},
        "framing": {"wholeMargin": APP_MARGIN, "quarter": QUARTER, "rule": "flag if the whole case or any quarter scores over the limit"},
        "before": before,
        "after": after,
        "input": {"size": base.SIZE, "format": "RGB 0..1, letterboxed with grey 114/255", "outputs": ["score", "cam"]},
        "licence": "Weights from torchvision ImageNet (BSD-3-Clause); trained on CC BY 4.0 sets (Apizee_DamagedPackages among "
                   "them), SCD (CC BY-NC-SA 4.0) and our own photos: non-commercial.",
        "onnxMB": round(path.stat().st_size / 1e6, 1),
        "onnxMaxDiff": float(max(abs(o_score - p_score.numpy()).max(), abs(o_cam - p_cam.numpy()).max())),
        "minutes": round((time.time() - t_start) / 60, 1),
    }
    (base.MODELS / f"{NAME}.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    print(f"onnx max diff {info['onnxMaxDiff']:.2e}; {info['minutes']} min")


if __name__ == "__main__":
    main()
