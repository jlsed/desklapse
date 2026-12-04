import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatDuration,
  formatDurationPrecise,
  formatInterval,
  formatSpeedup,
} from "./format";

describe("format helpers", () => {
  it("formats durations cleanly across seconds, minutes, and hours", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(-500)).toBe("00:00");
    expect(formatDuration(5_400)).toBe("00:05");
    expect(formatDuration(65_000)).toBe("01:05");
    expect(formatDuration(3_661_000)).toBe("01:01:01");
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15.0 MB");
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe("2.50 GB");
  });

  it("formats capture intervals cleanly", () => {
    expect(formatInterval(500)).toBe("0.5s");
    expect(formatInterval(2000)).toBe("2s");
    expect(formatInterval(60_000)).toBe("1m");
    expect(formatInterval(90_000)).toBe("1m 30s");
  });

  it("formats precise export durations and speedup factors", () => {
    expect(formatDurationPrecise(0)).toBe("0.0s");
    expect(formatDurationPrecise(12.5)).toBe("12.5s");
    expect(formatDurationPrecise(90)).toBe("01:30");
    expect(formatDurationPrecise(3912)).toBe("01:05:12");

    expect(formatSpeedup(2000, 30)).toBe("60×");
    expect(formatSpeedup(500, 3)).toBe("1.5×");
    expect(formatSpeedup(0, 30)).toBe("—");
  });
});
