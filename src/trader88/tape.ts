/**
 * Trade tape: an in-memory, time-ordered, de-duplicated store of feed trades
 * plus the aggregations ADA Trader needs (candles, volume at price, evidence).
 */
import type { Candle, PriceVolume, Trade } from "./types";

export interface TapeOptions {
  /** Drop trades older than this relative to the newest (default 6h). */
  maxAgeMs?: number;
  /** Hard cap on stored trades (default 250k). */
  maxTrades?: number;
}

export class TradeTape {
  private trades: Trade[] = [];
  private ids = new Set<string>();
  private readonly maxAgeMs: number;
  private readonly maxTrades: number;

  constructor(opts: TapeOptions = {}) {
    this.maxAgeMs = opts.maxAgeMs ?? 6 * 3600_000;
    this.maxTrades = opts.maxTrades ?? 250_000;
  }

  /** Add a trade; returns false for duplicates. Out-of-order trades are inserted in place. */
  add(t: Trade): boolean {
    if (this.ids.has(t.id)) return false;
    this.ids.add(t.id);
    const n = this.trades.length;
    if (n === 0 || this.trades[n - 1].time <= t.time) {
      this.trades.push(t);
    } else {
      this.trades.splice(lowerBound(this.trades, t.time + 1), 0, t);
    }
    this.prune();
    return true;
  }

  addMany(ts: Trade[]): void {
    for (const t of ts) this.add(t);
  }

  clear(): void {
    this.trades = [];
    this.ids.clear();
  }

  get size(): number {
    return this.trades.length;
  }

  all(): readonly Trade[] {
    return this.trades;
  }

  last(): Trade | undefined {
    return this.trades[this.trades.length - 1];
  }

  /** Trades with from <= time < to. */
  between(from: number, to: number): Trade[] {
    return this.trades.slice(lowerBound(this.trades, from), lowerBound(this.trades, to));
  }

  /** Last trade strictly before `time`. */
  lastBefore(time: number): Trade | undefined {
    const i = lowerBound(this.trades, time);
    return i > 0 ? this.trades[i - 1] : undefined;
  }

  private prune(): void {
    const newest = this.trades[this.trades.length - 1]?.time ?? 0;
    let cut = lowerBound(this.trades, newest - this.maxAgeMs);
    cut = Math.max(cut, this.trades.length - this.maxTrades);
    if (cut > 0) {
      for (let i = 0; i < cut; i++) this.ids.delete(this.trades[i].id);
      this.trades = this.trades.slice(cut);
    }
  }
}

/** First index whose time >= t. */
export function lowerBound(arr: readonly Trade[], t: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function sumBySide(trades: readonly Trade[]): { buy: number; sell: number } {
  let buy = 0;
  let sell = 0;
  for (const t of trades) {
    if (t.side === "buy") buy += t.size;
    else sell += t.size;
  }
  return { buy, sell };
}

/**
 * Merge feed trades into REST candles: fills buy/sell volume for candles the
 * feed covered and extends/creates the live candle(s) after the last REST bar.
 */
export function mergeTradesIntoCandles(
  base: readonly Candle[],
  trades: readonly Trade[],
  intervalMs: number,
): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of base) map.set(c.time, { ...c, buyVolume: 0, sellVolume: 0 });
  const restLast = base.length ? base[base.length - 1].time : -Infinity;
  for (const t of trades) {
    const bucket = Math.floor(t.time / intervalMs) * intervalMs;
    let c = map.get(bucket);
    if (!c) {
      c = {
        time: bucket,
        open: t.price,
        high: t.price,
        low: t.price,
        close: t.price,
        volume: 0,
        buyVolume: 0,
        sellVolume: 0,
      };
      map.set(bucket, c);
    }
    if (t.side === "buy") c.buyVolume += t.size;
    else c.sellVolume += t.size;
    // Completed REST bars already include every trade: the feed only adds the
    // buy/sell split there. The last REST bar (possibly still forming) and any
    // newer bars are extended by live trades. Trades arrive time-ordered, so a
    // newly created bar's open is its first trade.
    if (bucket >= restLast) {
      c.high = Math.max(c.high, t.price);
      c.low = Math.min(c.low, t.price);
      c.close = t.price;
      const fed = c.buyVolume + c.sellVolume;
      c.volume = bucket > restLast ? fed : Math.max(c.volume, fed);
    }
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}

/** Bucket trades by price (bucket = price step) into buy/sell volume. */
export function volumeAtPrice(trades: readonly Trade[], step: number): PriceVolume[] {
  if (!(step > 0)) return [];
  const map = new Map<number, PriceVolume>();
  for (const t of trades) {
    const p = roundTo(Math.round(t.price / step) * step, step);
    let row = map.get(p);
    if (!row) {
      row = { price: p, buy: 0, sell: 0 };
      map.set(p, row);
    }
    if (t.side === "buy") row.buy += t.size;
    else row.sell += t.size;
  }
  return [...map.values()].sort((a, b) => a.price - b.price);
}

/** Pick a "nice" price step giving roughly `targetBuckets` buckets over the range. */
export function niceStep(low: number, high: number, targetBuckets = 40): number {
  const range = Math.max(high - low, Math.abs(high) * 1e-4, 1e-9);
  const raw = range / targetBuckets;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const m = raw / pow;
  const nice = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return nice * pow;
}

export function roundTo(v: number, step: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  return Number(v.toFixed(Math.min(decimals, 12)));
}
