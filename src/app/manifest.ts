import type { MetadataRoute } from "next";

/** Lets a phone add the site to its home screen and open it full screen, straight on the camera. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Case check",
    short_name: "Case check",
    description: "Camera checks for shipping cases and pallet layers (prototype).",
    start_url: "/capture",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#18181b",
    theme_color: "#18181b",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
