import type { NextConfig } from "next";

/**
 * Security headers on every response. The CSP is only frame-ancestors (no other site may show
 * these pages in a frame, so the sign-in form can't be overlaid); a script policy would also need
 * allowances for OpenCV.js and the model runtime's WebAssembly and workers.
 */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // The sample-data pages are gone; old links land on the real dashboard or the saved check.
  async redirects() {
    return [
      { source: "/pallets", destination: "/results", permanent: false },
      { source: "/pallets/:id", destination: "/results", permanent: false },
      { source: "/results/:id", destination: "/checks/:id", permanent: false },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
