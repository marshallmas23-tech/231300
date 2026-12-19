/**
 * ADA Trader — shared types.
 *
 * ADA Trader is an ANALYSIS-ONLY optional mode. Nothing in this module (or any
 * module under src/trader88/) places, modifies, or cancels orders.
 */

/** Aggressor (taker) side of a trade: "buy" = buyer-initiated. */
export type Side = "buy" | "sell";

export interface Trade {
  /** Exchange trade id (unique per product). */
  id: string;
  price: number;
  size: number;
  /** Epoch milliseconds (exchange timestamp). */
  time: number;
  /** Aggressor side. */
  side: Side;
}

export interface Candle {
  /** Candle open time, epoch ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Buyer-initiated volume measured from the trade feed (0 if no feed data). */
  buyVolume: number;
  /** Seller-initiated volume measured from the trade feed (0 if no feed data). */
  sellVolume: number;
}

export interface Instrument {
  /** Canonical lowercase exchange id, e.g. "coinbase". */
  exchange: string;
  /** Canonical BASE-QUOTE symbol, e.g. "BTC-USD". */
  symbol: string;
}

/** What the assistant read off the user's own trading app screenshot. */
export interface ScreenInstrument {
  exchange?: string | null;
  symbol?: string | null;
  timeframe?: string | null;
  /** Last price visible on the user's chart, if readable. */
  price?: number | null;
}

export type FeedStatus =
  | "off" // feed not started
  | "connecting"
  | "live"
  | "stale" // connected but no messages recently
  | "unsupported" // exchange/instrument has no adapter
  | "error";

export type MatchState = "matched" | "unverified" | "mismatch";

export interface MatchResult {
  state: MatchState;
  reason: string;
}

export type Highlight =
  | { kind: "candle"; time: number; label?: string }
  | { kind: "level"; price: number; label?: string }
  | {
      kind: "zone";
      low: number;
      high: number;
      fromTime?: number;
      toTime?: number;
      label?: string;
    };

/**
 * Where a statement comes from. The UI shows these as distinct badges so
 * observations, measurements and interpretations are never blended.
 */
export type SegmentSource = "screen" | "feed" | "interpretation";

export type SegmentSection =
  | "context"
  | "levels"
  | "entries"
  | "invalidation"
  | "observations";

export interface Segment {
  id: string;
  text: string;
  source: SegmentSource;
  section: SegmentSection;
  highlight?: Highlight;
  /** True when the model claimed "feed"/"screen" but no matched feed / no screenshot backed it. */
  downgraded?: boolean;
}

export interface Analysis {
  segments: Segment[];
  screenInstrument: ScreenInstrument | null;
  /** True if the model output was not valid structured JSON. */
  fallback: boolean;
}

export interface Level {
  price: number;
  kind: "swing_high" | "swing_low" | "range_high" | "range_low" | "volume_node";
  /** Number of candles whose high/low touched this level (± tolerance). */
  touches: number;
}

export interface PriceVolume {
  price: number;
  buy: number;
  sell: number;
}
