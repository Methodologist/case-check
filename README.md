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
  OpenCV; only damage, which comes in too many shapes to describe, uses a trained model.
- **Results go to a small backend** and appear on a dashboard with pass rates, failures by reason and
  the latest checks.

| Part | Choice |
|---|---|
| Web app (capture + dashboard) | Next.js, TypeScript, Tailwind CSS |
| Vision on the phone | OpenCV.js, ArUco markers, the browser's BarcodeDetector with ZXing as fallback |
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
- [ ] Camera page: find the marker and measure the top of a box
- [ ] Tape, bulge and label checks, with every result saved
- [ ] Dashboard and per-pallet map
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

## Related

- [casting-defect-inspection](https://github.com/Methodologist/casting-defect-inspection): the first
  project. Amazon Rekognition Custom Labels vs. a locally trained ResNet-18 with Grad-CAM heatmaps, on cast
  impellers and damaged boxes. The damage model here will be trained with that project's pipeline.
