import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "vitest";
import { fileURLToPath } from "node:url";

const SRC_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

// Standalone HTML document exporters embed their own inline :root styles
const STANDALONE_HTML_EXPORTERS = new Set([
  "lib/ontology-html-export.ts",
  "lib/compare-html-export.ts",
]);

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (/\.(css|ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("css custom property tokens", () => {
  it("ensures every var(--*) token used in portal components and styles is defined in CSS", () => {
    const files = walkFiles(SRC_ROOT);
    const defined = new Set<string>();

    for (const file of files) {
      if (!file.endsWith(".css")) continue;
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) {
        defined.add(match[1]);
      }
    }

    assert.ok(defined.size >= 20, "expected canonical CSS theme tokens to be defined");

    const undefinedUsages: string[] = [];
    for (const file of files) {
      const rel = relative(SRC_ROOT, file).replace(/\\/g, "/");
      if (STANDALONE_HTML_EXPORTERS.has(rel)) continue;
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)\s*(?:,|\))/g)) {
        const token = match[1];
        if (!defined.has(token)) {
          undefinedUsages.push(`${token} in ${rel}`);
        }
      }
    }

    assert.deepEqual(
      undefinedUsages,
      [],
      `Found undefined CSS custom properties:\n${undefinedUsages.join("\n")}`,
    );
  });

  it("ensures every oe-* CSS class referenced in TSX files is defined in CSS", () => {
    const files = walkFiles(SRC_ROOT);
    const definedClasses = new Set<string>();

    for (const file of files) {
      if (!file.endsWith(".css")) continue;
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(/\.(oe-[a-zA-Z0-9-]+)/g)) {
        definedClasses.add(match[1]);
      }
    }

    assert.ok(definedClasses.size >= 50, "expected canonical oe-* classes in CSS");

    const undefinedClasses: string[] = [];
    for (const file of files) {
      if (!file.endsWith(".tsx")) continue;
      const rel = relative(SRC_ROOT, file).replace(/\\/g, "/");
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(/className\s*=\s*(?:"([^"]+)"|\{[^}]*?"([^"]+)"[^}]*?\})/g)) {
        const raw = match[1] || match[2] || "";
        for (const cls of raw.split(/\s+/)) {
          if (cls.startsWith("oe-") && !definedClasses.has(cls)) {
            undefinedClasses.push(`${cls} in ${rel}`);
          }
        }
      }
    }

    assert.deepEqual(
      undefinedClasses,
      [],
      `Found undefined oe-* CSS classes:\n${undefinedClasses.join("\n")}`,
    );
  });
});
