import { describe, expect, it } from "vitest";
import { buildDefaultTaskName, formatTaskDuration } from "./task-utils";

describe("task-utils", () => {
  it("builds concise task names within 32 characters", () => {
    expect(buildDefaultTaskName("Sales Core", "DataArts")).toBe(
      "Sales Core · DataArts",
    );

    const longName = buildDefaultTaskName(
      "Very Long Enterprise Supply Chain Dataset",
      "HuaweiCloud DataArts Production",
    );
    expect(longName.length).toBeLessThanOrEqual(32);
    expect(longName).toContain(" · ");
  });

  it("formats durations cleanly across millisecond, second, and minute scales", () => {
    expect(formatTaskDuration(undefined)).toBe("");
    expect(formatTaskDuration(240)).toBe("240ms");
    expect(formatTaskDuration(1850)).toBe("1.9s");
    expect(formatTaskDuration(75_000)).toBe("1m 15s");
  });
});
