# Case check: camera inspection for automated palletizing and depalletizing lines

[![CI](https://github.com/Methodologist/case-check/actions/workflows/ci.yml/badge.svg)](https://github.com/Methodologist/case-check/actions/workflows/ci.yml)

> **Status: early prototype, under construction.** This is a portfolio project, not a production system.
> It follows on from [casting-defect-inspection](https://github.com/Methodologist/casting-defect-inspection),
> which compared Amazon Rekognition with a locally fine-tuned ResNet-18 CNN for pass/fail visual inspection.

Robot cells build pallets from cases at the end of a packing line, and break incoming pallets back down
into cases at the start of the next process. This project checks the cases and pallets on both sides
with a camera, and saves every result with a photo so the line's quality can be reviewed afterwards. A
**phone camera** stands in for the cameras that would be mounted on the cell.

## Objective

Palletizing and depalletizing cells are usually automated one machine at a time, with software that
collects line data. The checks these lines already have each look at one property of a case: the tape, the
barcode, the label, sometimes the weight or the fill. What is usually missing is any check of the case's
**physical condition** and of **where it actually ended up**, and a **quality record that follows each case
and each pallet**:

- **Building pallets:** a crushed or torn case is stacked like any other, because nothing looks at its
  condition. The palletizer places cases to a recipe but doesn't confirm where each one ended up, so a
  turned case, a gap or a case hanging over the edge is found by hand, if at all, once it is buried in a
  full pallet. The finished pallet leaves without a look at lean, shifted layers or labels facing out.
- **Breaking pallets down:** vision in these cells, where there is any, finds the next case to pick; it
  doesn't judge the pallet. Cells that pick from a fixed pattern assume every case is where the pattern
  says. A pallet that arrives leaning, with a shifted layer or a crushed case is found out when a pick goes
  wrong, and there is no record of what it looked like when it arrived.
- **On both sides:** when a check fails, the cell sounds an alarm or sends the case down a reject lane, but
  nothing keeps which case it was, why, or what it looked like. Line data counts cases, alarms and
  downtime, and at best how many were rejected, but not the reasons or a picture.

The aim is to fill that gap without replacing anything already on the line:

1. **Check what nothing else checks:** each case's condition, where each case sits in each layer, and the
   sides of a pallet, whether it is being built or broken down.
2. **Keep a record:** every result with its photo, its reason and the time, tied to its pallet and its
   place in the pallet.
3. **Make the record useful:** tell the right person when something fails, report each shift, and let
   anyone ask in plain words, for example "how did the line run last night, and why were cases rejected?".

Existing checks stay. Tape, barcode and weight checks keep doing their jobs; the camera covers condition
and placement, which they can't see, and its record could hold their failures too.

## Planned checks

**Building a pallet**

1. **Each case before stacking** (the live demo, one real box):
   - visible damage, from a small trained model (crushed, torn, dented; experimental until scored on our
     own photos)
   - size matches the expected product, measured in millimetres using one printed ArUco marker
   - where a line has no such check already: tape centred and flat, top not bulging, label present
2. **Each layer from above** (a few boxes on a sheet with printed corner markers): every case in its planned
   slot, not rotated or shifted, no gaps, nothing overhanging the pallet edge.
3. **The finished pallet** (a photo of each side): cases lined up in rows, none turned or sticking out, no
   shifted layer; later, outer labels facing out.

**Breaking a pallet down**

4. **The incoming pallet** (a photo of each side, the same check as 3): leaning or shifted layers and
   damaged cases, recorded on arrival, before the robot starts.
5. **Each layer from above before it is picked** (the same check as 2): every case where the pattern says,
   none missing, turned or shifted, so the robot isn't sent to pick a case that isn't there.
6. **Each case after it is picked** (the same damage check as 1), before it goes into the next process.

Every result is stored with its photo, reason and time. Because the pallet pattern and the stacking or
picking order are known, the results build a **per-pallet map**: which case was where, and whether it passed.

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
- [x] **Damage check**: a small second model judges each case the carton model finds, shown as its own
      badge next to alignment, with a heatmap on flagged cases (below; experimental until scored on our photos)
- [x] Case outlines drawn tight to each case's edges, following the photo's perspective
- [x] **Pallets**, built or broken down: start one on the camera page and each saved check belongs to it.
      The pallet page lays its checks out in line order (building: cases, layers, finished pallet; breaking
      down: incoming pallet, layers before picking, cases after) with the slots that had problems
- [x] **Assistant on the real records**: read-only MCP tools (`/api/mcp`) on the saved checks, with an
      access key made on the settings page (sample data without one). Keys are stored only as a hash
- [x] **Alert emails**: a failed check (or one to review, per person) emails its photo and reasons; further
      problems on the same pallet within 10 minutes are held and listed in the next email. Every alert is
      logged. Sending is off until an SES sender is set (see Alerts below)
- [x] **Shift reports** from a fixed template (`/reports`), emailed on a schedule by a GitHub Actions job
- [x] **Read API and CSV export** (`/api/v1/...`) so line data can show the reasons and photos behind
      its reject counts
- [x] **Line signal** (simulated reject): PASS, HOLD, REJECT or IDLE from `/api/v1/signal`, a stack light on
      the camera page and a full-screen one at `/line`
- [x] **Fixed-camera mode**: a phone on a stand photographs each case once as it arrives, saves it, and waits
      for it to leave before the next
- [x] **Once-movement-stops mode**: takes one photo when the view has been still and lined up for 1 second,
      then waits for something to move (the robot placing the next layer) before the next. Movement is
      measured on a tiny grey copy of each frame; its limits are starting values, to tune on a real camera

Still to add, most important first:

- [ ] Outer labels facing out on the finished pallet
- [ ] Fine-tune the carton and damage models on our own photos, and score the checks on 20 to 30 of them
- [ ] Lower priority, as lines often check these already: tape and seal, bulging tops, label presence and
      barcode

## Reading the records from other systems

Make an access key on the settings page, then send it as `Authorization: Bearer <key>`. A signed-in
browser can call the same routes without one. All are read-only and return only the key owner's records.

| Route | What it returns |
| --- | --- |
| `GET /api/v1/checks` | Checks, newest first. Filters: `kind`, `verdict`, `pallet` (id or label), `from`, `to` (ISO 8601), `limit`; `format=csv` for a spreadsheet |
| `GET /api/v1/checks/<id>` | One check with everything measured |
| `GET /api/v1/checks/<id>/photo`, `.../found` | The photo, or the photo with what was found drawn on it (JPEG) |
| `GET /api/v1/pallets` | Pallets with their pass, review and fail counts |
| `GET /api/v1/pallets/<id or label>` | The pallet's checks in line order, layer by layer |
| `GET /api/v1/signal` | The newest check as `PASS`, `HOLD`, `REJECT`, or `IDLE` when nothing is newer than `maxAge` seconds (default 120). `pallet` and `kind` narrow it |
| `GET /api/v1/reports?hours=12` | The shift report as JSON; `POST` with `{"hours": 8, "timeZone": "..."}` emails it |
| `POST /api/mcp` | The assistant tools (MCP), for Claude Code or Claude Desktop; setup is on the settings page |

The signal is a prototype of what a line controller would read; it doesn't drive any equipment.

### Alerts

Alert and report emails go through Amazon SES. They stay off until the server has `ALERT_FROM_EMAIL`
(a sender verified in SES) and permission to call `ses:SendEmail`. Until then each alert is still logged,
as not delivered. While the AWS account is in the SES sandbox, mail only reaches verified addresses. Set
`SITE_URL` where Amplify doesn't provide the address (the preview environment), so links in emails work.

The scheduled report (`.github/workflows/shift-report.yml`) needs the repository secrets `CASE_CHECK_URL`
and `CASE_CHECK_KEY`, and optionally the variable `SHIFT_TIMEZONE`; without them it does nothing.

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
answer from your saved checks when called with an access key, and from **sample data** without one: one
simulated night shift of three pallets, generated with a fixed seed (`src/lib/results/sample.ts`) and judged
by the same rules as real checks. `npm run mcp:check` tries every tool on the sample data;
`CASE_CHECK_KEY=<key> npm run mcp:check -- --url <site>/api/mcp` tries them on a deployed site's real records.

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
