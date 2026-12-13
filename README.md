# Case check: camera inspection for shipping cases before and after palletizing

[![CI](https://github.com/Methodologist/case-check/actions/workflows/ci.yml/badge.svg)](https://github.com/Methodologist/case-check/actions/workflows/ci.yml)

> **Status: early prototype, under construction.** This is a portfolio project, not a production system.
> It follows on from [casting-defect-inspection](https://github.com/Methodologist/casting-defect-inspection),
> which compared Amazon Rekognition with a locally fine-tuned ResNet-18 CNN for pass/fail visual inspection.

At the end of a packing line, cases are erected, filled, taped and stacked onto pallets. A seal check
may confirm the tape is there, but nothing records whether a case is crushed, its label is missing, or it
was stacked crooked, and a bad case can end up buried in the middle of a pallet. This project uses a
**phone camera** to check each case where the problem is visible, and saves every result with a photo so
the line's quality can be reviewed afterwards.

## Planned checks

1. **Each case before stacking** (the live demo, one real box):
   - tape centred on the seam, straight, not wrinkled, edges down
   - top not bulging from overfilling
   - size matches the expected product, measured in millimetres using one printed ArUco marker
   - label present, barcode readable, and which side it is on
   - visible damage, from a small trained model (the least reliable part, marked experimental)
2. **Each layer from above** (a few boxes on a sheet with printed corner markers): every case in its planned
   slot, not rotated or shifted, no gaps, nothing overhanging the pallet edge.
3. **The finished pallet** (simulated): outer labels facing out, no lean, no shifted layer.

Every result is stored with its photo, reason and time. Because the pallet pattern and stacking order are
known, the results build a **per-pallet map**: which case went where, and whether it passed.

## How it works

- **The phone app is a web page** (installable as a PWA). The checks run on the phone in the browser, so
  they are fast and work without a connection.
- **Measured problems use rules, not training.** Position, angle, size and barcodes are measured with
  OpenCV and judged by plain, tested rules with named limits (`src/lib/results/judge.ts`). Trained models
  do only what rules can't: outline each carton in a photo (tightly packed boxes of one colour have weak
  edges), and spot damage, which comes in too many shapes to describe.
- **Layer faults need no fault photos.** The carton model only finds where each case is; comparing that
  with the planned pallet pattern measures shift, turn, gaps and overhang directly, in millimetres.
- **Results go to a small backend** and appear on a dashboard with pass rates, failures by reason and
  the latest checks.

| Part | Choice |
|---|---|
| Web app (capture + dashboard) | Next.js, TypeScript, Tailwind CSS |
| Vision on the phone | OpenCV.js, ArUco markers, the browser's BarcodeDetector with ZXing as fallback |
| Carton outline model | YOLO26 nano segmentation, fine-tuned on cartons, exported to ONNX for ONNX Runtime Web |
| Damage model | PyTorch CNN exported to ONNX, run with ONNX Runtime Web |
| Hosting, database, sign-in | AWS Amplify Gen 3 (managed PostgreSQL) |
| Photos | Amazon S3 |
| Tests | Vitest, GitHub Actions |

## Honest limits

- A phone camera sees one side at a time, in 2D. A real line would use fixed cameras, controlled lighting
  and usually 3D sensors; that is the named next step, not something this prototype claims to replace.
- Clear tape on brown cardboard has very little contrast; the demo uses tan tape and says so.
- Measurements from one marker are only accurate on the face the marker lies on, seen roughly straight on.
  The app measures how tilted the marker looks and asks for a straighter view when it is too far off.

## Roadmap

- [x] Project setup, tests and CI
- [x] Millimetre scale from a marker, with a tilt warning (`src/lib/scale.ts`)
- [x] Pass/fail rules for cases, layers and pallets, with the interlocked pallet pattern (`src/lib/results/`)
- [x] Line data dashboard, result pages and per-pallet map, on generated sample data
- [x] Camera page: take photos with the live camera or the phone's camera app (no checks yet)
- [x] Carton model training pipeline, checked end to end on the GPU (`training/`)
- [ ] Train the carton model on SCD, then fine-tune on our own overhead photos
- [ ] Camera page: find the marker and measure the top of a box
- [ ] Tape, bulge and label checks, with every result saved to the backend
- [ ] Layer check from above
- [ ] Simulated finished-pallet check
- [ ] An assistant that answers questions such as "how did the line run last night?" from the saved results

## Development

Requires Node.js 24.

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests
npm run lint
npm run privacy    # blocks publishing private details; run before every push
```

Until the backend is connected, the dashboard shows **sample data**: one simulated night shift of three
pallets, generated with a fixed seed (`src/lib/results/sample.ts`) and judged by the same rules as real
checks. It is labelled as sample data on every page.

The live camera needs a secure page: `localhost` on the computer, or the deployed `https` site on a phone.
Over plain `http` on the local network, use the "Use the camera app" button instead.

## Training the carton model

Python 3.11 and an NVIDIA GPU with 8 GB. Datasets, runs and model files go to `data/`, which is never committed.
On a GTX 1070 a full run is roughly 10 to 15 hours, fewer if it stops early. The download is one 15 GB zip;
conversion reads it in place and writes about 570 MB of 640 px images, split 6,035 train / 700 validation /
1,000 test (SCD's official test set, used only for the final score).

```bash
python -m venv .venv-train
.venv-train/Scripts/python -m pip install -c training/constraints.txt \
    --index-url https://download.pytorch.org/whl/cu124 --extra-index-url https://pypi.org/simple \
    -r training/requirements.txt
.venv-train/Scripts/python -I training/train_cartons.py --smoke                 # 1 minute: checks the setup
.venv-train/Scripts/python -I training/prepare_scd.py data/scd/raw/<archive>     # SCD -> YOLO, 640 px
.venv-train/Scripts/python -I training/train_cartons.py                         # train, score, export ONNX
.venv-train/Scripts/python -I training/train_cartons.py --resume                # after an interruption
```

The constraints file pins the CUDA build of PyTorch; without it, pip can silently replace it with a
CPU-only build while installing Ultralytics. Mixed precision is turned off automatically on GPUs older than
2018 (GTX 10-series), where it makes training several times slower.

**Data and licences.** The starting point is the
[Stacked Carton Dataset](https://github.com/yancie-yjr/scd.github.io) (J. Yang, P. Wang et al., *SCD: A
Stacked Carton Dataset for Detection and Segmentation*, Sensors 2022), licensed
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): non-commercial use only. Its
photos are mostly side-on, so the model is then fine-tuned on overhead photos of our own boxes. Starting
weights are Ultralytics YOLO26 (AGPL-3.0). The trained model is for non-commercial use.

## Related

- [casting-defect-inspection](https://github.com/Methodologist/casting-defect-inspection): the first
  project. Amazon Rekognition Custom Labels vs. a locally trained ResNet-18 with Grad-CAM heatmaps, on cast
  impellers and damaged boxes. The damage model here will be trained with that project's pipeline.
