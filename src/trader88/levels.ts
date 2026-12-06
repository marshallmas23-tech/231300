/**
 * Candidate levels computed from the chart's own candles (+ feed volume when
 * available). These are passed to the assistant as measured candidates so its
 * "levels to watch" are anchored to real prices on the ADA Trader chart.
 */
import type { Candle, Level, PriceVolume } from "./types";

export interface LevelOptions {
  /** Fractal half-width for swing detection (default 2). */
  swing?: number;
  /** Merge levels closer than this fraction of the visible range (default 0.03). */
  mergeRangeFrac?: number;
  maxLevels?: number;
}

export function computeLevels(
  candles: readonly Candle[],
  vap: readonly PriceVolume[] = [],
  opts: LevelOptions = {},
): Level[] {
  const n = opts.swing ?? 2;
  const mergeRangeFrac = opts.mergeRangeFrac ?? 0.03;
  const max = opts.maxLevels ?? 8;
  if (candles.length === 0) return [];
  const raw: { price: number; kind: Level["kind"] }[] = [];

  for (let i = n; i < candles.length - n; i++) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= n; k++) {
      if (candles[i].high <= candles[i - k].high || candles[i].high < candles[i + k].high) isHigh = false;
      if (candles[i].low >= candles[i - k].low || candles[i].low > candles[i + k].low) isLow = false;
    }
    if (isHigh) raw.push({ price: candles[i].high, kind: "swing_high" });
    if (isLow) raw.push({ price: candles[i].low, kind: "swing_low" });
  }
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of candles) {
    hi = Math.max(hi, c.high);
    lo = Math.min(lo, c.low);
  }
  raw.push({ price: hi, kind: "range_high" }, { price: lo, kind: "range_low" });
  // Tolerance scales with the visible range so intraday and daily charts both work.
  const tol = Math.max((hi - lo) * mergeRangeFrac, Math.abs(hi) * 1e-6);

  if (vap.length) {
    const top = [...vap].sort((a, b) => b.buy + b.sell - (a.buy + a.sell)).slice(0, 2);
    for (const v of top) if (v.buy + v.sell > 0) raw.push({ price: v.price, kind: "volume_node" });
  }

  // Merge nearby candidates; range extremes win ties, then earlier entries.
  const priority: Record<Level["kind"], number> = {
    range_high: 3,
    range_low: 3,
    volume_node: 2,
    swing_high: 1,
    swing_low: 1,
  };
  const merged: { price: number; kind: Level["kind"] }[] = [];
  for (const r of raw.sort((a, b) => priority[b.kind] - priority[a.kind])) {
    if (!merged.some((m) => Math.abs(m.price - r.price) <= tol)) merged.push(r);
  }

  const levels: Level[] = merged.map((m) => {
    let touches = 0;
    for (const c of candles) {
      if (Math.abs(c.high - m.price) <= tol || Math.abs(c.low - m.price) <= tol) touches++;
    }
    return { price: m.price, kind: m.kind, touches };
  });

  return levels
    .sort((a, b) => priority[b.kind] - priority[a.kind] || b.touches - a.touches)
    .slice(0, max)
    .sort((a, b) => b.price - a.price);
}
