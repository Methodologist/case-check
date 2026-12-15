"""Train the damage model: is this one case damaged? Exports ONNX with a heatmap for the phone.

Input: the crops from prepare_damage.py (data/damage/crops). The model is a small ImageNet CNN
(MobileNetV3-Large or ResNet-18) with its classifier replaced by one 1x1 convolution, and the score is
the average of that convolution's output over the image. That makes the heatmap exact and free: it is
the same 7 x 7 map before averaging (a class activation map), so the phone gets it without gradients.

The exported model takes RGB 0..1, 224 x 224, letterboxed with grey 114 (normalisation is inside),
and returns `score` (0..1, damaged) and `cam` (1 x 7 x 7, raw, higher = more damage-like).

Scores are reported on the test split at the app's limits (judge.ts: review above 0.35, fail above
0.6): damage missed and intact cases flagged, for every source separately, because a model that learns
"photo from the damaged set" instead of damage shows up as intact photos from that set being flagged.

    .venv-train\\Scripts\\python -I training/train_damage.py --arch mobilenet_v3_large
    .venv-train\\Scripts\\python -I training/train_damage.py --arch resnet18

Outputs (never committed): data/models/damage-<arch>.{pt,onnx,json} and data/damage/review/, contact
sheets of the training photos the model most disagrees with, to check for wrong labels.
Starting weights: torchvision ImageNet (BSD-3-Clause).
"""
import argparse
import csv
import json
import os
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CROPS = DATA / "damage" / "crops"
MANIFEST = DATA / "damage" / "manifest.csv"
MODELS = DATA / "models"
REVIEW_LIMIT, FAIL_LIMIT = 0.35, 0.6  # keep in step with LIMITS.damageScore in src/lib/results/judge.ts
SIZE = 224
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def build(arch: str, pretrained: bool = True):
    import torch
    from torch import nn
    from torchvision import models

    class DamageNet(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            if arch == "mobilenet_v3_large":
                m = models.mobilenet_v3_large(weights="IMAGENET1K_V2" if pretrained else None)
                self.features, ch = m.features, 960
            elif arch == "resnet18":
                m = models.resnet18(weights="IMAGENET1K_V1" if pretrained else None)
                self.features, ch = nn.Sequential(*list(m.children())[:-2]), 512
            else:
                sys.exit(f"Unknown --arch {arch}")
            self.drop = nn.Dropout2d(0.2)
            self.head = nn.Conv2d(ch, 1, kernel_size=1)  # per-location damage logit: the heatmap
            self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1))
            self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1))

        def forward(self, x):  # x: RGB 0..1
            cam = self.head(self.drop(self.features((x - self.mean) / self.std)))
            return cam.mean(dim=(2, 3)).squeeze(1), cam  # logit, heatmap

    return DamageNet()


class Exported:
    """Wraps the net for ONNX: returns a 0..1 score instead of a logit."""

    def __new__(cls, net):
        import torch
        from torch import nn

        class E(nn.Module):
            def __init__(self) -> None:
                super().__init__()
                self.net = net

            def forward(self, x):
                logit, cam = self.net(x)
                return torch.sigmoid(logit), cam

        return E()


def load_rows() -> list[dict]:
    if not MANIFEST.exists():
        sys.exit(f"{MANIFEST} not found. Run training/prepare_damage.py first.")
    with open(MANIFEST, encoding="utf-8") as f:
        return list(csv.DictReader(f))


class CropDataset:
    """Crops and labels. Defined at module level: Windows copies it into each data-loader worker."""

    def __init__(self, rows: list[dict], train: bool) -> None:
        from torchvision.transforms import v2 as T

        self.rows = rows
        self.aug = T.Compose([
            T.RandomResizedCrop(SIZE, scale=(0.6, 1.0), ratio=(0.8, 1.25)),
            T.RandomHorizontalFlip(),
            T.RandomVerticalFlip(),
            T.RandomRotation(10, fill=114 / 255),
            T.ColorJitter(0.3, 0.3, 0.25, 0.03),
        ]) if train else T.Resize((SIZE, SIZE), antialias=True)

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, i):
        import torch

        r = self.rows[i]
        img = cv2.cvtColor(cv2.imread(str(CROPS / r["file"]), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
        x = torch.from_numpy(img).permute(2, 0, 1).float() / 255.0
        return self.aug(x), torch.tensor(1.0 if r["label"] == "damaged" else 0.0)


def dataset(rows: list[dict], train: bool) -> CropDataset:
    return CropDataset(rows, train)


def predict(net, rows, device, batch=64) -> np.ndarray:
    import torch
    from torch.utils.data import DataLoader

    net.eval()
    out = []
    with torch.no_grad():
        for x, _ in DataLoader(dataset(rows, False), batch_size=batch, num_workers=0):
            out.append(torch.sigmoid(net(x.to(device))[0]).cpu().numpy())
    return np.concatenate(out) if out else np.array([])


def auc(y: np.ndarray, s: np.ndarray) -> float | None:
    pos, neg = s[y == 1], s[y == 0]
    if not len(pos) or not len(neg):
        return None
    order = np.argsort(np.concatenate([pos, neg]))
    ranks = np.empty(len(order))
    ranks[order] = np.arange(1, len(order) + 1)
    return float((ranks[: len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def report(rows: list[dict], scores: np.ndarray) -> dict:
    y = np.array([1 if r["label"] == "damaged" else 0 for r in rows])

    def at(mask: np.ndarray) -> dict:
        yy, ss = y[mask], scores[mask]
        d, i = yy == 1, yy == 0
        res = {"damaged": int(d.sum()), "intact": int(i.sum())}
        for name, lim in (("review", REVIEW_LIMIT), ("fail", FAIL_LIMIT)):
            res[name] = {
                "damageMissed": int((ss[d] <= lim).sum()),
                "intactFlagged": int((ss[i] > lim).sum()),
            }
        a = auc(yy, ss)
        res["auc"] = round(a, 4) if a is not None else None
        return res

    out = {"all": at(np.ones(len(rows), bool))}
    for src in sorted({r["source"] for r in rows}):
        out[src] = at(np.array([r["source"] == src for r in rows]))
    return out


def review_sheets(rows: list[dict], scores: np.ndarray, folder: Path, n: int = 24) -> None:
    """Contact sheets of the photos the model most disagrees with: likely wrong labels, or hard cases."""
    folder.mkdir(parents=True, exist_ok=True)
    y = np.array([r["label"] == "damaged" for r in rows])
    for name, idx in (
        ("labelled-damaged-scored-intact", np.where(y)[0][np.argsort(scores[y])][:n]),
        ("labelled-intact-scored-damaged", np.where(~y)[0][np.argsort(-scores[~y])][:n]),
    ):
        tiles = []
        for i in idx:
            t = cv2.resize(cv2.imread(str(CROPS / rows[i]["file"])), (200, 200))
            cv2.rectangle(t, (0, 0), (200, 34), (0, 0, 0), -1)
            cv2.putText(t, f"{scores[i]:.2f} {rows[i]['source'][:12]}", (4, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1)
            cv2.putText(t, rows[i]["origin"][-26:], (4, 29), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (200, 200, 200), 1)
            tiles.append(t)
        while len(tiles) % 6:
            tiles.append(np.full((200, 200, 3), 255, np.uint8))
        if tiles:
            sheet = np.vstack([np.hstack(tiles[k : k + 6]) for k in range(0, len(tiles), 6)])
            cv2.imwrite(str(folder / f"{name}.jpg"), sheet, [cv2.IMWRITE_JPEG_QUALITY, 85])
        with open(folder / f"{name}.txt", "w", encoding="utf-8") as f:
            for i in idx:
                f.write(f"{scores[i]:.3f}\t{rows[i]['source']}\t{rows[i]['origin']}\t{rows[i]['file']}\n")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--arch", choices=("mobilenet_v3_large", "resnet18"), default="mobilenet_v3_large")
    ap.add_argument("--epochs", type=int, default=25)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    # torchvision downloads ImageNet weights to TORCH_HOME: keep them on Z:, not C:.
    os.environ.setdefault("TORCH_HOME", str(DATA / "weights" / "torch"))
    import torch
    from torch.utils.data import DataLoader

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"torch {torch.__version__}, device: {torch.cuda.get_device_name(0) if device == 'cuda' else 'CPU'}")

    rows = load_rows()
    split = {s: [r for r in rows if r["split"] == s] for s in ("train", "val", "test")}
    for s, rs in split.items():
        print(f"  {s:5s} damaged {sum(r['label'] == 'damaged' for r in rs):5d}  intact {sum(r['label'] == 'intact' for r in rs):5d}")
    n_pos = sum(r["label"] == "damaged" for r in split["train"])
    n_neg = len(split["train"]) - n_pos
    if not n_pos or not n_neg:
        sys.exit("Training needs both damaged and intact crops.")

    net = build(args.arch).to(device)
    # Damage is the rarer class: weight it so missing damage costs as much in total as false alarms.
    loss_fn = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(n_neg / n_pos, device=device))
    opt = torch.optim.AdamW([
        {"params": net.features.parameters(), "lr": args.lr},
        {"params": net.head.parameters(), "lr": args.lr * 10},
    ], weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[args.lr, args.lr * 10], epochs=args.epochs,
                                                steps_per_epoch=max(1, len(split["train"]) // args.batch + 1))
    loader = DataLoader(dataset(split["train"], True), batch_size=args.batch, shuffle=True,
                        num_workers=args.workers, drop_last=False, persistent_workers=args.workers > 0)

    name = f"damage-{args.arch.replace('_', '-')}"
    MODELS.mkdir(parents=True, exist_ok=True)
    best_auc, best_epoch = -1.0, 0
    y_val = np.array([r["label"] == "damaged" for r in split["val"]], dtype=int)
    for epoch in range(1, args.epochs + 1):
        net.train()
        t0, total = time.time(), 0.0
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            logit, _ = net(x)
            loss = loss_fn(logit, y)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            total += loss.item() * len(y)
        val_auc = auc(y_val, predict(net, split["val"], device)) or 0.0
        mark = ""
        if val_auc > best_auc:
            best_auc, best_epoch, mark = val_auc, epoch, "  best"
            torch.save(net.state_dict(), MODELS / f"{name}.pt")
        print(f"epoch {epoch:2d}/{args.epochs}  loss {total / len(split['train']):.4f}  val AUC {val_auc:.4f}  "
              f"{time.time() - t0:.0f}s{mark}", flush=True)

    net.load_state_dict(torch.load(MODELS / f"{name}.pt", map_location=device, weights_only=True))
    test_scores = predict(net, split["test"], device)
    scores = {
        "name": name,
        "arch": args.arch,
        "bestEpoch": best_epoch,
        "valAuc": round(best_auc, 4),
        "limits": {"review": REVIEW_LIMIT, "fail": FAIL_LIMIT},
        "test": report(split["test"], test_scores),
        "input": {"size": SIZE, "format": "RGB 0..1, letterboxed with grey 114/255", "outputs": ["score", "cam"]},
        "licence": "Weights from torchvision ImageNet (BSD-3-Clause); trained on CC BY 4.0 sets and SCD (CC BY-NC-SA 4.0): non-commercial.",
    }

    # Speed on this machine's CPU at batch 1: a rough stand-in for phone speed, used to compare archs.
    cpu_net = build(args.arch, pretrained=False)
    cpu_net.load_state_dict({k: v.cpu() for k, v in net.state_dict().items()})
    cpu_net.eval()
    x = torch.rand(1, 3, SIZE, SIZE)
    with torch.no_grad():
        for _ in range(3):
            cpu_net(x)
        t0 = time.time()
        for _ in range(20):
            cpu_net(x)
    scores["cpuMsPerCrop"] = round((time.time() - t0) / 20 * 1000, 1)

    onnx_path = MODELS / f"{name}.onnx"
    torch.onnx.export(Exported(cpu_net).eval(), x, str(onnx_path), input_names=["image"], output_names=["score", "cam"],
                      dynamic_axes={"image": {0: "n"}, "score": {0: "n"}, "cam": {0: "n"}}, opset_version=17)
    scores["onnxMB"] = round(onnx_path.stat().st_size / 1e6, 1)
    # The exported file must agree with PyTorch.
    import onnxruntime as ort

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    o_score, o_cam = sess.run(None, {"image": x.numpy()})
    with torch.no_grad():
        p_score, p_cam = Exported(cpu_net).eval()(x)
    scores["onnxMaxDiff"] = float(max(abs(o_score - p_score.numpy()).max(), abs(o_cam - p_cam.numpy()).max()))
    scores["camShape"] = list(o_cam.shape[1:])

    (MODELS / f"{name}.json").write_text(json.dumps(scores, indent=2), encoding="utf-8")
    print(json.dumps(scores, indent=2))

    # Wrong-label hunt: score every training and validation crop and show the strongest disagreements.
    seen = split["train"] + split["val"]
    review_sheets(seen, predict(net, seen, device), DATA / "damage" / "review" / name)
    print(f"Review sheets in {DATA / 'damage' / 'review' / name}")


if __name__ == "__main__":
    main()
