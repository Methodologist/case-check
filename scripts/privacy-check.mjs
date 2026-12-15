// Blocks a push that would publish something private.
//
// Checks every file git tracks, is about to commit, or could commit (untracked and not ignored) for personal email addresses, AWS account
// IDs and ARNs, plus any term listed in private-terms.json. That file is git-ignored, so the
// private terms themselves are never published. Without it (for example in CI) only the generic
// checks run.
//
// Usage: npm run privacy

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const TERMS_FILE = "private-terms.json";

const generic = [
  { name: "personal email address", re: /[A-Z0-9._%+-]+@(gmail|yahoo|outlook|hotmail|icloud)\.com/i },
  { name: "AWS ARN", re: /arn:aws[a-z-]*:/i },
  { name: "possible AWS account ID (12 digits)", re: /(?<![\d.])\d{12}(?![\d.])/, skip: /package-lock\.json$/ },
];

const terms = existsSync(TERMS_FILE) ? JSON.parse(readFileSync(TERMS_FILE, "utf8")) : [];
if (!Array.isArray(terms) || terms.some((t) => typeof t !== "string" || !t.trim())) {
  console.error(`${TERMS_FILE} must be a JSON list of non-empty strings.`);
  process.exit(2);
}
if (terms.length === 0) {
  console.warn(`No ${TERMS_FILE} found: running the generic checks only.`);
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const checks = [
  ...generic,
  ...terms.map((t) => ({ name: "private term", re: new RegExp(escape(t), "i") })),
];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
const files = [
  ...new Set([
    ...git("ls-files"),
    ...git("diff", "--cached", "--name-only", "--diff-filter=ACMR"),
    // New files not yet added: scanning them now catches a problem before `git add -A` does.
    ...git("ls-files", "--others", "--exclude-standard"),
  ]),
];

const problems = [];
// Secrets files never belong in the repo, even if .gitignore is changed or a file is force-added.
// An example file with placeholder values (.env.example) is allowed.
const secretsFile = /(^|\/)\.env(\.(?!example$)[^/]+)?$/i;
for (const file of files) {
  if (secretsFile.test(file)) problems.push(`${file}: secrets file (.env) would be published`);
}
for (const file of files) {
  if (!existsSync(file)) continue;
  const buffer = readFileSync(file);
  if (buffer.includes(0)) continue; // binary file
  buffer
    .toString("utf8")
    .split("\n")
    .forEach((line, i) => {
      for (const check of checks) {
        if (check.skip?.test(file)) continue;
        if (check.re.test(line)) problems.push(`${file}:${i + 1}: ${check.name}`);
      }
    });
}

if (problems.length) {
  console.error(`Privacy check failed (${problems.length}):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Privacy check passed: ${files.length} files, ${checks.length} checks.`);
