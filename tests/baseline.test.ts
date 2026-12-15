import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Safari consumes these sources and cannot be tested from here. APIs that need
// Safari 15.4+ for what is otherwise a Safari 14-era code base stay out of src/.
const src = join(__dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });

describe("API baseline (R-26)", () => {
  it("avoids Object.hasOwn and Array.prototype.at", () => {
    for (const file of files(src)) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/Object\.hasOwn\(/);
      expect(text, file).not.toMatch(/\.at\(-?\d+\)/);
    }
  });
});
