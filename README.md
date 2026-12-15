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
3. **The finished pallet** (a photo of each side): cases lined up in rows, none turned or sticking out, no
   shifted layer; later, outer labels facing out.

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
- [x] Camera page: take photos with the live camera or the phone's camera app
- [x] Carton model training pipeline, checked end to end on the GPU (`training/`)
- [x] Carton model trained on SCD: 0.976 mask mAP50 on SCD's test set, running in the browser
- [x] Camera page: find the marker and measure the top of a box
- [x] Layer check from above: each case matched to its planned slot for shift, turn, overhang and gaps
- [x] Pallet side check: rows of case fronts, gaps, turned end cases, and a grid fit that leaves out the
      pallet, the floor and boxes not resting on the load (`src/lib/vision/stack-grid.ts`)
- [x] Every check saved with its photo, behind sign-in; the dashboard totals real saved checks only
- [x] Read-only assistant tools and an MCP server (`/api/mcp`), on generated sample data for now
- [x] **Damage check**: a small second model judges each case the carton model finds, shown as its own
      badge next to alignment, with a heatmap on flagged cases (below; experimental until scored on our photos)
- [ ] Tape, bulge and label checks
- [ ] Fine-tune the carton model on our own photos, and score the checks on 20 to 30 of them
- [ ] Assistant on the real saved checks, once it has sign-in
- [ ] Per-pallet map: which case went where, and whether it passed

## Development

Requires Node.js 24.

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests
npm run lint
npm run privacy    # blocks publishing private details; run before every push
```

The dashboard shows only real checks saved from the camera page; sign in to see yours. The assistant tools
still answer from **sample data**: one simulated night shift of three pallets, generated with a fixed seed
(`src/lib/results/sample.ts`) and judged by the same rules as real checks.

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

## Damage model

Damage comes in too many shapes for rules, so it gets a second, small model. It never looks at the whole
photo: the carton model already outlines each case, and the damage model judges one case at a time.

**In the app.** Every checked photo shows two badges, one per check: **Alignment** (how each case sits
against its neighbours or the layer plan) and **Damage**. A badge reads "Not run" when its check couldn't
run, never "Pass". The damage model runs in the same browser worker as the carton model, right after it,
on crops from the full-size photo (`src/lib/vision/damage.ts`, `carton.worker.ts`); the live aiming view
skips it to stay fast. Cases cut off by the photo's edge, or outlined in two pieces, aren't judged (the
model, trained on whole cases, reads the cut as damage); a photo with such a case is never a plain pass.
A failed or missing damage check leaves the photo at review rather than letting alignment alone pass it. Flagged cases keep their original box and get the heatmap and a tag naming the
verdict and score ("✕ Fail: damage 0.64"), in amber (look at it) or red (rejected), as inspection screens do; saved checks keep
both results. If the model file isn't on the server, the carton checks still run and the page says so.

1. **Crop each case** from its outline, with a little margin, resized to 224 px. Cases smaller than about
   64 px across are skipped and reported as "too small to check damage" rather than guessed.
2. **Classify the crop** as damaged or intact with a small CNN (MobileNetV3 or ResNet-18, chosen by test
   score and phone speed), fine-tuned on the local GPU. A training run takes roughly 15 to 30 minutes on a
   GTX 1070.
3. **Show where it looked.** The exported ONNX model also returns a class activation map, so the phone can
   draw a heatmap without gradients. The heatmap is clipped to the case's outline and drawn on the same
   photo as the other marks, only for cases over the review limit, with a toggle to hide it.
4. **Judge with named limits**, tuned to miss as little damage as possible: a damage score over 0.35 asks
   for review and over 0.7 fails the case (0.6 at first; see below). A false alarm costs a person a glance; a missed crushed case
   costs a pallet. A case over 0.7 is scored again at six other framings (tighter, looser, nudged 3% each
   way) and only fails if every one is over 0.7, otherwise it is a review that says so: on one of our own
   photos an intact case's score swung from 0.15 to 0.99 with a 10 px move of the crop. On the test photos
   this turned 2 of 3 false rejects into reviews and 3 of 48 true rejects into reviews; nothing flagged
   dropped to a pass, and only cases over 0.7 cost the extra time.

**Training data.**

| Source | Use | Licence |
|---|---|---|
| [Damaged vs good packages](https://universe.roboflow.com/aadhavs-first-workspace/damaged-vs-good-packages) (581 photos), already used by the first project | damaged and intact, less 15 wrong or off-topic photos listed in `training/damage-exclude.txt` | CC BY 4.0 |
| [BoxCondition](https://universe.roboflow.com/robot-arm-xlohb/boxcondition), version 2 (3,972 photos, about 1,130 before Roboflow's augmented copies) | damaged and undamaged packages | CC BY 4.0 |
| [Damaged_Boxes](https://universe.roboflow.com/damages-shoeg/damaged_boxes-3oeks), version 3 | cases marked tear or buckled (damaged) and "well" (intact) | CC BY 4.0 |
| [damaged_box](https://universe.roboflow.com/bekarys0504-gmail-com/damaged_box), version 4 | damaged and non-damaged cases | CC BY 4.0 |
| [Damage_Box_Detection](https://universe.roboflow.com/boxproject/damage_box_detection), version 1 | damage and intact cases | CC BY 4.0 |
| SCD (above) | intact crops from real stacked-carton scenes, which look like our photos | CC BY-NC-SA 4.0 |
| Our own phone photos | **the test set**, plus training data over time | ours |

Each licence is read from Roboflow's API when a set is downloaded, and anything other than CC BY 4.0 is
refused. Sets that only outline the damaged *area* (a tear or a leak) rather than the whole case are not used.

```bash
.venv-train/Scripts/python -I training/prepare_damage.py \
    --roboflow robot-arm-xlohb/boxcondition/2 --roboflow damages-shoeg/damaged_boxes-3oeks/3 \
    --roboflow bekarys0504-gmail-com/damaged_box/4 --roboflow boxproject/damage_box_detection/1 \
    --label well=intact --label buckled=damaged --label open=skip --label boxes=skip \
    --exclude training/damage-exclude.txt
.venv-train/Scripts/python -I training/train_damage.py --arch mobilenet_v3_large   # or resnet18
```

Downloads need Roboflow's **private** API key (Settings > API Keys) in `training/.env` as
`ROBOFLOW_API_KEY=...`; the publishable `rf_` key is refused. That file is git-ignored, and the privacy
check blocks any `.env` file from being committed.

- Sets without a licence, or for academic use only, are not used.
- Near-duplicate images are removed across all sources before splitting, so the same picture can't be in
  both training and test.
- **The score that counts is on our own photos.** Public sets are mostly single parcels, often from the
  web; a model can score well on them and still miss damage on a stacked case.
- No images go in this repository: a script downloads each set into `data/`, and the sources are credited
  here. The download key is read from the git-ignored `training/.env`.

**Limits.** One photo sees one side, so damage on a hidden face is missed. Dents that don't change the
outline or the shading, and wet or stained cardboard, are the hardest cases. The damage check stays marked
experimental until it has been scored on our own photos.

## Related

- [casting-defect-inspection](https://github.com/Methodologist/casting-defect-inspection): the first
  project. Amazon Rekognition Custom Labels vs. a locally trained ResNet-18 with Grad-CAM heatmaps, on cast
  impellers and damaged boxes. The damage model here will be trained with that project's pipeline.
