/**
 * Pressure meter — recent trade activity over a rolling window (default 30 s).
 *
 * Measurements only: buyer-initiated vs seller-initiated volume from the
 * matched trade feed, and the price change over the SAME window. Any
 * interpretation (e.g. absorption) is returned separately and always phrased
 * as one possible reading, never as a fact.
 */
import type { FeedStatus, MatchResult, Trade } from "./types";
import { lowerBound } from "./tape";

export interface PressureConfig {
  windowMs: number;
  /** No feed message (trade or heartbeat) for this long ⇒ stale. */
  staleAfterMs: number;
  /** Fewer trades than this in the window ⇒ low activity. */
  minTrades: number;
  /** Buy (or sell) share of volume at/above this ⇒ that side dominates. */
  dominanceShare: number;
  /** |price change| at/below this many basis points ⇒ price "stalled". */
  stallBps: number;
}

export const DEFAULT_PRESSURE_CONFIG: PressureConfig = {
  windowMs: 30_000,
  staleAfterMs: 10_000,
  minTrades: 8,
  dominanceShare: 0.65,
  stallBps: 2,
};

export type PressureStatus = "unavailable" | "mismatch" | "stale" | "low_activity" | "ok";
export type PressureBias = "buyers" | "sellers" | "balanced";

export interface PressureInterpretation {
  kind: "seller_absorption" | "buyer_absorption";
  text: string;
}

export interface PressureReading {
  status: PressureStatus;
  /** Human explanation of a non-ok status. */
  statusDetail: string;
  windowStart: number;
  windowEnd: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  /** Buyer-initiated share of volume, 0..1 (null when no volume). */
  buyShare: number | null;
  tradeCount: number;
  /** Price at window start (last trade at/before start, else first in window). */
  priceStart: number | null;
  priceEnd: number | null;
  priceChange: number | null;
  priceChangeBps: number | null;
  priceHigh: number | null;
  priceLow: number | null;
  /** Only set when status === "ok". */
  bias: PressureBias | null;
  interpretation: PressureInterpretation | null;
  /** The trades inside the window (for the inspect/replay drawer). */
  trades: Trade[];
}

export interface PressureInput {
  /** Time-ordered trades (TradeTape.all()). */
  trades: readonly Trade[];
  now: number;
  feedStatus: FeedStatus;
  /** Last time ANY feed message arrived (trade or heartbeat), or null. */
  lastMessageAt: number | null;
  match: MatchResult;
  config?: Partial<PressureConfig>;
}

export function computePressure(input: PressureInput): PressureReading {
  const cfg = { ...DEFAULT_PRESSURE_CONFIG, ...(input.config ?? {}) };
  const end = input.now;
  const start = end - cfg.windowMs;
  const lo = lowerBound(input.trades, start);
  const hi = lowerBound(input.trades, end + 1);
  const trades = input.trades.slice(lo, hi);

  let buy = 0;
  let sell = 0;
  let high = -Infinity;
  let low = Infinity;
  for (const t of trades) {
    if (t.side === "buy") buy += t.size;
    else sell += t.size;
    if (t.price > high) high = t.price;
    if (t.price < low) low = t.price;
  }
  const total = buy + sell;
  const ref = lo > 0 ? input.trades[lo - 1] : trades[0];
  const priceStart = ref ? ref.price : null;
  const priceEnd = trades.length ? trades[trades.length - 1].price : priceStart;
  const priceChange = priceStart != null && priceEnd != null ? priceEnd - priceStart : null;
  const priceChangeBps =
    priceChange != null && priceStart ? (priceChange / priceStart) * 10_000 : null;

  const base: PressureReading = {
    status: "ok",
    statusDetail: "",
    windowStart: start,
    windowEnd: end,
    buyVolume: buy,
    sellVolume: sell,
    totalVolume: total,
    buyShare: total > 0 ? buy / total : null,
    tradeCount: trades.length,
    priceStart,
    priceEnd,
    priceChange,
    priceChangeBps,
    priceHigh: trades.length ? high : null,
    priceLow: trades.length ? low : null,
    bias: null,
    interpretation: null,
    trades,
  };

  // Status precedence: unavailable > mismatch > stale > low activity > ok.
  if (input.feedStatus === "off" || input.feedStatus === "unsupported" || input.feedStatus === "connecting") {
    const detail =
      input.feedStatus === "unsupported"
        ? "No live trade feed for this exchange/instrument."
        : input.feedStatus === "connecting"
          ? "Connecting to the trade feed…"
          : "Trade feed is off.";
    return { ...base, status: "unavailable", statusDetail: detail };
  }
  if (input.match.state === "mismatch") {
    return { ...base, status: "mismatch", statusDetail: input.match.reason };
  }
  const silentFor = input.lastMessageAt == null ? Infinity : end - input.lastMessageAt;
  if (input.feedStatus === "error" || input.feedStatus === "stale" || silentFor > cfg.staleAfterMs) {
    const secs = Number.isFinite(silentFor) ? Math.round(silentFor / 1000) : null;
    return {
      ...base,
      status: "stale",
      statusDetail:
        secs != null
          ? `No feed messages for ${secs}s — numbers may be out of date.`
          : "No feed messages received yet.",
    };
  }
  if (trades.length < cfg.minTrades) {
    return {
      ...base,
      status: "low_activity",
      statusDetail: `Only ${trades.length} trade${trades.length === 1 ? "" : "s"} in the last ${Math.round(cfg.windowMs / 1000)}s — too few to read pressure.`,
    };
  }

  const share = base.buyShare ?? 0.5;
  const bias: PressureBias =
    share >= cfg.dominanceShare ? "buyers" : 1 - share >= cfg.dominanceShare ? "sellers" : "balanced";
  const bps = priceChangeBps ?? 0;
  let interpretation: PressureInterpretation | null = null;
  if (bias === "buyers" && bps <= cfg.stallBps) {
    interpretation = {
      kind: "seller_absorption",
      text:
        bps < -cfg.stallBps
          ? "Aggressive buying dominated but price fell. One possible interpretation is seller absorption — passive sell orders filling the buys. It could also be other venues leading, or a larger seller working an order."
          : "Aggressive buying dominated while price stalled. One possible interpretation is seller absorption — passive sell orders filling the buys. Other readings are possible, such as buyers simply meeting a level or activity on other venues.",
    };
  } else if (bias === "sellers" && bps >= -cfg.stallBps) {
    interpretation = {
      kind: "buyer_absorption",
      text:
        bps > cfg.stallBps
          ? "Aggressive selling dominated but price rose. One possible interpretation is buyer absorption — passive bids soaking up the selling. Other venues leading is another possibility."
          : "Aggressive selling dominated while price held. One possible interpretation is buyer absorption — passive bids soaking up the selling. Other readings are possible.",
    };
  }
  return { ...base, bias, interpretation };
}

/** A bias change between two ok readings (used to announce/highlight shifts). */
export function detectShift(prev: PressureReading | null, next: PressureReading): boolean {
  if (!prev || prev.status !== "ok" || next.status !== "ok") return false;
  return prev.bias !== next.bias;
}

export function formatSize(v: number): string {
  if (v >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

/** Plain-language summary with sources kept separate (measurement vs interpretation). */
export function describePressure(r: PressureReading, symbol: string): {
  measurement: string;
  interpretation: string | null;
} {
  if (r.status !== "ok") return { measurement: r.statusDetail, interpretation: null };
  const pct = Math.round((r.buyShare ?? 0) * 100);
  const dir =
    r.priceChange == null
      ? "unchanged"
      : r.priceChange > 0
        ? `up ${fmtPrice(r.priceChange)}`
        : r.priceChange < 0
          ? `down ${fmtPrice(-r.priceChange)}`
          : "unchanged";
  const secs = Math.round((r.windowEnd - r.windowStart) / 1000);
  return {
    measurement: `Last ${secs}s on ${symbol}: buyer-initiated ${formatSize(r.buyVolume)} vs seller-initiated ${formatSize(r.sellVolume)} (${pct}% buys) across ${r.tradeCount} trades; price ${dir} over the same window.`,
    interpretation: r.interpretation?.text ?? null,
  };
}

export function fmtPrice(p: number): string {
  const abs = Math.abs(p);
  const d = abs >= 1000 ? 2 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return p.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}
