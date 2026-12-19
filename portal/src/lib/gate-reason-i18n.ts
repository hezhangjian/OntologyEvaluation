import type { TFunction } from "i18next";

const RE_AFTER_ACC =
  /^After accuracy ([0-9.]+%) is below threshold ([0-9.]+%)\.$/;
const RE_UPLIFT =
  /^Accuracy uplift (-?[0-9.]+pp) is below threshold (-?[0-9.]+pp)\.$/;
const RE_REGRESSIONS =
  /^Regressions \((\d+)\) exceed maximum allowed \((\d+)\)\.$/;
const RE_ONTOLOGY_MISSING =
  /^No generated ontology artifact returned to meet minimum ontology quality score (\d+\/100)\.$/;
const RE_ONTOLOGY_LOW =
  /^Generated ontology quality score (\d+\/100) is below threshold (\d+\/100)\.$/;

export function localizeGateReason(reason: string, t: TFunction): string {
  const mAfter = RE_AFTER_ACC.exec(reason);
  if (mAfter) {
    return t("reports.gateReasonAfterAcc", {
      actual: mAfter[1],
      threshold: mAfter[2],
      defaultValue: reason,
    });
  }
  const mUplift = RE_UPLIFT.exec(reason);
  if (mUplift) {
    return t("reports.gateReasonUplift", {
      actual: mUplift[1],
      threshold: mUplift[2],
      defaultValue: reason,
    });
  }
  const mReg = RE_REGRESSIONS.exec(reason);
  if (mReg) {
    return t("reports.gateReasonRegressions", {
      actual: mReg[1],
      threshold: mReg[2],
      defaultValue: reason,
    });
  }
  const mOntMissing = RE_ONTOLOGY_MISSING.exec(reason);
  if (mOntMissing) {
    return t("reports.gateReasonOntologyMissing", {
      threshold: mOntMissing[1],
      defaultValue: reason,
    });
  }
  const mOntLow = RE_ONTOLOGY_LOW.exec(reason);
  if (mOntLow) {
    return t("reports.gateReasonOntologyLow", {
      actual: mOntLow[1],
      threshold: mOntLow[2],
      defaultValue: reason,
    });
  }
  return reason;
}
