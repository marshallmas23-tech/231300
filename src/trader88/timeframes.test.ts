import { describe, it, expect } from "vitest";
import { baseInterval, groupCandles } from "./timeframes";

describe("timeframe dashboard", () => {
  it("combines five-minute bars into ten minutes and preserves the next open", () => {
    const bars = [0, 1, 2].map(i => ({
      time: i * 300000, open: 4 + i, close: 5 + i, high: 7 + i, low: 3 - i,
      volume: 6, buyVolume: 2, sellVolume: 4,
    }));
    expect(groupCandles(bars, 600)).toEqual([
      { time: 0, open: 4, close: 6, high: 8, low: 2, volume: 12, buyVolume: 4, sellVolume: 8 },
      bars[2],
    ]);
    expect(bars[0].volume).toBe(6);
    expect(baseInterval(600)).toBe(300);
    expect(baseInterval(14400)).toBe(3600);
  });
});
