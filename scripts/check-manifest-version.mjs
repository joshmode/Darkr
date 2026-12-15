import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const read = async (...segments) => readFile(path.join(root, ...segments), "utf8");
const packageJson = JSON.parse(await read("package.json"));
const chrome = JSON.parse(await read("src", "manifest.chrome.json"));
const failures = [];

if (packageJson.version !== chrome.version) {
  failures.push(`Version mismatch: package ${packageJson.version}, Chrome ${chrome.version}`);
}

const parse = (version) => version.split(".").map((part) => Number.parseInt(part, 10));
const compare = (left, right) => {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

// The Web Store rejects an upload whose version was already published. Releases
// are tagged `vX.Y.Z`; the version must be newer than the newest tag.
try {
  const tags = execFileSync("git", ["tag", "--list", "v[0-9]*"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\n")
    .map((tag) => tag.trim().replace(/^v/, ""))
    .filter((tag) => /^\d+(\.\d+)*$/.test(tag));
  const newest = tags.sort((a, b) => compare(parse(b), parse(a)))[0];
  if (newest && compare(parse(chrome.version), parse(newest)) <= 0) {
    failures.push(`Version ${chrome.version} is not newer than the released tag v${newest}`);
  }
} catch {
  // Not a git checkout (a source archive): nothing to compare against.
}

// The changelog must have a dated entry for this version.
const changelog = await read("CHANGELOG.md");
if (
  !new RegExp(`^## ${chrome.version.replaceAll(".", "\\.")} - \\d{4}-\\d{2}-\\d{2}$`, "m").test(
    changelog,
  )
) {
  failures.push(`CHANGELOG.md has no "## ${chrome.version} - YYYY-MM-DD" entry`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exitCode = 1;
} else {
  console.log(
    `✓ versions aligned at ${chrome.version}, newer than any release tag, changelog dated`,
  );
}
