/**
 * Local (no-AI) explanation of a pressure reading, used when the meter is
 * clicked or a bias shift is announced. Measurements and interpretation are
 * separate segments; the highlight covers the window's time and price range.
 */
import type { Candle, Highlight, Segment } from "./types";
import type { PressureReading } from "./pressure";
import { describePressure } from "./pressure";

export function pressureHighlight(r: PressureReading, candles: readonly Candle[], intervalMs: number): Highlight | undefined {
  if (r.priceLow == null || r.priceHigh == null || candles.length === 0) return undefined;
  const snap = (t: number) => Math.floor(t / intervalMs) * intervalMs;
  const pad = Math.max((r.priceHigh - r.priceLow) * 0.15, Math.abs(r.priceHigh) * 0.0001);
  return {
    kind: "zone",
    low: r.priceLow - pad,
    high: r.priceHigh + pad,
    fromTime: snap(r.windowStart),
    toTime: snap(r.windowEnd),
    label: "Last 30 seconds",
  };
}

export function explainPressure(
  r: PressureReading,
  symbol: string,
  candles: readonly Candle[],
  intervalMs: number,
  isShift = false,
): Segment[] {
  const d = describePressure(r, symbol);
  const highlight = r.status === "ok" ? pressureHighlight(r, candles, intervalMs) : undefined;
  const segs: Segment[] = [];
  if (isShift && r.bias) {
    segs.push({
      id: "shift-0",
      source: "feed",
      section: "observations",
      text:
        r.bias === "balanced"
          ? "Buyers and sellers are now about even."
          : r.bias === "buyers"
            ? "Buyers have taken over the last 30 seconds."
            : "Sellers have taken over the last 30 seconds.",
      highlight,
    });
  }
  segs.push({
    id: "pressure-m",
    source: r.status === "ok" ? "feed" : "screen",
    section: "observations",
    text: r.status === "ok" ? d.measurement : `The buyers vs. sellers meter can't give a reading right now. ${d.measurement}`,
    highlight,
  });
  if (d.interpretation) {
    segs.push({ id: "pressure-i", source: "interpretation", section: "observations", text: d.interpretation, highlight });
  }
  return segs;
}
