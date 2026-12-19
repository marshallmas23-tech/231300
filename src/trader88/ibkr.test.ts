import { describe, expect, it } from "vitest";
import { confirmedSwings } from "./levels";
import { parseIbkrSnapshot } from "./ibkr";
import type { Candle } from "./types";

function candle(high: number, index: number): Candle {
  return {
    time: (index + 1) * 60_000, high, open: 100, low: 99, close: 100,
    volume: 50, buyVolume: 0, sellVolume: 0,
  };
}

describe("IBKR stock candles", () => {
  it("waits for both confirming bars to close before marking the swing", () => {
    const bars = [102, 103, 108, 104, 103, 104].map(candle);
    expect(confirmedSwings(bars.slice(0, -1))).toEqual([]);
    expect(confirmedSwings(bars)).toEqual([
      { time: bars[2].time, price: 108, kind: "swing_high" },
    ]);
  });

  it("rejects candles out of order", () => {
    const snapshot = { symbol: "AAPL", status: "Waiting", updatedAt: null, extendedHours: false };
    const bars = [102, 103].map(candle);
    expect(parseIbkrSnapshot(JSON.stringify({ ...snapshot, candles: bars })).candles).toEqual(bars);
    expect(() => parseIbkrSnapshot(JSON.stringify({ ...snapshot, candles: bars.reverse() }))).toThrow();
  });
});
