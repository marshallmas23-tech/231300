/**
 * Instrument normalisation and chart ↔ feed matching.
 *
 * The user's own trading app shows symbols in many spellings
 * ("COINBASE:BTCUSD", "BTC/USD", "XBTUSD", "BTC-USD"). The trade feed must
 * only be presented as describing the chart when exchange AND instrument agree.
 */
import type { Instrument, MatchResult, ScreenInstrument } from "./types";

const QUOTES = ["USDT", "USDC", "USD", "EUR", "GBP", "BTC", "ETH", "DAI"];

const EXCHANGE_ALIASES: Record<string, string> = {
  coinbase: "coinbase",
  "coinbase pro": "coinbase",
  "coinbase exchange": "coinbase",
  "coinbase advanced": "coinbase",
  "coinbase advanced trade": "coinbase",
  coinbasepro: "coinbase",
  gdax: "coinbase",
  cbse: "coinbase",
  binance: "binance",
  "binance.us": "binanceus",
  binanceus: "binanceus",
  kraken: "kraken",
  bitstamp: "bitstamp",
  bybit: "bybit",
  okx: "okx",
  cme: "cme",
};

export function normalizeExchange(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const k = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!k) return null;
  return EXCHANGE_ALIASES[k] ?? EXCHANGE_ALIASES[k.replace(/\s/g, "")] ?? k;
}

/**
 * Normalise a symbol to BASE-QUOTE. Returns null if it can't be parsed.
 * Derivative suffixes (".P", "PERP", "-SWAP") are kept as a "-PERP" marker so
 * a perpetual is never matched to a spot feed.
 */
export function normalizeSymbol(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim().toUpperCase();
  if (!s) return null;
  // Strip "EXCHANGE:" prefix.
  if (s.includes(":")) s = s.slice(s.lastIndexOf(":") + 1);
  let perp = false;
  const perpMatch = s.match(/(\.P|[-_ ]?PERP(ETUAL)?|-SWAP)$/);
  if (perpMatch) {
    perp = true;
    s = s.slice(0, s.length - perpMatch[0].length);
  }
  s = s.replace(/XBT/g, "BTC");
  let base: string | null = null;
  let quote: string | null = null;
  const parts = s.split(/[-/_ ]/).filter(Boolean);
  if (parts.length === 2) {
    [base, quote] = parts;
  } else if (parts.length === 1) {
    const one = parts[0];
    for (const q of QUOTES) {
      if (one.length > q.length && one.endsWith(q)) {
        base = one.slice(0, one.length - q.length);
        quote = q;
        break;
      }
    }
  }
  if (!base || !quote || !/^[A-Z0-9]{2,10}$/.test(base) || !/^[A-Z0-9]{2,6}$/.test(quote)) {
    return null;
  }
  return `${base}-${quote}${perp ? "-PERP" : ""}`;
}

/** Canonical market name: "BTC-USD" for pairs, "AAPL" for stocks. */
export function tickerOf(raw: string | null | undefined): string | null {
  const pair = normalizeSymbol(raw);
  if (pair) return pair;
  if (!raw) return null;
  let s = raw.trim().toUpperCase();
  if (s.includes(":")) s = s.slice(s.lastIndexOf(":") + 1);
  s = s.replace(/\s+/g, "");
  return /^[A-Z][A-Z0-9.]{0,9}$/.test(s) ? s : null;
}

/**
 * Compare what the user's chart shows with the instrument ADA Trader's feed
 * is subscribed to.
 *  - matched:    exchange and symbol both read and equal.
 *  - unverified: nothing contradicts, but exchange or symbol couldn't be read.
 *  - mismatch:   exchange or symbol read and different.
 */
export function matchInstrument(feed: Instrument, screen: ScreenInstrument | null): MatchResult {
  const sx = normalizeExchange(screen?.exchange ?? null);
  const ss = tickerOf(screen?.symbol ?? null);
  const fx = normalizeExchange(feed.exchange);
  const fs = tickerOf(feed.symbol);

  if (ss && fs && ss !== fs) {
    return { state: "mismatch", reason: `Your chart shows ${ss}, but ADA Trader is watching ${fs}.` };
  }
  if (sx && fx && sx !== fx) {
    return {
      state: "mismatch",
      reason: `Your chart is from ${titleCase(sx)}, but ADA Trader's trades come from ${titleCase(fx)}. Trades on different exchanges are not the same.`,
    };
  }
  if (ss && sx) return { state: "matched", reason: `Your chart and ADA Trader both show ${titleCase(fx)} ${fs}.` };
  const missing = [!sx ? "exchange name" : null, !ss ? "market name" : null].filter(Boolean).join(" or ");
  return {
    state: "unverified",
    reason: `I couldn't read the ${missing} on your screen yet, so I can't be sure it matches.`,
  };
}

function titleCase(s: string | null): string {
  if (!s) return "";
  return s === "binanceus" ? "Binance.US" : s === "okx" || s === "cme" || s === "ibkr" ? s.toUpperCase() : s[0].toUpperCase() + s.slice(1);
}

/** Feed measurements may be presented as describing the chart only when matched/unverified. */
export function feedUsableForChart(match: MatchResult): boolean {
  return match.state !== "mismatch";
}
