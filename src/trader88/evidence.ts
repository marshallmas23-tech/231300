/**
 * Evidence behind a highlight: the feed trades that fall inside the
 * highlighted candle / level band / zone, plus their aggressor breakdown.
 * Also drives step-by-step replay of that trade sequence.
 */
import type { Candle, Highlight, PriceVolume, Trade } from "./types";
import type { TradeTape } from "./tape";
import { niceStep, sumBySide, volumeAtPrice } from "./tape";

export interface Evidence {
  title: string;
  from: number;
  to: number;
  priceLow: number;
  priceHigh: number;
  trades: Trade[];
  buyVolume: number;
  sellVolume: number;
  byPrice: PriceVolume[];
  /** Explains when/why there are no trades (feed off, before feed started…). */
  note: string | null;
}

export interface EvidenceContext {
  tape: TradeTape;
  candles: readonly Candle[];
  intervalMs: number;
  feedUsable: boolean;
  /** Earliest trade time the feed has captured (null if none). */
  feedSince: number | null;
  /** Cap returned trades (default 2000, most recent kept). */
  maxTrades?: number;
}

export function bandFor(price: number, candles: readonly Candle[]): number {
  // ±0.05% of price, or a quarter of the median candle range — whichever is larger.
  const ranges = candles.map((c) => c.high - c.low).sort((a, b) => a - b);
  const med = ranges.length ? ranges[Math.floor(ranges.length / 2)] : 0;
  return Math.max(Math.abs(price) * 0.0005, med * 0.25);
}

export function collectEvidence(h: Highlight, ctx: EvidenceContext): Evidence {
  const first = ctx.candles[0]?.time ?? 0;
  const lastCandle = ctx.candles[ctx.candles.length - 1];
  const end = lastCandle ? lastCandle.time + ctx.intervalMs : Date.now();
  let from = first;
  let to = end;
  let pLow: number;
  let pHigh: number;
  let title: string;

  if (h.kind === "candle") {
    from = h.time;
    to = h.time + ctx.intervalMs;
    const c = ctx.candles.find((x) => x.time === h.time);
    pLow = c?.low ?? -Infinity;
    pHigh = c?.high ?? Infinity;
    title = h.label || `Candle at ${new Date(h.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  } else if (h.kind === "level") {
    const band = bandFor(h.price, ctx.candles);
    pLow = h.price - band;
    pHigh = h.price + band;
    title = h.label || `Price ${h.price}`;
  } else {
    pLow = h.low;
    pHigh = h.high;
    if (h.fromTime != null) from = h.fromTime;
    if (h.toTime != null) to = h.toTime + ctx.intervalMs;
    title = h.label || `Price area ${h.low}–${h.high}`;
  }

  const empty: Evidence = {
    title,
    from,
    to,
    priceLow: pLow,
    priceHigh: pHigh,
    trades: [],
    buyVolume: 0,
    sellVolume: 0,
    byPrice: [],
    note: null,
  };
  if (!ctx.feedUsable) {
    return { ...empty, note: "No live trades to show here. This part came from your screen and the chart." };
  }
  let trades = ctx.tape.between(from, to).filter((t) => t.price >= pLow && t.price <= pHigh);
  const max = ctx.maxTrades ?? 2000;
  if (trades.length > max) trades = trades.slice(trades.length - max);
  if (trades.length === 0) {
    const note =
      ctx.feedSince == null
        ? "ADA Trader hasn't received any trades yet."
        : to <= ctx.feedSince
          ? "This happened before ADA Trader started watching trades (at " +
            new Date(ctx.feedSince).toLocaleTimeString() +
            "), so there are no trades to show."
          : "No trades happened inside this area.";
    return { ...empty, note };
  }
  const { buy, sell } = sumBySide(trades);
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of trades) {
    lo = Math.min(lo, t.price);
    hi = Math.max(hi, t.price);
  }
  return {
    ...empty,
    trades,
    buyVolume: buy,
    sellVolume: sell,
    byPrice: volumeAtPrice(trades, niceStep(lo, hi, 12)),
  };
}

// ── Replay ─────────────────────────────────────────────────────────────────

export interface ReplayFrame {
  /** Index of the last trade revealed (−1 = none yet). */
  index: number;
  /** Simulated wall time in the original sequence. */
  time: number;
  done: boolean;
  /** Running aggressor totals up to `index`. */
  buy: number;
  sell: number;
  price: number | null;
}

/**
 * Pure replay clock: maps elapsed playback time to a frame. Gaps longer than
 * `maxGapMs` (in sequence time) are compressed so quiet periods don't stall.
 */
export function replayFrame(
  trades: readonly Trade[],
  elapsedMs: number,
  speed = 4,
  maxGapMs = 2000,
): ReplayFrame {
  if (trades.length === 0) return { index: -1, time: 0, done: true, buy: 0, sell: 0, price: null };
  const target = elapsedMs * speed;
  let seqTime = 0;
  let idx = 0;
  let buy = 0;
  let sell = 0;
  for (; idx < trades.length; idx++) {
    if (idx > 0) seqTime += Math.min(maxGapMs, trades[idx].time - trades[idx - 1].time);
    if (seqTime > target) break;
    if (trades[idx].side === "buy") buy += trades[idx].size;
    else sell += trades[idx].size;
  }
  const index = idx - 1;
  return {
    index,
    time: index >= 0 ? trades[index].time : trades[0].time,
    done: idx >= trades.length,
    buy,
    sell,
    price: index >= 0 ? trades[index].price : null,
  };
}
