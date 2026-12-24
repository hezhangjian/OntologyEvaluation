import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "vitest";
import { resources } from "../i18n/resources.ts";

function flattenKeys(obj: Record<string, unknown>, prefix = ""): Set<string> {
  const keys = new Set<string>();
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const child of flattenKeys(v as Record<string, unknown>, full)) {
        keys.add(child);
      }
    } else {
      keys.add(full);
    }
  }
  return keys;
}

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".test.ts")) {
      acc.push(full);
    }
  }
  return acc;
}

describe("i18n parity & coverage", () => {
  const enKeys = flattenKeys(resources["en-US"].translation as Record<string, unknown>);
  const zhKeys = flattenKeys(resources["zh-CN"].translation as Record<string, unknown>);

  it("maintains 100% key parity between en-US and zh-CN", () => {
    const onlyInEn = [...enKeys].filter((k) => !zhKeys.has(k)).sort();
    const onlyInZh = [...zhKeys].filter((k) => !enKeys.has(k)).sort();
    assert.deepEqual(onlyInEn, [], `Keys only in en-US: ${onlyInEn.join(", ")}`);
    assert.deepEqual(onlyInZh, [], `Keys only in zh-CN: ${onlyInZh.join(", ")}`);
  });

  it("ensures every static t('...') key referenced in portal/src exists in both locales", () => {
    const srcRoot = resolve(import.meta.dirname, "..");
    const files = collectSourceFiles(srcRoot);
    const used = new Set<string>();
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const match of text.matchAll(/\bt\(\s*["']([a-zA-Z0-9_.-]+)["']/g)) {
        if (match[1]) used.add(match[1]);
      }
    }
    const missingInEn = [...used].filter((k) => !enKeys.has(k)).sort();
    const missingInZh = [...used].filter((k) => !zhKeys.has(k)).sort();
    assert.deepEqual(
      missingInEn,
      [],
      `Missing en-US translation keys: ${missingInEn.join(", ")}`,
    );
    assert.deepEqual(
      missingInZh,
      [],
      `Missing zh-CN translation keys: ${missingInZh.join(", ")}`,
    );
  });
});
