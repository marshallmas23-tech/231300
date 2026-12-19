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

export interface Swing {
  time: number;
  price: number;
  kind: "swing_high" | "swing_low";
}

// Seed both averages at the first close. Hide the warm-up period on the chart.
export function momentumRibbon(candles: readonly Candle[]) {
  let fast = candles[0]?.close ?? 0;
  let slow = fast;
  return candles.map(({ close }, i) => {
    fast += (close - fast) * (2 / 10);
    slow += (close - slow) * (2 / 22);
    return { fast, slow, direction: i < 20 ? 0 : Math.sign(fast - slow) };
  });
}

export function findSwings(candles: readonly Candle[], width = 2): Swing[] {
  const swings: Swing[] = [];
  for (let i = width; i < candles.length - width; i++) {
    const candle = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= width; k++) {
      if (candle.high <= candles[i - k].high || candle.high < candles[i + k].high) isHigh = false;
      if (candle.low >= candles[i - k].low || candle.low > candles[i + k].low) isLow = false;
    }
    if (isHigh) swings.push({ time: candle.time, price: candle.high, kind: "swing_high" });
    if (isLow) swings.push({ time: candle.time, price: candle.low, kind: "swing_low" });
  }
  return swings;
}

export function confirmedSwings(candles: readonly Candle[]) {
  // The latest candle may still be forming on either feed.
  return findSwings(candles.slice(0, -1));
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
  const raw: { price: number; kind: Level["kind"] }[] = findSwings(candles, n);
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
