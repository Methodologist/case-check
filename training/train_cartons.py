"""Train the carton outline model (YOLO26 nano, segmentation) and export it for the browser.

The model's only job is to outline every carton in a photo. Whether a case is shifted, turned,
missing or overhanging is then measured by rule (src/lib/results/judge.ts) against the planned
pallet pattern, so no examples of faults are needed for training.

    .venv-train\\Scripts\\python -I training/train_cartons.py                    # SCD, full run
    .venv-train\\Scripts\\python -I training/train_cartons.py --smoke            # 1 epoch on 8 images, checks the setup
    .venv-train\\Scripts\\python -I training/train_cartons.py --resume           # carry on after an interruption
    .venv-train\\Scripts\\python -I training/train_cartons.py --data data/<other>/data.yaml --name carton-seg-v2

Starting weights: yolo26n-seg (Ultralytics, AGPL-3.0). Training data: SCD (CC BY-NC-SA 4.0). The trained
model is therefore for non-commercial use. Outputs go to data/ (never committed):
  data/runs/<name>/          training curves, plots, checkpoints
  data/models/<name>.pt      best weights
  data/models/<name>.onnx    for ONNX Runtime Web on the phone
  data/models/<name>.json    scores on the untouched test images, shown on the site
"""
import argparse
import json
import os
import shutil
import sys
from pathlib import Path

# Ultralytics otherwise pip-installs packages it thinks are missing (e.g. onnxruntime-gpu) into this
# environment mid-run; one such attempt half-replaced onnxruntime. Installs go through constraints.txt only.
os.environ.setdefault("YOLO_AUTOINSTALL", "False")

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WEIGHTS = DATA / "weights"
MODELS = DATA / "models"
RUNS = DATA / "runs"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=DATA / "scd" / "yolo" / "scd.yaml")
    ap.add_argument("--name", default="carton-seg-v1")
    ap.add_argument("--model", default="yolo26n-seg.pt", help="starting weights")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--batch", type=int, default=8,
                    help="8 uses about 6 GB at 640 px in 32-bit; 16 only fits 8 GB with mixed precision")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--fraction", type=float, default=1.0, help="train on this share of the images (quick tries)")
    ap.add_argument("--smoke", action="store_true", help="1 epoch on Ultralytics' 8-image sample, to check the setup")
    ap.add_argument("--resume", action="store_true",
                    help="carry on an interrupted run of --name from its last saved epoch, with its original settings")
    ap.add_argument("--amp", choices=("auto", "on", "off"), default="auto",
                    help="16-bit mixed precision; auto turns it on only for GPUs with tensor cores (2018 and newer)")
    args = ap.parse_args()

    for d in (WEIGHTS, MODELS, RUNS):
        d.mkdir(parents=True, exist_ok=True)
    # Ultralytics downloads starting weights (and a small model for its mixed-precision check) into the
    # working folder, so work from data/weights to keep them out of the repo.
    os.chdir(WEIGHTS)

    import torch
    from ultralytics import YOLO, settings

    # Keep downloads and runs under data/, and turn off Ultralytics' anonymous usage analytics.
    settings.update({"datasets_dir": str(DATA / "datasets"), "runs_dir": str(RUNS), "weights_dir": str(WEIGHTS), "sync": False})
    device = 0 if torch.cuda.is_available() else "cpu"
    print(f"torch {torch.__version__}, device: {torch.cuda.get_device_name(0) if device == 0 else 'CPU (slow)'}")
    # Older GPUs (GTX 10-series and before, compute capability below 7.0) do 16-bit maths at a small
    # fraction of their 32-bit speed, so mixed precision makes them several times slower, not faster.
    if args.amp == "auto":
        amp = device == 0 and torch.cuda.get_device_capability(0) >= (7, 0)
    else:
        amp = args.amp == "on"
    print(f"mixed precision: {'on' if amp else 'off'}")

    if args.smoke:
        data, name, epochs, batch = "coco8-seg.yaml", f"{args.name}-smoke", 1, 4
    else:
        if not args.data.exists():
            sys.exit(f"{args.data} not found. Run training/prepare_scd.py first.")
        data, name, epochs, batch = str(args.data.resolve()), args.name, args.epochs, args.batch

    last = RUNS / name / "weights" / "last.pt"
    if args.resume:
        if not last.exists():
            sys.exit(f"Nothing to resume: {last} not found.")
        YOLO(str(last)).train(resume=True)
    else:
        train(YOLO(args.model), data, name, epochs, batch, device, amp, args)
    finish(data, name, epochs, batch, device, args)


def train(model, data, name, epochs, batch, device, amp, args) -> None:
    model.train(
        data=data,
        epochs=epochs,
        imgsz=args.imgsz,
        batch=batch,
        workers=args.workers,
        device=device,
        project=str(RUNS),
        name=name,
        exist_ok=True,
        fraction=args.fraction,
        patience=15,
        seed=0,
        amp=amp,
        # Seen from above there is no "up": flip and turn freely so the model doesn't learn one.
        flipud=0.5,
        fliplr=0.5,
        degrees=15,
        plots=True,
    )


def finish(data, name, epochs, batch, device, args) -> None:
    """Score the best weights on the test split, export ONNX and copy both to data/models."""
    from ultralytics import YOLO

    best = RUNS / name / "weights" / "best.pt"
    trained = YOLO(str(best))
    # The final score comes from the test split, which training never saw or used to pick weights.
    split = "val" if args.smoke else "test"
    metrics = trained.val(data=data, split=split, imgsz=args.imgsz, batch=batch, device=device,
                          project=str(RUNS), name=f"{name}-{split}", exist_ok=True)
    onnx_path = Path(trained.export(format="onnx", imgsz=args.imgsz, simplify=True, dynamic=False))

    shutil.copyfile(best, MODELS / f"{name}.pt")
    shutil.copyfile(onnx_path, MODELS / f"{name}.onnx")
    scores = {
        "name": name,
        "startingWeights": args.model,
        "data": Path(data).name,
        "epochs": epochs,
        "imgsz": args.imgsz,
        "scoredOn": split,
        "mask": {"mAP50": round(float(metrics.seg.map50), 4), "mAP50_95": round(float(metrics.seg.map), 4),
                 "precision": round(float(metrics.seg.mp), 4), "recall": round(float(metrics.seg.mr), 4)},
        "box": {"mAP50": round(float(metrics.box.map50), 4), "mAP50_95": round(float(metrics.box.map), 4)},
        "onnxMB": round((MODELS / f"{name}.onnx").stat().st_size / 1e6, 1),
        "licence": "Non-commercial: trained on SCD (CC BY-NC-SA 4.0) from yolo26n-seg (AGPL-3.0).",
    }
    (MODELS / f"{name}.json").write_text(json.dumps(scores, indent=2), encoding="utf-8")
    print(json.dumps(scores, indent=2))
    print(f"Saved {MODELS / (name + '.onnx')}")


if __name__ == "__main__":
    main()
