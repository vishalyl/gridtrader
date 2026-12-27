// The production build must fail if anything it bundles comes from dev-fixtures/.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { noFixtures } from "../guard.ts";

const root = resolve(import.meta.dirname, "..");

async function buildEntry(source: string) {
  const dir = mkdtempSync(resolve(root, "tests/.tmp-"));
  try {
    const entry = resolve(dir, "entry.ts");
    writeFileSync(entry, source);
    await build({ root, configFile: false, logLevel: "silent", plugins: [noFixtures()], build: { write: false, lib: { entry, formats: ["es"] } } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("production build guard", () => {
  it("fails on an import from dev-fixtures", async () => {
    await expect(buildEntry('export { LATEST } from "../../dev-fixtures/generate.ts";')).rejects.toThrow(/test data/);
  }, 30000);
  it("passes an ordinary import", async () => {
    await expect(buildEntry('export { gbp } from "../../src/lib/format.ts";')).resolves.toBeUndefined();
  }, 30000);
});
