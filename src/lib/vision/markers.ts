/**
 * The printed markers. ArUco dictionary 4x4_50 (OpenCV's DICT_4X4_50): small, robust 4x4-bit codes
 * that OpenCV finds quickly. Marker 0 goes on a case; a layer uses markers 0-3 at its corners.
 *
 * Patterns generated with OpenCV (cv2.aruco.generateImageMarker, 6 cells: 4x4 code plus a black
 * border). "1" is black. The detector (public/vision/cv-worker.js) uses the same dictionary.
 */
export const MARKER_DICTIONARY = "DICT_4X4_50";

/** Default printed size: the black square's side, border included. */
export const DEFAULT_MARKER_MM = 50;

export const MARKER_BITS: Record<number, readonly string[]> = {
  0: ["111111", "101001", "110101", "111001", "111011", "111111"],
  1: ["111111", "111111", "100001", "101101", "101011", "111111"],
  2: ["111111", "111001", "111001", "111011", "100101", "111111"],
  3: ["111111", "101101", "101101", "110111", "110011", "111111"],
};
