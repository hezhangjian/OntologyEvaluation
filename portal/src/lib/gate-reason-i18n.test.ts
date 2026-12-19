import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { TFunction } from "i18next";
import { resources } from "../i18n/resources.ts";
import { localizeGateReason } from "./gate-reason-i18n.ts";

function makeTranslator(lang: "en-US" | "zh-CN"): TFunction {
  const dict = resources[lang].translation.reports as Record<string, unknown>;
  return ((key: string, opts?: Record<string, string>) => {
    const subKey = key.replace(/^reports\./, "");
    const raw = dict[subKey];
    let tpl = typeof raw === "string" ? raw : (opts?.defaultValue ?? key);
    if (opts) {
      for (const [k, v] of Object.entries(opts)) {
        tpl = tpl.replaceAll(`{{${k}}}`, String(v));
      }
    }
    return tpl;
  }) as unknown as TFunction;
}

describe("gate-reason-i18n", () => {
  it("localizes all 5 standard quality gate failure reasons into Chinese and English", () => {
    const tZh = makeTranslator("zh-CN");
    const tEn = makeTranslator("en-US");

    const cases = [
      {
        raw: "After accuracy 0.0% is below threshold 90.0%.",
        zhSub: "建模后准确率 0.0% 低于阈值 90.0%",
      },
      {
        raw: "Accuracy uplift 0.0pp is below threshold 30.0pp.",
        zhSub: "准确率提升 0.0pp 低于阈值 30.0pp",
      },
      {
        raw: "Regressions (2) exceed maximum allowed (0).",
        zhSub: "回退题数 (2) 超过允许上限 (0)",
      },
      {
        raw: "No generated ontology artifact returned to meet minimum ontology quality score 80/100.",
        zhSub: "80/100",
      },
      {
        raw: "Generated ontology quality score 12/100 is below threshold 85/100.",
        zhSub: "12/100 低于阈值 85/100",
      },
    ];

    for (const c of cases) {
      assert.ok(localizeGateReason(c.raw, tZh).includes(c.zhSub));
      assert.equal(localizeGateReason(c.raw, tEn), c.raw);
    }

    assert.equal(
      localizeGateReason("Custom failure reason.", tZh),
      "Custom failure reason.",
    );
  });
});
