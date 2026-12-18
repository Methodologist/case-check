"use client";

import { useEffect, useState, type RefObject } from "react";
import { averageGrey, frameMotion, type AimReading } from "@/lib/vision/aim";
import type { Box } from "@/lib/vision/carton-seg";
import { detectCartons } from "@/lib/vision/carton-model";
import { analyzeImage } from "@/lib/vision/cv-client";
import { outlineFill } from "@/lib/vision/measure";

/** Live frames are analysed at this size (longer side): plenty for markers, and quick. */
const LIVE_SIDE = 960;
/** Markers and sharpness: up to about 6 times a second. */
const CV_EVERY_MS = 150;
/** Case outlines from the model: about once a second (it is the slow part, ~0.3-1.5 s per frame). */
const MODEL_EVERY_MS = 1000;

/** Movement is measured on a grey copy this many pixels wide, averaged from one MOTION_K times wider. */
const MOTION_W = 80;
const MOTION_K = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function grabFrame(video: HTMLVideoElement) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return null;
  const f = Math.min(1, LIVE_SIDE / Math.max(w, h));
  const bitmap = await createImageBitmap(video, { resizeWidth: Math.round(w * f), resizeHeight: Math.round(h * f), resizeQuality: "medium" });
  return { bitmap, f, w, h };
}

/**
 * A tiny grey copy of the frame, for comparing with the previous one. Null where the browser can't
 * make one (no OffscreenCanvas): movement is then unknown, and only the still-camera mode waits on it.
 */
async function tinyGrey(bitmap: ImageBitmap): Promise<Uint8Array | null> {
  try {
    const w = MOTION_W * MOTION_K;
    const h = Math.max(MOTION_K, Math.round((w * bitmap.height) / bitmap.width));
    const small = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
    const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(small, 0, 0);
    small.close();
    return averageGrey(g.getImageData(0, 0, w, h).data, w, h, MOTION_K).grey;
  } catch {
    return null;
  }
}

/**
 * While `active`, keeps reading what the camera sees: markers and sharpness from OpenCV, case boxes
 * from the model, and how much moved since the last reading. OpenCV and the model run in background
 * workers; all coordinates are in the video's pixels.
 */
export function useAimAssist(videoRef: RefObject<HTMLVideoElement | null>, active: boolean) {
  const [reading, setReading] = useState<AimReading | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let cases: Box[] | null = null;
    let fills: number[] | null = null;
    let lastGrey: Uint8Array | null = null;

    async function modelLoop() {
      while (!stopped) {
        const t0 = performance.now();
        try {
          const video = videoRef.current;
          const frame = video ? await grabFrame(video) : null;
          if (frame) {
            const r = await detectCartons(frame.bitmap, { damage: false });
            cases = r.cartons.map((c) => c.box.map((v) => v / frame.f) as Box);
            fills = r.cartons.map((c) => outlineFill(c.outline));
          }
        } catch {
          cases = null; // the model is unavailable; the frame check just keeps waiting
          fills = null;
          await sleep(2000);
        }
        await sleep(Math.max(0, MODEL_EVERY_MS - (performance.now() - t0)));
      }
    }

    async function cvLoop() {
      while (!stopped) {
        const t0 = performance.now();
        try {
          const video = videoRef.current;
          const frame = video ? await grabFrame(video) : null;
          if (frame) {
            // Before analyzeImage, which hands the bitmap to the worker and closes it here.
            const grey = await tinyGrey(frame.bitmap);
            const motion = grey && lastGrey ? frameMotion(lastGrey, grey, MOTION_W) : null;
            lastGrey = grey;
            const r = await analyzeImage(frame.bitmap, LIVE_SIDE);
            if (stopped) break;
            setReading({
              width: frame.w,
              height: frame.h,
              markers: r.markers.map((m) => ({ id: m.id, corners: m.corners.map((p) => ({ x: p.x / frame.f, y: p.y / frame.f })) })),
              sharpness: r.sharpness,
              cases,
              fills,
              motion,
            });
            setError(null);
          }
        } catch (e) {
          if (stopped) break;
          setError(e instanceof Error ? e.message : String(e));
          await sleep(2000);
        }
        await sleep(Math.max(0, CV_EVERY_MS - (performance.now() - t0)));
      }
    }

    void cvLoop();
    void modelLoop();
    return () => {
      stopped = true;
    };
  }, [active, videoRef]);

  return { reading: active ? reading : null, error: active ? error : null };
}
