import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Python training environment (ships its own JavaScript) and local datasets.
    ".venv*/**",
    "data/**",
    // Third-party files copied in by scripts/copy-model-assets.mjs (not in git).
    "public/opencv/**",
    "public/ort/**",
    "public/models/**",
  ]),
]);

export default eslintConfig;
