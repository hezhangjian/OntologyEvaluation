import { describe, expect, it } from "vitest";
import {
  buildDailyCron,
  buildWeeklyCron,
  parseScheduleToVisual,
  parseSimpleCron,
  secondsToIntervalParts,
  visualToSchedulePayload,
} from "./schedule-utils";

describe("schedule-utils", () => {
  it("builds and parses daily and weekly cron expressions cleanly", () => {
    expect(buildDailyCron("02:30")).toBe("30 2 * * *");
    expect(parseSimpleCron("30 2 * * *")).toEqual({
      kind: "daily",
      timeOfDay: "02:30",
    });

    expect(buildWeeklyCron("09:05", [5, 1, 3])).toBe("5 9 * * 1,3,5");
    expect(parseSimpleCron("5 9 * * 1,3,5")).toEqual({
      kind: "weekly",
      timeOfDay: "09:05",
      weekdays: [1, 3, 5],
    });

    expect(parseSimpleCron("0 */6 * * *")).toBeNull();
  });

  it("converts interval seconds to human-friendly units", () => {
    expect(secondsToIntervalParts(1800)).toEqual({
      value: 30,
      unit: "minutes",
    });
    expect(secondsToIntervalParts(21600)).toEqual({
      value: 6,
      unit: "hours",
    });
    expect(secondsToIntervalParts(172800)).toEqual({
      value: 2,
      unit: "days",
    });
  });

  it("round-trips schedule visual state to API payload", () => {
    const visual = parseScheduleToVisual({
      scheduleType: "cron",
      cronExpr: "15 4 * * 1,4",
      timezone: "Asia/Shanghai",
    });
    expect(visual.mode).toBe("weekly");
    expect(visual.timeOfDay).toBe("04:15");
    expect(visual.weekdays).toEqual([1, 4]);

    expect(visualToSchedulePayload(visual)).toEqual({
      scheduleType: "cron",
      cronExpr: "15 4 * * 1,4",
      timezone: "Asia/Shanghai",
    });
  });
});
