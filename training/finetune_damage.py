"""Fine-tune the damage model on our own photos, so intact cases in our scenes stop scoring as damaged.

The public sets are mostly single parcels. On our own photos (cases side by side, seen from above, tape
across the joints) the first model scored some flat, intact cases up to about 0.7, and the score moved
with tiny changes of framing. This starts from that model and adds, to the public training crops:

- our own cases, all intact, each at several slightly different framings;
- public training crops, damaged and intact, pasted over a case in our own photos. Without these the
  model could learn "this floor means intact" and miss real damage in our scenes.

NOT IN USE: the result flagged none of our intact cases, but it also stopped noticing torn patches laid
on them (13 of 150, against 60 for the first model): with no damaged case of our own to learn from, it
learned that our cases are always fine. Add photos of really damaged cases before using it.

Scored on what it never trained on: held-out photos of ours, the public test split, and public *test*
crops pasted into the held-out photos. The first model is scored beside it.

    .venv-train\\Scripts\\python -I training/finetune_damage.py

Reads data/damage/own/train and data/damage/own/held (our photos, git-ignored; every case in them must
be intact). Writes data/models/damage-mobilenet-v3-large-v2.{pt,onnx,json}; never committed.
"""
import argparse
import json
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import train_damage as base  # noqa: E402

OWN = base.DATA / "damage" / "own"
CARTONS = base.ROOT / "public" / "models" / "carton-seg-v1.onnx"
ARCH = "mobilenet_v3_large"
START = base.MODELS / "damage-mobilenet-v3-large.pt"
NAME = "damage-mobilenet-v3-large-v2"
MARGIN = 0.08
# The app's framings (STEADY_VIEWS in src/lib/vision/damage.ts), the normal one first.
VIEWS = [(0.08, 0, 0), (0.04, 0, 0), (0.12, 0, 0), (0.08, -0.03, 0), (0.08, 0.03, 0), (0.08, 0, -0.03), (0.08, 0, 0.03)]


def letterbox(img: np.ndarray, size: int) -> tuple[np.ndarray, float, int, int]:
    s = size / max(img.shape[:2])
    w, h = max(1, round(img.shape[1] * s)), max(1, round(img.shape[0] * s))
    out = np.full((size, size, 3), 114, np.uint8)
    px, py = (size - w) // 2, (size - h) // 2
    out[py : py + h, px : px + w] = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_LINEAR)
    return out, s, px, py


def find_cases(photos: list[Path]) -> list[tuple[np.ndarray, list[tuple[float, float, float, float]]]]:
    """Each photo with the boxes of its whole cases (as the app: score over 0.4, none cut off by the edge)."""
    import onnxruntime as ort

    sess = ort.InferenceSession(str(CARTONS), providers=["CPUExecutionProvider"])
    out = []
    for p in photos:
        img = cv2.imread(str(p), cv2.IMREAD_COLOR)
        h, w = img.shape[:2]
        sq, s, px, py = letterbox(img, 640)
        x = cv2.cvtColor(sq, cv2.COLOR_BGR2RGB).transpose(2, 0, 1)[None].astype(np.float32) / 255
        d = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]
        d = d[:, d[4] >= 0.4]
        tl = [[float(c[0] - c[2] / 2), float(c[1] - c[3] / 2), float(c[2]), float(c[3])] for c in d.T]
        keep = np.array(cv2.dnn.NMSBoxes(tl, d[4].tolist(), 0.4, 0.7)).flatten() if tl else []
        edge = 2 * max(w, h) / 640
        boxes = []
        for i in keep:
            x0, y0 = (tl[i][0] - px) / s, (tl[i][1] - py) / s
            b = (x0, y0, x0 + tl[i][2] / s, y0 + tl[i][3] / s)
            if b[0] > edge and b[1] > edge and b[2] < w - edge and b[3] < h - edge and min(b[2] - b[0], b[3] - b[1]) >= 64:
                boxes.append(b)
        out.append((img, boxes))
    return out


def cut(img: np.ndarray, b, margin: float, dx: float, dy: float) -> np.ndarray:
    h, w = img.shape[:2]
    bw, bh = b[2] - b[0], b[3] - b[1]
    x0, y0, x1, y1 = b[0] + dx * bw, b[1] + dy * bh, b[2] + dx * bw, b[3] + dy * bh
    return img[max(0, int(y0 - bh * margin)) : min(h, round(y1 + bh * margin)), max(0, int(x0 - bw * margin)) : min(w, round(x1 + bw * margin))]


def pasted(img: np.ndarray, b, case: np.ndarray) -> np.ndarray:
    """A public crop (its margin and grey bars trimmed) laid over the case at b, under our photo's light."""
    rows = np.where((case != 114).any(axis=(1, 2)))[0]
    cols = np.where((case != 114).any(axis=(0, 2)))[0]
    case = case[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]
    my, mx = int(case.shape[0] * 0.07), int(case.shape[1] * 0.07)
    case = case[my : case.shape[0] - my, mx : case.shape[1] - mx]
    x0, y0, x1, y1 = (int(round(v)) for v in b)
    # Turned to match the space, so it is stretched as little as possible.
    if (case.shape[1] > case.shape[0]) != (x1 - x0 > y1 - y0):
        case = cv2.rotate(case, cv2.ROTATE_90_CLOCKWISE)
    new = cv2.resize(case, (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    old = img[y0:y1, x0:x1].astype(np.float32)
    new *= np.clip(old.mean() / max(1.0, new.mean()), 0.6, 1.6)
    out = img.copy()
    out[y0:y1, x0:x1] = np.clip(new, 0, 255).astype(np.uint8)
    return out


def square(crop: np.ndarray) -> np.ndarray:
    return letterbox(crop, base.SIZE)[0]


def paste_set(cases, rows: list[dict], n_each: int, rng: random.Random) -> list[tuple[np.ndarray, int]]:
    places = [(img, b) for img, boxes in cases for b in boxes]
    out = []
    for label, y in (("damaged", 1), ("intact", 0)):
        pool = [r for r in rows if r["label"] == label]
        for r in rng.sample(pool, min(n_each, len(pool))):
            img, b = rng.choice(places)
            v = rng.choice(VIEWS)
            out.append((square(cut(pasted(img, b, cv2.imread(str(base.CROPS / r["file"]))), b, *v)), y))
    return out


class Mixed:
    """Public crops from disk, then our own and pasted crops from memory, with the same augmentation."""

    def __init__(self, rows: list[dict], extra: list[tuple[np.ndarray, int]]) -> None:
        self.public = base.CropDataset(rows, True)
        self.extra = extra

    def __len__(self) -> int:
        return len(self.public) + len(self.extra)

    def __getitem__(self, i):
        import torch

        if i < len(self.public):
            return self.public[i]
        img, y = self.extra[i - len(self.public)]
        x = torch.from_numpy(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).permute(2, 0, 1).float() / 255.0
        return self.public.aug(x), torch.tensor(float(y))


def score(net, crops: list[np.ndarray], device) -> np.ndarray:
    """As the app scores: each crop as it is and mirrored, averaged."""
    import torch

    net.eval()
    out = []
    with torch.no_grad():
        for i in range(0, len(crops), 32):
            x = np.stack([cv2.cvtColor(c, cv2.COLOR_BGR2RGB) for c in crops[i : i + 32]]).transpose(0, 3, 1, 2)
            t = torch.from_numpy(x.copy()).float().to(device) / 255
            out.append(((torch.sigmoid(net(t)[0]) + torch.sigmoid(net(t.flip(3))[0])) / 2).cpu().numpy())
    return np.concatenate(out) if out else np.array([])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--paste", type=int, default=500, help="pasted crops of each label")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    import torch
    from torch.utils.data import DataLoader

    rng = random.Random(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"

    rows = base.load_rows()
    split = {s: [r for r in rows if r["split"] == s] for s in ("train", "val", "test")}
    photos = {s: sorted((OWN / s).glob("*.jpg")) for s in ("train", "held")}
    if not photos["train"] or not photos["held"]:
        sys.exit(f"Put our own photos (every case intact) in {OWN / 'train'} and {OWN / 'held'}.")
    ours = {s: find_cases(p) for s, p in photos.items()}
    own = [(square(cut(img, b, *v)), 0) for img, boxes in ours["train"] for b in boxes for v in VIEWS]
    extra = own + paste_set(ours["train"], split["train"], args.paste, rng)

    # Tests: never trained on.
    held = [[square(cut(img, b, *v)) for v in VIEWS] for img, boxes in ours["held"] for b in boxes]
    paste_test = paste_set(ours["held"], split["test"], 200, random.Random(1))
    print(f"device {device}; public train {len(split['train'])}, ours {len(own)} crops of {sum(len(b) for _, b in ours['train'])} cases, "
          f"pasted {len(extra) - len(own)}; held out {len(held)} of our cases, {len(paste_test)} pasted", flush=True)
    sheet = np.vstack([np.hstack([c for c, _ in rng.sample(extra[len(own):], 8)]) for _ in range(3)])
    cv2.imwrite(str(OWN / "pasted-examples.jpg"), sheet)

    def report(net) -> dict:
        h = np.array([score(net, views, device) for views in held])
        ps = score(net, [c for c, _ in paste_test], device)
        py = np.array([y for _, y in paste_test]) == 1
        pub = base.report(split["test"], score(net, [cv2.resize(cv2.imread(str(base.CROPS / r["file"])), (base.SIZE, base.SIZE)) for r in split["test"]], device))
        R, F = 0.35, 0.7  # LIMITS.damageScore in src/lib/results/judge.ts
        return {
            "ownHeldOut": {
                "cases": len(h),
                "flagged": int((h[:, 0] > R).sum()),
                "flaggedAtAnyFraming": int((h.max(1) > R).sum()),
                "highest": round(float(h.max()), 3),
                "median": round(float(np.median(h[:, 0])), 3),
            },
            "pastedIntoOwn": {
                "damaged": int(py.sum()),
                "missed": int((ps[py] <= R).sum()),
                "failed": int((ps[py] > F).sum()),
                "intact": int((~py).sum()),
                "intactFlagged": int((ps[~py] > R).sum()),
            },
            "test": pub,
        }

    def brief(tag: str, r: dict) -> None:
        print(f"{tag}: own {r['ownHeldOut']}\n  pasted {r['pastedIntoOwn']}\n  public test {r['test']['all']}", flush=True)

    net = base.build(ARCH, pretrained=False).to(device)
    net.load_state_dict(torch.load(START, map_location=device, weights_only=True))
    before = report(net)
    brief("before", before)

    y_all = [r["label"] == "damaged" for r in split["train"]] + [y == 1 for _, y in extra]
    pos = sum(y_all)
    loss_fn = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor((len(y_all) - pos) / pos, device=device))
    opt = torch.optim.AdamW([{"params": net.features.parameters(), "lr": args.lr}, {"params": net.head.parameters(), "lr": args.lr * 5}], weight_decay=1e-4)
    loader = DataLoader(Mixed(split["train"], extra), batch_size=args.batch, shuffle=True, num_workers=args.workers, persistent_workers=args.workers > 0)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[args.lr, args.lr * 5], epochs=args.epochs, steps_per_epoch=len(loader))
    y_val = np.array([r["label"] == "damaged" for r in split["val"]], dtype=int)
    best = -1.0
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
        # Chosen on the public validation split only; our held-out photos are looked at once, at the end.
        a = base.auc(y_val, base.predict(net, split["val"], device)) or 0.0
        if a > best:
            best, best_epoch = a, epoch
            torch.save(net.state_dict(), base.MODELS / f"{NAME}.pt")
        print(f"epoch {epoch}/{args.epochs} loss {total / len(y_all):.4f} val AUC {a:.4f} {time.time() - t0:.0f}s", flush=True)

    net.load_state_dict(torch.load(base.MODELS / f"{NAME}.pt", map_location=device, weights_only=True))
    after = report(net)
    brief("after", after)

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
        "valAuc": round(best, 4),
        "limits": {"review": 0.35, "fail": 0.7},
        "before": before,
        **after,
        "input": {"size": base.SIZE, "format": "RGB 0..1, letterboxed with grey 114/255", "outputs": ["score", "cam"]},
        "licence": "Weights from torchvision ImageNet (BSD-3-Clause); trained on CC BY 4.0 sets, SCD (CC BY-NC-SA 4.0) and our own photos: non-commercial.",
        "onnxMB": round(path.stat().st_size / 1e6, 1),
        "onnxMaxDiff": float(max(abs(o_score - p_score.numpy()).max(), abs(o_cam - p_cam.numpy()).max())),
        "camShape": list(o_cam.shape[1:]),
    }
    (base.MODELS / f"{NAME}.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    print("onnx max diff", info["onnxMaxDiff"])


if __name__ == "__main__":
    main()
